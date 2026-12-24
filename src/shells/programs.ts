/**
 * Terminal programs added from outside the core (extension SDK, PUBLIC-API.md §3.4b). A program has a name, the systems
 * it exists on (GNU/Linux: /usr/bin/<name>; Windows: <name>.exe in a folder of %PATH%, as Git's vim.exe), its manual
 * page in each language, which hosts have it (an extension decides: its lab, its class) and what it does. It works on
 * the files as the terminal's user does: `files` never reads or writes what that user cannot (the same as nano).
 * The core's programs always win: an extension cannot replace or shadow one.
 */
import type { Host } from '../devices/host.ts';
import type { ProgramNet } from './program-net.ts';
import type { Cred, Vfs } from '../bash/vfs.ts';
import { FsError, normalize } from '../bash/vfs.ts';
import { COREUTILS } from '../bash/coreutils/index.ts';
import { registerExtensionDocs } from '../docs/extension-docs.ts';
import { resolveWinPath, toWindowsPath } from './win-path.ts';

export type ProgramSystem = 'linux' | 'windows';

/** Its manual page (man on GNU/Linux, /? on Windows): what `utilDocs` lists for the core's programs. */
export interface ProgramDoc {
  readonly synopsis: string;
  readonly summary: string;
  readonly options?: string;
}

export interface FileEntry {
  readonly name: string;
  readonly kind: 'file' | 'dir';
}

/** A host's files as one user sees them; paths as that system writes them (relative ones from `cwd`). */
export interface HostFiles {
  readonly system: ProgramSystem;
  /** The user's home folder and the current one, in the system's form (/home/alumno, C:\Users\user). */
  readonly home: string;
  readonly cwd: string;
  /** The text of a file, or null when it does not exist; any other refusal (permissions…) throws. */
  read(path: string): string | null;
  /** Writes (creates or replaces) a file; throws what the system would say (Permission denied…). */
  write(path: string, content: string): void;
  list(path: string): FileEntry[];
  kind(path: string): 'file' | 'dir' | null;
  /** The absolute path, in the system's form. */
  resolve(path: string): string;
  /** 0.107.0: a folder (with its missing parents), as `mkdir -p`; throws what the system would say. */
  mkdir(path: string): void;
  /** 0.107.0: a file or link, or a folder with everything in it; throws what the system would say. */
  remove(path: string): void;
  /** 0.107.0: as chown and chmod with numbers: only root may give a file away. */
  chown(path: string, uid: number, gid: number): void;
  chmod(path: string, mode: number): void;
}

export interface ProgramCall {
  readonly host: Host;
  readonly system: ProgramSystem;
  /** argv[0] is the name as typed (code, code.exe). */
  readonly argv: readonly string[];
  readonly user: string;
  readonly cwd: string;
  readonly files: HostFiles;
  /** 0.108.0: its TCP sockets on the host's network (shells/program-net.ts). */
  readonly net: ProgramNet;
  out(text: string): void;
  err(text: string): void;
}

/** 0.106.0: what a program that reads its input waits for: one line of its standard input. */
export interface ProgramInput {
  /** Shown before the line is typed (as `read -p`); a pipe's input shows nothing. */
  readonly prompt?: string;
  /** Typed without echo (a password). */
  readonly secret?: boolean;
}

/**
 * 0.108.0: what a program waits for without reading its input — a connection to a port it listens on, say: until
 * `until()` holds (back with '') or `ms` pass (back with null). The terminal stays busy meanwhile; Ctrl+C ends it.
 */
export interface ProgramWait {
  readonly until: () => boolean;
  readonly ms: number;
}

/**
 * 0.106.0: a program that reads its standard input — the terminal or a pipe (`echo 5 | prog`). It yields each line it
 * waits for and gets it back without its newline, or null at the end of the input (Ctrl+D, the pipe's end).
 * 0.108.0: or a ProgramWait.
 */
export type ProgramRun = Generator<ProgramInput | ProgramWait, number | void, string | null>;

