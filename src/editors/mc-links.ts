/**
 * mc's Left/Right › FTP link, Shell link and SFTP link (0.127.0): mc's machine dialog, its password question when the
 * server wants one, and the panel of that menu on the machine (its login folder; ".." at its top comes back). The
 * local system opens them (McFs.connect); where it cannot (Windows' mc), they stay «Not implemented yet».
 */
import type { McApp } from './mc.ts';
import type { McLink } from './mc-fs.ts';
import type { McAction } from './mc-menu.ts';
import type { Panel } from './mc-panel.ts';
import { mcT } from './mc-i18n.ts';

const LINK_OF: Partial<Record<McAction, McLink>> = { ftp: 'ftp', shellLink: 'shell', sftp: 'sftp' };
const TITLE: Readonly<Record<McLink, string>> = { ftp: 'FTP to machine', shell: 'Shell link to machine', sftp: 'SFTP to machine' };

function attempt(app: McApp, p: Panel, link: McLink, target: string, password: string | null): void {
  const connect = app.local.connect;
  if (!connect || !target) return;
  // 0.129.0: Options › Virtual FS › Use passive mode (ftpfs_use_passive_connections) for the FTP link's transfers
  const r = connect(link, target, password, p.remote ? p.back : p.dir, app.setup.ftpPassive);
  if ('ask' in r) {
    app.dialog = { kind: 'input', title: mcT('Password:'), label: r.ask, value: '', secret: true, onOk: (typed) => attempt(app, p, link, target, typed) };
    return;
  }
  if ('error' in r) { app.fail(r.error); return; }
  app.setRemote(p, r);
}

/** The link of a menu item, on the panel `side`; false when it is not a link or this mc cannot open one. */
export function remoteLink(app: McApp, a: McAction, side: 0 | 1): boolean {
  const link = LINK_OF[a];
  if (!link || !app.local.connect) return false;
  const p = app.panels[side];
  app.dialog = { kind: 'input', title: mcT(TITLE[link]), label: mcT('Enter machine name (F1 for details):'), value: '', onOk: (v) => attempt(app, p, link, v.trim(), null) };
  return true;
}
