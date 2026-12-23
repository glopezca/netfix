/**
 * Servicios → FTP (0.129.0) of a GNU/Linux server or router with vsftpd installed: the service on or off and the
 * usual lines of /etc/vsftpd.conf (access, active and passive mode, banner, FTPS), written and applied as root would
 * (shells/vsftpd-admin.ts). A failed start shows vsftpd's own reason.
 */
import { t, tDynamic } from '../i18n/t.ts';
import { el } from './dom.ts';
import { button, field, input, message, onOff } from './forms.ts';
import { liveHostPanel } from './live.ts';
import type { LivePanel } from './live.ts';
import type { AfterChange } from './host-ip.ts';
import type { Host } from '../devices/host.ts';
import { FTP_FIELDS, applyVsftpd, ftpView, setFtpRunning } from '../shells/vsftpd-admin.ts';
import type { FtpField } from '../shells/vsftpd-admin.ts';

const GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ['ftp.access', ['local_enable', 'write_enable', 'anonymous_enable', 'anon_upload_enable', 'anon_mkdir_write_enable', 'chroot_local_user', 'allow_writeable_chroot']],
  ['ftp.modes', ['pasv_enable', 'port_enable']],
  ['ftp.security', ['ssl_enable']],
];

export function ftpPanel(host: Host, app: AfterChange): LivePanel {
  // Outside the redraw: saving redraws the panel (notifyChange) before its error is shown.
  const msg = message();
  return liveHostPanel(host, () => {
    const view = ftpView(host);
    const boxes = new Map<string, HTMLInputElement>();
    const fields = new Map<FtpField, HTMLInputElement>();
    const fieldOf = (key: FtpField): HTMLElement => {
      const box = input({ value: view.conf.values[key] ?? '', 'aria-label': tDynamic(`ftp.f.${key}`) });
      fields.set(key, box);
      return field(tDynamic(`ftp.f.${key}`), box);
    };
    const section = ([title, keys]: readonly [string, readonly string[]]): HTMLElement => el('section', { class: 'subsection' },
      el('h3', {}, tDynamic(title)),
      ...keys.map((key) => {
        const box = el('input', { type: 'checkbox', name: `ftp-${key}`, checked: view.conf.bools[key] === true });
        boxes.set(key, box);
        return el('label', { class: 'check' }, box, ` ${tDynamic(`ftp.sw.${key}`)}`);
      }),
      ...(title === 'ftp.modes' ? [el('div', { class: 'grid3' }, fieldOf('pasv_min_port'), fieldOf('pasv_max_port'))] : []),
      ...(title === 'ftp.security' ? [fieldOf('ftpd_banner')] : []));
    const save = (): void => {
      const switches = Object.fromEntries([...boxes].map(([k, b]) => [k, b.checked]));
      const values = Object.fromEntries(FTP_FIELDS.map((k) => [k, fields.get(k)?.value ?? '']));
      const err = applyVsftpd(host, switches, values);
      // A failed start is shown by the redraw itself (view.error).
      if (err) msg.error(t(err)); else msg.clear();
      app.afterCommand();
    };
    return [
      onOff(t('ftp.service'), view.running, (on) => { setFtpRunning(host, on); app.afterCommand(); }),
      el('p', { class: 'muted' }, t('ftp.intro')),
      ...(view.error ? [el('p', { class: 'form-msg', 'data-kind': 'error' }, t('ftp.failed', { error: view.error }))] : []),
      msg.el,
      ...GROUPS.map(section),
      el('div', { class: 'actions' }, button(t('ftp.apply'), save)),
    ];
  });
}
