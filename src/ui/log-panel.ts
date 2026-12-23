/**
 * Servicios → Registros: the journal of the chosen unit (journalctl -u … -n 100), with its state in the list, then the
 * service's own log files (Apache's ErrorLog and CustomLog: tail -n 100 of each). A Server or the Linux router lists its
 * own units and the packages' (smbd, nmbd); a GNU/Linux PC, only what apt installed.
 */
import { t } from '../i18n/t.ts';
import { el } from './dom.ts';
import { field, select, button } from './forms.ts';
import { livePanel } from './server-dhcp-dns.ts';
import { fillSyntax } from './syntax-view.ts';
import type { Host } from '../devices/host.ts';
import { createShell } from '../shells/factory.ts';
import { shellQuote } from '../bash/builtins/util.ts';
import { findPkgUnit, journalUnits, pkgUnitState } from '../net/pkg-units.ts';
import { VSFTPD_CONF, parseVsftpd, vsftpdLogFile } from '../services/vsftpd-conf.ts';

export interface LogUnit {
  readonly name: string;
  readonly active: boolean;
  /** The service's own log files (its configuration says which), read on every redraw. */
  readonly files?: () => readonly { readonly directive: string; readonly file: string }[];
}

/** The units apt's packages brought, with their state now. */
export function packageLogUnits(host: Host): LogUnit[] {
  return journalUnits(host).map((name) => {
    const u = findPkgUnit(host, name);
    const files = name === 'vsftpd' ? { files: () => vsftpdFiles(host) } : {};
    return { name, active: u !== undefined && pkgUnitState(host, u).active, ...files };
  });
}

/** vsftpd's own log (vsftpd_log_file), when its configuration keeps one. */
function vsftpdFiles(host: Host): { directive: string; file: string }[] {
  const conf = parseVsftpd(createShell(host, 'linux', 'root').run(`cat ${VSFTPD_CONF} 2>/dev/null`).join('\n'));
  const file = vsftpdLogFile(conf);
  return file ? [{ directive: 'vsftpd_log_file', file }] : [];
}

/** `units` is read on every redraw, so a package installed or a service stopped shows at once. */
export function logPanel(host: Host, units: () => readonly LogUnit[], hint: string): HTMLElement {
  let selected = units()[0]?.name ?? '';
  return livePanel((refresh) => {
    const list = units();
    if (!list.length) return [el('p', { class: 'muted' }, t('pcsvc.noUnits'))];
    if (!list.some((u) => u.name === selected)) selected = list[0]?.name ?? '';
    const unit = select(list.map((u) => [u.name, `${u.name} (${u.active ? t('srv.active') : t('srv.stopped')})`] as const), selected);
    const out = el('pre', { class: 'log-view' });
    const files = el('div', { class: 'log-files' });
    const show = (): void => {
      selected = unit.value;
      const sh = createShell(host, 'linux', 'root');
      fillSyntax(out, sh.run(`journalctl -u ${selected} -n 100`).join('\n'), 'messages');
      files.replaceChildren(...(list.find((u) => u.name === selected)?.files?.() ?? []).flatMap(({ directive, file }) => {
        const view = el('pre', { class: 'log-view' });
        const q = shellQuote(file);
        const text = sh.run(`test -f ${q} && tail -n 100 ${q}`).join('\n');
        if (text.trim()) fillSyntax(view, text, 'messages');
        else view.textContent = t('srv.logEmpty');
        return [el('h4', {}, `${directive} ${file}`), view];
      }));
    };
    unit.addEventListener('change', show);
    show();
    return [el('div', { class: 'inline-form' }, field(t('srv.service'), unit), button(t('srv.refresh'), () => { refresh(); })), out, files,
      el('p', { class: 'muted' }, hint)];
  });
}