export interface ProgramDef {
  readonly name: string;
  /** Other names for it: a symlink to it in /usr/bin on GNU/Linux, another <alias>.exe beside it on Windows. */
  readonly aliases?: readonly string[];
  readonly systems: readonly ProgramSystem[];
  /** Its folder on C:\ (default: Program Files/<name>), added to %PATH%. */
  readonly windowsDir?: string;
  /** Its file's extension on Windows (0.102.0): <name>.exe (default) or <name>.com, as C:\Windows\win.com. */
  readonly windowsExt?: 'exe' | 'com';
  readonly doc: { readonly es: ProgramDoc; readonly en: ProgramDoc };
  /**
   * A file editor (`code FILE`): Midnight Commander opens text files with it (F4, and Enter on one that is not a
   * program) on the hosts that have it, as mc with use_internal_edit off runs $EDITOR. It runs without a screen of its
   * own: it hands the file to its host page. Hosts with none keep mc's own editor and viewer.
   */
  readonly editor?: boolean;
  /** Whether a host has it; asked when its system is laid out (GNU/Linux) and on each use (Windows). */
  readonly applies: (host: Host) => boolean;
  /**
   * Its exit status (0 when nothing is returned). 0.106.0: a generator function reads its input line by line
   * (ProgramRun); on Windows, where programs run to the end at once, its input is always at its end (null).
   */
  readonly run: (call: ProgramCall) => number | void | ProgramRun;
}

const NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;
const defs = new Map<string, ProgramDef>();

const taken = (name: string): boolean => COREUTILS.has(name) || [...defs.values()].some((d) => d.name === name || (d.aliases ?? []).includes(name));

export function registerProgram(def: ProgramDef): void {
  const names = [def.name, ...(def.aliases ?? [])];
  for (const n of names) {
    if (!NAME_RE.test(n)) throw new Error(`Programa: nombre no válido «${n}»`);
    if (taken(n) || names.indexOf(n) !== names.lastIndexOf(n)) throw new Error(`El programa «${n}» ya existe`);
  }
  if (def.systems.length === 0) throw new Error(`Programa «${def.name}»: indica al menos un sistema`);
  defs.set(def.name, def);
  for (const n of names) registerExtensionDocs(n, { 'es-ES': def.doc.es, 'en-GB': def.doc.en });
}

/** The editor program (`editor`) a host has on one system, if any: the first registered. */
export function editorProgram(host: Host, system: ProgramSystem): ProgramDef | undefined {
  return programsOn(host, system).find((d) => d.editor === true);
}

/**
 * 0.134.0: the line a file manager types in the terminal to open a file (a double click): the host's editor program
 * when it has one, else nano on GNU/Linux and edit on Windows. `path` is as that system writes it; null when it cannot be typed safely.
 */
