/** Server → Servicios: SSH first, then DHCP, DNS, mDNS, HTTP, Correo, FTP (with apt), Samba (with apt), SMB (Windows sharing), Configuración and Registros. */
import { localized } from '../services/default-site.ts';
import { t } from '../i18n/t.ts';
import { firewallPanel, sysctlPanel } from './firewall-panel.ts';
import { vpnPanel } from './vpn-panel.ts';
import { el } from './dom.ts';
import { field, input, select, button, onOff, message, table } from './forms.ts';
import type { AfterChange } from './host-ip.ts';
import { livePanel, dhcpPanel } from './server-dhcp-dns.ts';
import { dnsPanel } from './server-dns.ts';
import { filesPanel } from './files-panel.ts';
import { logPanel, packageLogUnits } from './log-panel.ts';
import type { LogUnit } from './log-panel.ts';
import { sambaPanel } from './samba-panel.ts';
import { ftpPanel } from './ftp-panel.ts';
import { mdnsPanel, winbindPanel } from './link-panels.ts';
import { systemSubnav } from './system-subnav.ts';
import { winSharePanel } from './win-share-panel.ts';
import { linuxSide } from '../net/pkg-units.ts';
import type { Server } from '../devices/server.ts';
import type { Account, WebAppAccess } from '../services/config.ts';
import { validateAccess } from '../services/config.ts';
import { formatIp } from '../core/ip.ts';
import { validateFileName } from '../services/http-service.ts';
import type { WebFile } from '../services/config.ts';
import { checkPixels, checkUpload, needsDimensions, uploadContent, UPLOAD_EXTENSIONS, MAX_IMAGE_SIDE, MAX_WEB_TOTAL } from '../services/web-upload.ts';
import { imageDataUrl, isBinaryType, mimeOf } from '../web/mime.ts';
import { MAX_FILE } from '../bash/vfs.ts';
import { unitActive } from '../services/units.ts';
import { installedLogUnits } from '../services/installed-units.ts';
import { sshAuthMethods, setSshAuthMethods } from '../services/ssh-auth-settings.ts';

/**
 * The panels of the tab that Configuración → Laboratorio actual leaves on (`panels`: feature ids), in this order:
 * kernel parameters, firewall, VPN, then SSH, DHCP, DNS, HTTP, mail, Samba (when apt installed it), files and logs.
 */
export function servicesTab(server: Server, app: AfterChange, panels: readonly string[]): HTMLElement {
  const all = [
    { id: 'sysctl', label: t('sysctl.tab'), render: () => sysctlPanel(server, app).root },
    { id: 'firewall', label: t('fw.tab'), render: () => firewallPanel(server, app).root },
    ...(server.kind === 'linuxrouter' ? [{ id: 'vpn', label: t('vpn.tab'), render: () => vpnPanel(server, app).root }] : []),
    ...servicePanels(server, app),
  ];
  return systemSubnav(server, all.filter((p) => panels.includes(p.id)));
}

function servicePanels(server: Server, app: AfterChange): { id: string; label: string; render: () => HTMLElement }[] {
  return [
    { id: 'ssh', label: 'SSH', render: () => sshPanel(server, app) },
    { id: 'dhcp', label: 'DHCP', render: () => dhcpPanel(server, app) },
    { id: 'dns', label: 'DNS', render: () => dnsPanel(server, app) },
    // 0.130.0: similar services together: the names (DNS, mDNS), the web and mail, file transfer and sharing.
    { id: 'mdns', label: t('mdns.tab'), render: () => mdnsPanel(server, app).root },
    { id: 'http', label: 'HTTP', render: () => httpPanel(server, app) },
    { id: 'mail', label: t('srv.mail'), render: () => mailPanel(server, app) },
    // apt install vsftpd: its own panel (0.129.0).
    { id: 'ftp', label: t('ftp.tab'), render: () => ftpPanel(server, app).root },
    // apt install samba (Ubuntu): its own panel, beside the files and the logs of smbd and nmbd.
    { id: 'samba', label: t('smb.tab'), render: () => sambaPanel(server, app).root },
    { id: 'winbind', label: t('wbd.tab'), render: () => winbindPanel(server, app).root },
    // Windows Server with file and printer sharing ticked in its Configuración tab.
    { id: 'winshare', label: t('wsh.tab'), render: () => winSharePanel(server, app).root },
    // Windows Server keeps its configuration in the registry: the files are there only with its GNU/Linux terminal.
    ...(linuxSide(server) ? [{ id: 'files', label: t('srv.files'), render: () => filesPanel(server) }] : []),
    { id: 'log', label: t('srv.log'), render: () => logPanel(server, () => serverLogUnits(server), t('srv.journalHint')) },
  ];
}

