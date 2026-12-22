/**
 * Midnight Commander's F5 copy, F6 rename/move, F7 mkdir and F8 delete, through the user's shell (McFs). 0.127.0:
 * between a local and a remote panel (FTP, SFTP or Shell link) the files are read on one side and written on the other.
 */
import type { McApp } from './mc.ts';
import type { McFs } from './mc-fs.ts';
import { joinPath, onUrl } from './mc-fs.ts';
import { mcFormat, mcQ, mcT } from './mc-i18n.ts';

export const NO_DRIVE = 'The system cannot find the drive specified.';

function what(names: readonly string[]): string {
  return names.length === 1 ? `"${names[0]}"` : `${names.length} ${mcT('files/directories')}`;
}

/** What F5, F6 and F8 work on: the marked files (or the one under the cursor); on a tree, its folder. */
function picked(app: McApp): { readonly names: string[]; readonly paths: string[] } {
  const p = app.panel;
  if (p.tree) return { names: [p.dir.split('/').pop() || p.dir], paths: [p.dir] };
  const names = p.selection();
  return { names, paths: names.map((n) => joinPath(p.dir, n)) };
}

const MAX_FILES = 2000;

/**
 * Where a typed target is when a link is open: a URL of a panel's machine, else (from a remote panel) a plain absolute
 * path is the local system's, as mc reads it; null: the active panel's own (app.typed).
 */
function destination(app: McApp, text: string): { readonly fs: McFs; readonly path: string } | null {
  const s = text.trim();
  for (const fs of [app.fsOf(app.other), app.fs]) {
    const path = fs.url ? onUrl(s, fs.url) : null;
    if (path !== null) return { fs, path };
  }
  if (app.fs.url && (s.startsWith('/') || s.startsWith('~'))) return { fs: app.local, path: s.startsWith('~') ? app.local.home + s.slice(1) : s };
  return null;
}

const isDir = (fs: McFs, path: string): boolean => typeof fs.list(path) !== 'string';

/** A file or folder from one machine to the other (folders whole); the first error stops it. */
function copyAcross(src: McFs, from: string, dst: McFs, to: string, count: { n: number }): string | null {
  if (++count.n > MAX_FILES) return 'Too many files';
  const listed = src.list(from);
  if (typeof listed === 'string') {
    const data = src.read(from);
    return typeof data === 'string' ? dst.write(to, data) : data.error;
  }
  const made = isDir(dst, to) ? null : dst.mkdir(to);
  return made ?? listed.reduce<string | null>((err, e) => err ?? copyAcross(src, joinPath(from, e.name), dst, joinPath(to, e.name), count), null);
}

function transfer(src: McFs, paths: readonly string[], dst: McFs, to: string, move: boolean): string | null {
  const into = isDir(dst, to);
  const count = { n: 0 };
  const err = paths.reduce<string | null>((e, p) => e ?? copyAcross(src, p, dst, into ? joinPath(to, p.split('/').pop() ?? '') : to, count), null);
  return err ?? (move ? src.remove(paths) : null);
}

/** F5 / F6: into the folder typed, the other panel's by default. */
export function copyOrMove(app: McApp, op: 'copy' | 'move'): void {
  const { names, paths } = picked(app);
  if (!names.length) return;
  app.dialog = {
    kind: 'input', title: mcQ(op === 'copy' ? 'DialogTitle|Copy' : 'DialogTitle|Move'), label: mcFormat(mcT(op === 'copy' ? 'Copy %s to:' : 'Move %s to:'), what(names)),
    value: app.folderText(app.other.dir, app.fsOf(app.other)),
    onOk: (target) => {
      const dst = destination(app, target);
      const to = dst ? dst.path : app.typed(target);
      const err = to === null ? NO_DRIVE : dst && dst.fs !== app.fs ? transfer(app.fs, paths, dst.fs, to, op === 'move')
        : op === 'copy' ? app.fs.copy(paths, to) : app.fs.move(paths, to);
      app.panel.marked.clear();
      app.fail(err);
    },
  };
}

/** F7: the folder typed, from the active panel's. */
export function makeDir(app: McApp, name: string): void {
  if (!name.trim()) return;
  const path = app.typed(name);
  const err = path === null ? NO_DRIVE : app.fs.mkdir(path);
  app.fail(err);
  if (!err) app.panel.reload(app.fs, name.trim().split(/[\\/]/).pop());
}

/** F8: what is picked, after mc's question (unless Confirmation › Delete is off). */
export function removePicked(app: McApp): void {
  const { names, paths } = picked(app);
  if (!names.length) return;
  const doIt = (): void => {
    const err = app.fs.remove(paths);
    app.panel.marked.clear();
    app.fail(err);
  };
  if (!app.setup.confirmDelete) { doIt(); return; }
  app.dialog = { kind: 'confirm', title: mcQ('DialogTitle|Delete'), text: mcFormat(mcT('Delete %s?'), what(names)), yes: true, onYes: doIt };
}