export function editCommand(host: Host, system: ProgramSystem, path: string): string | null {
  // A name from a share can hold anything: one that would end the quotes, expand (%) or end the line is not typed.
  if (/[\x00-\x1f\x7f]/.test(path) || (system === 'windows' && /["%^]/.test(path))) return null;
  const name = editorProgram(host, system)?.name ?? (system === 'linux' ? 'nano' : 'edit');
  // A Windows name cannot hold ", so quotes suffice there; on GNU/Linux single quotes, each ' as '\''.
  return system === 'windows' ? `${name} "${path}"` : `${name} '${path.replaceAll("'", "'\\''")}'`;
}

/** The registered programs a host has on one system. */
export function programsOn(host: Host, system: ProgramSystem): ProgramDef[] {
  return [...defs.values()].filter((d) => d.systems.includes(system) && d.applies(host));
}

/** C:\ folder of a program (relative to C:\; its %PATH% entry). */
export function windowsDirOf(def: ProgramDef): string {
  return def.windowsDir ?? `Program Files/${def.name}`;
}

const isRun = (v: unknown): v is ProgramRun => typeof v === 'object' && v !== null && typeof (v as { next?: unknown }).next === 'function';

/**
 * Runs a program and turns what it returns into an exit status; one that reads its input gets each line from `read`
 * (absent: none, its input is at its end).
 */
export function* runProgram<Y>(def: ProgramDef, call: ProgramCall, read?: (input: ProgramInput | ProgramWait) => Generator<Y, string | null, string | null>): Generator<Y, number, string | null> {
  const status = def.run(call);
  if (!isRun(status)) return typeof status === 'number' ? status : 0;
  let timeouts = 0;
  try {
    let step = status.next();
    while (!step.done) {
      const wait = isWait(step.value);
      const got: string | null = read ? yield* read(step.value) : waitAtOnce(call, step.value);
      // a pipe has no Ctrl+C: a program that keeps waiting in vain is stopped, as timeout(1) would
      if (wait && got === null && ++timeouts > MAX_TIMEOUTS) return TIMEOUT_STATUS;
      step = status.next(got);
    }
    return typeof step.value === 'number' ? step.value : 0;
  } finally {
    status.return(undefined); // Ctrl+C: the program's own cleanup (a port it listens on) still runs
  }
}

/** Waits that timed out in one run before it is stopped (hours of waiting in a terminal; a moment in a pipe). */
const MAX_TIMEOUTS = 1000;
const TIMEOUT_STATUS = 124;

export const isWait = (v: ProgramInput | ProgramWait): v is ProgramWait => 'until' in v;

/** Without a terminal: input is at its end; a wait fast-forwards the page's network until it holds or times out. */
function waitAtOnce(call: ProgramCall, v: ProgramInput | ProgramWait): string | null {
  if (!isWait(v)) return null;
  call.host.hooks.runUntil(v.until, v.ms);
  return v.until() ? '' : null;
}

/** Runs a program to the end at once (Windows): a program that reads its input finds it at its end. */
export function exitOf(def: ProgramDef, call: ProgramCall): number {
  const run = runProgram(def, call);
  let step = run.next();
  while (!step.done) step = run.next(null);
  return step.value;
}

const readOrNull = (fs: Vfs, path: string, cred: Cred): string | null => {
  try {
    return fs.readFile(path, cred);
  } catch (e) {
    if (e instanceof FsError && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    throw e;
  }
};

/** The files of `fs` as `cred`, with paths resolved and shown as `system` does (Windows: C:\ is /mnt/c). */
export function userFiles(fs: Vfs, cred: Cred, system: ProgramSystem, home: string, cwd: string): HostFiles {
  const abs = (path: string): string => {
    if (system === 'linux') return normalize(path, cwd);
    const r = resolveWinPath(fs, cwd, path, cred);
    if (!r.ok) throw new FsError('ENOENT');
    return r.path;
  };
  const show = (linux: string): string => (system === 'linux' ? linux : toWindowsPath(linux));
  const kind = (path: string): 'file' | 'dir' | null => {
    const n = fs.tryLookup(abs(path), cred);
    return n ? (n.kind === 'dir' ? 'dir' : 'file') : null;
  };
  return {
    system, home: show(home), cwd: show(cwd),
    read: (path) => readOrNull(fs, abs(path), cred),
    write: (path, content) => { fs.writeFile(abs(path), content, cred); },
    list: (path) => {
      const dir = abs(path);
      return fs.readdir(dir, cred).map((name) => ({ name, kind: fs.tryLookup(`${dir === '/' ? '' : dir}/${name}`, cred)?.kind === 'dir' ? 'dir' as const : 'file' as const }));
    },
    kind,
    resolve: (path) => show(abs(path)),
    mkdir: (path) => { fs.mkdir(abs(path), cred, true); },
    remove: (path) => { fs.remove(abs(path), cred, true, true); },
    chown: (path, uid, gid) => { fs.chown(abs(path), uid, gid, cred); },
    chmod: (path, mode) => { fs.chmod(abs(path), mode, cred); },
  };
}