function httpPanel(server: Server, app: AfterChange): HTMLElement {
  let current = server.services.http.files[0]?.name ?? null;
  const notice = { ok: '', error: '' }; // the upload's outcome, across the redraw it causes
  return livePanel((refresh) => {
    const s = server.services;
    const file = s.http.files.find((f) => f.name === current);
    const editor = el('textarea', { class: 'code-editor', rows: '14', spellcheck: 'false', 'aria-label': t('srv.fileContent') });
    editor.value = file ? localized(file.content) : '';
    const newName = input({ placeholder: 'contacto.html' });
    const msg = message();
    const setFiles = (files: typeof s.http.files): void => {
      server.setServices({ ...server.services, http: { ...server.services.http, files } });
      app.afterCommand();
      refresh();
    };
    const create = (): void => {
      const name = newName.value.trim();
      const err = validateFileName(name, s.http.files);
      if (err) return msg.error(err);
      current = name;
      setFiles([...s.http.files, { name, content: `<!doctype html>\n<html><head><title>${name}</title></head>\n<body>\n<h1>${name}</h1>\n</body></html>` }]);
    };
    if (notice.error) msg.error(notice.error);
    else if (notice.ok) msg.ok(notice.ok);
    notice.ok = notice.error = '';
    const upload = uploadControl(s.http.files, (ok, error) => {
      if (!ok) { msg.error(error); return; } // nothing went up: no redraw
      if (error) notice.error = `${ok} ${error}`; // shown after the redraw the upload causes
      else notice.ok = ok;
    }, (added) => {
      current = added[added.length - 1]?.name ?? current;
      const names = new Set(added.map((f) => f.name.toLowerCase()));
      setFiles([...server.services.http.files.filter((f) => !names.has(f.name.toLowerCase())), ...added]);
    });
    const binary = file !== undefined && isBinaryType(mimeOf(file.name));
    return [
      onOff(server.os === 'windows' ? t('srv.httpIis') : t('srv.httpApache', { ports: server.web.httpPorts().join(', ') || '80' }), s.http.enabled, (on) => { server.setUnit('http', on); app.afterCommand(); refresh(); }),
      el('p', { class: 'muted' }, server.os === 'windows'
        ? t('srv.httpWin')
        : t('srv.httpLinux')),
      webAppsSection(server, app, refresh),
      el('div', { class: 'file-layout' },
        el('div', { class: 'file-list' }, table(s.http.files, [{ label: t('srv.file'), value: (f) => f.name, mono: true }], {
          empty: t('srv.noFiles'), onSelect: (f) => { current = f.name; refresh(); }, selected: (f) => f.name === current,
          onDelete: (f) => { if (current === f.name) current = null; setFiles(s.http.files.filter((x) => x !== f)); },
        }), el('div', { class: 'inline-form' }, field(t('srv.newFile'), newName), button(t('srv.create'), create)), upload),
        el('div', { class: 'file-edit' }, file && binary ? imagePreview(file) : file ? field(t('srv.edit', { name: file.name }), editor) : el('p', { class: 'muted' }, t('srv.pickFile')),
          file && !binary ? el('div', { class: 'actions' }, button(t('srv.save'), () => { setFiles(s.http.files.map((f) => (f.name === file.name ? { ...f, content: editor.value } : f))); })) : null)),
      msg.el,
    ];
  });
}

/** An uploaded picture: shown, with its size, instead of the text editor. */
function imagePreview(file: WebFile): HTMLElement {
  const type = mimeOf(file.name);
  const img = el('img', { class: 'web-upload-preview', alt: file.name, src: imageDataUrl(file.content, type) ?? '' });
  const info = el('p', { class: 'muted' });
  const say = (): void => { info.textContent = t('web.up.image', { type: type.replace(/^image\//, '').toUpperCase(), width: String(img.naturalWidth), height: String(img.naturalHeight), kib: (file.content.length / 1024).toFixed(1), name: file.name }); };
  img.addEventListener('load', say);
  return el('div', {}, el('h3', {}, file.name), img, info);
}

/** «Subir archivos…»: the files chosen, checked (type, size, pixels) and read; `done` gets those that may go up. */
function uploadControl(existing: readonly WebFile[], report: (ok: string, error: string) => void, done: (files: WebFile[]) => void): HTMLElement {
  const picker = el('input', { type: 'file', multiple: true, hidden: true, accept: UPLOAD_EXTENSIONS.map((x) => `.${x}`).join(','), 'aria-label': t('web.up.button') });
  picker.addEventListener('change', () => {
    const chosen = [...(picker.files ?? [])];
    picker.value = '';
    void Promise.all(chosen.map(async (f): Promise<WebFile | string> => {
      const bad = checkUpload(f.name, f.size) ?? validateFileName(f.name, []);
      if (bad) return bad;
      if (needsDimensions(f.name)) {
        const pixels = await createImageBitmap(f).then((b) => { const p = { width: b.width, height: b.height }; b.close(); return p; }, () => undefined);
        const err = checkPixels(f.name, pixels);
        if (err) return err;
      }
      return { name: f.name, content: uploadContent(f.name, new Uint8Array(await f.arrayBuffer())) };
    })).then((results) => {
      const errors = results.filter((r): r is string => typeof r === 'string');
      const ok = results.filter((r): r is WebFile => typeof r !== 'string');
      const names = new Set(ok.map((f) => f.name.toLowerCase()));
      const total = [...existing.filter((f) => !names.has(f.name.toLowerCase())), ...ok].reduce((n, f) => n + f.content.length, 0);
      if (ok.length && total > MAX_WEB_TOTAL) { errors.push(t('web.up.total', { max: String(MAX_WEB_TOTAL / 1024 / 1024) })); ok.length = 0; }
      report(ok.length ? t('web.up.done', { names: ok.map((f) => f.name).join(', ') }) : '', errors.join(' '));
      if (ok.length) done(ok);
    });
  });
  return el('div', { class: 'web-upload' }, picker, button(t('web.up.button'), () => picker.click()),
    el('p', { class: 'muted' }, t('web.up.hint', { kib: String(MAX_FILE / 1024), px: String(MAX_IMAGE_SIDE) })));
}

/** Roundcube and the management GUI: on/off, alias or own port (and the GUI's login). */
function webAppsSection(server: Server, app: AfterChange, refresh: () => void): HTMLElement {
  const w = server.services.webapps;
  const msg = message();
  const accessForm = (title: string, a: WebAppAccess, extra: HTMLElement[], save: (next: WebAppAccess) => string | null): HTMLElement => {
    const enabled = el('input', { type: 'checkbox', checked: a.enabled });
    const mode = select([['alias', t('srv.aliasMode')], ['port', t('srv.portMode')]], a.mode);
    const alias = input({ value: a.alias });
    const port = input({ value: String(a.port), inputmode: 'numeric' });
    const apply = (): void => {
      const err = save({ enabled: enabled.checked, mode: mode.value === 'port' ? 'port' : 'alias', alias: alias.value.trim(), port: Number(port.value) });
      if (err) { msg.error(err); return; }
      app.afterCommand();
      refresh();
    };
    return el('section', { class: 'subsection' }, el('h3', {}, title), el('label', { class: 'check' }, enabled, ` ${t('srv.enabled')}`),
      el('div', { class: 'grid3' }, field(t('srv.access'), mode), field(t('srv.alias'), alias), field(t('srv.port'), port)), ...extra, el('div', { class: 'actions' }, button(t('srv.apply'), apply)));
  };
  const host = server.config.ip !== undefined ? formatIp(server.config.ip) : t('srv.serverIp');
  const where = (a: WebAppAccess): string => (a.mode === 'port' ? `http://${host}:${a.port}/` : `http://${host}${a.alias}/`);
  const user = input({ value: w.admin.user });
  const pass = input({ value: w.admin.password, type: 'password' });
  return el('div', {},
    el('h3', {}, t('srv.webApps')),
    el('p', { class: 'muted' }, t('srv.webAppsState', { rc: w.roundcube.enabled ? where(w.roundcube) : t('srv.disabled'), admin: w.admin.enabled ? where(w.admin) : t('srv.disabledF') })),
    accessForm(t('srv.admin'), w.admin, [el('div', { class: 'grid2' }, field(t('srv.user'), user), field(t('srv.password'), pass))], (next) => {
      const err = validateAccess(next, server.services.webapps.roundcube) ?? (user.value.trim() && pass.value ? null : t('srv.needCreds'));
      if (err) return err;
      server.setServices({ ...server.services, webapps: { ...server.services.webapps, admin: { ...next, user: user.value.trim(), password: pass.value } } });
      return null;
    }),
    accessForm(t('srv.roundcube'), w.roundcube, [], (next) => validateAccess(next, server.services.webapps.admin) ?? (server.setServices({ ...server.services, webapps: { ...server.services.webapps, roundcube: next } }), null)),
    msg.el);
}

function accounts(list: readonly Account[], onChange: (next: readonly Account[]) => void, what: string): HTMLElement {
  const user = input({ placeholder: t('srv.userPlaceholder') });
  const pass = input({ placeholder: t('srv.passPlaceholder'), type: 'password' });
  const msg = message();
  const add = (): void => {
    const name = user.value.trim();
    if (!/^[a-z0-9._-]{1,32}$/i.test(name)) return msg.error(t('srv.badUser'));
    if (!pass.value) return msg.error(t('srv.needPass'));
    if (list.some((u) => u.name === name)) return msg.error(t('srv.exists', { name }));
    onChange([...list, { name, password: pass.value }]);
  };
  return el('section', { class: 'subsection' },
    el('h3', {}, what),
    el('div', { class: 'inline-form' }, field(t('srv.user'), user), field(t('srv.password'), pass), button(t('srv.add'), add)), msg.el,
    table(list, [{ label: t('srv.user'), value: (u) => u.name, mono: true }, { label: t('srv.password'), value: () => '••••••' }], { empty: t('srv.noUsers'), onDelete: (u) => onChange(list.filter((x) => x !== u)) }));
}

function mailPanel(server: Server, app: AfterChange): HTMLElement {
  return livePanel((refresh) => {
    const s = server.services;
    const m = s.mail;
    const set = (next: Partial<typeof m>): void => {
      server.setServices({ ...server.services, mail: { ...server.services.mail, ...next } });
      app.afterCommand();
      refresh();
    };
    const domain = input({ value: m.domain, placeholder: 'aula.lab' });
    domain.addEventListener('change', () => set({ domain: domain.value.trim().toLowerCase() }));
    return [
      onOff(t('srv.smtp'), m.smtp, (on) => set({ smtp: on })),
      onOff(t('srv.pop3'), m.pop3, (on) => set({ pop3: on })),
      onOff(t('srv.imap'), m.imap, (on) => set({ imap: on })),
      field(t('srv.mailDomain'), domain, t('srv.mailDomainHint')),
      accounts(m.users, (users) => set({ users }), t('srv.mailUsers')),
      el('h3', {}, t('srv.mailboxes')),
      table(m.users, [{ label: t('srv.user'), value: (u) => `${u.name}@${m.domain || '…'}`, mono: true }, { label: t('srv.messages'), value: (u) => String(server.mailboxes.list(u.name).length) }], { empty: t('srv.noMailboxes') }),
    ];
  });
}

/** PasswordAuthentication / PubkeyAuthentication switches (Ubuntu servers only). */
function sshAuthControls(server: Server, app: AfterChange, refresh: () => void, notice: { error: string }): HTMLElement[] {
  const auth = sshAuthMethods(server);
  if (!auth) return [];
  const msg = message();
  if (notice.error) msg.error(notice.error);
  notice.error = '';
  const change = (want: { password: boolean; pubkey: boolean }): void => {
    notice.error = setSshAuthMethods(server, want) ?? '';
    app.afterCommand();
    refresh();
  };
  return [
    el('h3', {}, t('srv.auth')),
    onOff(t('srv.authPassword'), auth.password, (on) => change({ ...auth, password: on })),
    onOff(t('srv.authPubkey'), auth.pubkey, (on) => change({ ...auth, pubkey: on })),
    el('p', { class: 'muted' }, t('srv.authHint')),
    msg.el,
  ];
}

function sshPanel(server: Server, app: AfterChange): HTMLElement {
  const notice = { error: '' };
  return livePanel((refresh) => {
    const s = server.services;
    return [
      onOff(t('srv.sshService'), s.ssh.enabled, (on) => { server.setUnit('ssh', on); app.afterCommand(); refresh(); }),
      el('p', { class: 'muted' }, t(server.os === 'windows' ? 'srv.sshWin' : 'srv.sshLinux', { host: server.config.ip !== undefined ? t('srv.serverIp') : t('srv.server') })),
      ...sshAuthControls(server, app, refresh, notice),
      accounts(s.ssh.users, (users) => { server.setServices({ ...server.services, ssh: { ...server.services.ssh, users } }); app.afterCommand(); refresh(); }, t('srv.sshUsers')),
      el('h3', {}, t('srv.sessions')),
      table(server.ssh.activeSessions(), [{ label: t('srv.session'), value: (x) => x.id, mono: true }, { label: t('srv.user'), value: (x) => x.user }], { empty: t('srv.none') }),
    ];
  });
}

/** The server's own units of what is installed (SSH first) and then those of apt's packages (smbd, nmbd). */
function serverLogUnits(server: Server): LogUnit[] {
  return [
    ...installedLogUnits(server).map((u) => ({ name: u.linux, active: unitActive(server.services, u.id), ...(u.id === 'http' ? { files: () => server.web.logFiles() } : {}) })),
    ...packageLogUnits(server),
  ];
}
