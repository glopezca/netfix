/**
 * Midnight Commander 4.8.30's Options menu: Configuration, Layout, Panel options, Confirmation, Appearance, Display
 * bits, Learn keys and Virtual FS, each with the real dialog's groups, items, hotkeys, defaults and width (checked
 * against mc 4.8.30 on Ubuntu), and Save setup. What Netfix carries out of them is in mc.ts and mc-panel.ts; the rest
 * is kept and saved as mc does.
 */
import type { McApp } from './mc.ts';
import { firstPick, type McOption } from './mc-option-box.ts';
import { saveSetup, iniPath, type McSetup } from './mc-setup.ts';
import { hotLabel, mcFormat, mcT } from './mc-i18n.ts';

type KeyOf<T> = { [K in keyof McSetup]: McSetup[K] extends T ? K : never }[keyof McSetup];

/** An item and how it writes the setup when the dialog is answered OK. */
interface Field { readonly option: McOption; readonly apply?: (next: Partial<McSetup>) => void }

const plain = (kind: McOption['kind'], label = ''): Field => ({ option: { label, kind, on: false } });
const heading = (label: string): Field => plain('heading', label);
const COLUMN = plain('column');
const RULE = plain('rule');

function check(s: McSetup, label: string, key: KeyOf<boolean>, invert = false): Field {
  const option: McOption = { label, kind: 'check', on: s[key] !== invert };
  return { option, apply: (n) => { n[key] = option.on !== invert; } };
}

function radios(s: McSetup, key: KeyOf<number>, labels: readonly string[]): Field[] {
  const options = labels.map((label, i): McOption => ({ label, kind: 'radio', group: key, on: s[key] === i }));
  return options.map((option, i) => ({ option, apply: (n) => { if (option.on) n[key] = i; } }));
}

function input(s: McSetup, label: string, key: KeyOf<number> | KeyOf<string>): Field {
  const option: McOption = { label, kind: 'input', on: false, value: String(s[key]) };
  return { option, apply: (n) => {
    const v = (option.value ?? '').trim();
    if (typeof s[key] === 'string') (n as Record<string, unknown>)[key] = v;
    else if (/^\d{1,9}$/.test(v)) (n as Record<string, unknown>)[key] = Number(v);
  } };
}

/** A button showing a value, which a list (mc's listbox) changes. */
function chooser(app: McApp, label: string, title: string, items: readonly string[], value: string, set: (n: Partial<McSetup>, v: string) => void,
  shown: (v: string) => string, listed: (v: string, i: number) => string = shown): Field {
  let picked = value;
  const option: McOption = { label, kind: 'button', on: false, value: shown(value), press: () => {
    const back = app.dialog;
    app.dialog = { kind: 'list', title: mcT(title), items: items.map(listed), cursor: Math.max(0, items.indexOf(picked)), onPick: (i) => {
      picked = items[i] ?? picked;
      option.value = shown(picked);
      app.dialog = back;
    } };
  } };
  return { option, apply: (n) => set(n, picked) };
}

function open(app: McApp, title: string, width: number, fields: readonly Field[], ok?: string): void {
  const options = fields.map((f) => f.option);
  app.dialog = { kind: 'options', title: mcT(title), options, cursor: firstPick(options), width, ...(ok ? { ok } : {}), onOk: () => {
    const next: Partial<McSetup> = {};
    for (const f of fields) f.apply?.(next);
    if (fields.some((f) => f.apply)) app.changeSetup(next);
  } };
}

function configuration(app: McApp): void {
  const s = app.setup;
  open(app, 'Configure options', 59, [
    heading('File operations'), check(s, '&Verbose operation', 'verbose'), check(s, 'Compute tota&ls', 'computeTotals'),
    check(s, 'Classic pro&gressbar', 'classicProgressbar'), check(s, 'Mkdi&r autoname', 'mkdirAutoname'), check(s, '&Preallocate space', 'preallocateSpace'),
    heading('Esc key mode'), check(s, 'S&ingle press', 'oldEscMode'), input(s, 'Timeout:', 'escTimeout'),
    heading('Pause after run'), ...radios(s, 'pauseAfterRun', ['&Never', 'On dum&b terminals', 'Alwa&ys']),
    COLUMN, heading('Other options'), check(s, 'Use internal edi&t', 'useInternalEdit'), check(s, 'Use internal vie&w', 'useInternalView'),
    check(s, 'A&sk new file name', 'askFilename'), check(s, 'Auto m&enus', 'autoMenu'), check(s, '&Drop down menus', 'dropMenus'),
    check(s, 'S&hell patterns', 'shellPatterns'), check(s, 'Co&mplete: show all', 'completeShowAll'), check(s, 'Rotating d&ash', 'rotatingDash'),
    check(s, 'Cd follows lin&ks', 'cdSymlinks'), check(s, 'Sa&fe delete', 'safeDelete'), check(s, 'Safe overwrite', 'safeOverwrite'),
    check(s, 'A&uto save setup', 'autoSaveSetup'),
  ]);
}

const three = (n: number): string => String(n).padStart(3, '0');

function layout(app: McApp): void {
  const s = app.setup;
  const horizontal: McOption = { label: '&Horizontal', kind: 'radio', group: 'split', on: s.horizontalSplit };
  const equal = check(s, '&Equal split', s.horizontalSplit ? 'horizontalEqual' : 'verticalEqual');
  const left = s.horizontalSplit ? Math.ceil(app.rows / 2) : Math.floor(app.columns / 2);
  const total = s.horizontalSplit ? app.rows : app.columns;
  open(app, 'Layout', 57, [
    heading('Panel split'), { option: { label: '&Vertical', kind: 'radio', group: 'split', on: !s.horizontalSplit } },
    { option: horizontal, apply: (n) => { n.horizontalSplit = horizontal.on; } },
    equal, plain('text', `${three(left)}[<] = [>]${three(total - left)}`),
    heading('Console output'), plain('text', `${mcT('Output lines:')}[+]${String(s.outputLines).padStart(2, '0')}[-]`),
    COLUMN, heading('Other options'), check(s, '&Menubar visible', 'menubarVisible'), check(s, 'Command &prompt', 'commandPrompt'),
    check(s, '&Keybar visible', 'keybarVisible'), check(s, 'H&intbar visible', 'hintbarVisible'), check(s, '&XTerm window title', 'xtermTitle'),
    check(s, '&Show free space', 'freeSpace'),
  ]);
}

function panelOptions(app: McApp): void {
  const s = app.setup;
  open(app, 'Panel options', 65, [
    heading('Main options'), check(s, 'Show mi&ni-status', 'showMiniInfo'), check(s, 'Use SI si&ze units', 'kilobyteSi'),
    check(s, 'Mi&x all files', 'mixAllFiles'), check(s, 'Show &backup files', 'showBackups'), check(s, 'Show &hidden files', 'showDotFiles'),
    check(s, '&Fast dir reload', 'fastReload'), check(s, 'Ma&rk moves down', 'markMovesDown'), check(s, 'Re&verse files only', 'reverseFilesOnly'),
    check(s, 'Simple s&wap', 'simpleSwap'), check(s, 'A&uto save panels setup', 'autoSavePanels'),
    COLUMN, heading('Navigation'), check(s, 'L&ynx-like motion', 'lynxMotion'), check(s, 'Pa&ge scrolling', 'pageScrolling'),
    check(s, 'Center &scrolling', 'centerScrolling'), check(s, '&Mouse page scrolling', 'mousePageScrolling'),
    heading('File highlight'), check(s, 'File &types', 'fileTypes'), check(s, '&Permissions', 'permissions'),
    heading('Quick search'), ...radios(s, 'quickSearch', ['Case &insensitive', 'Case sens&itive', 'Use panel sort mo&de']),
  ]);
}

function confirmation(app: McApp): void {
  const s = app.setup;
  open(app, 'Confirmation', 44, [
    check(s, 'Confirmation|&Delete', 'confirmDelete'), check(s, 'Confirmation|O&verwrite', 'confirmOverwrite'),
    check(s, 'Confirmation|&Execute', 'confirmExecute'), check(s, 'Confirmation|E&xit', 'confirmExit'),
    check(s, 'Confirmation|Di&rectory hotlist delete', 'confirmHotlistDelete'), check(s, 'Confirmation|&History cleanup', 'confirmHistoryCleanup'),
  ]);
}

/** The skins that ship with mc 4.8.30 (/usr/share/mc/skins), «< Default >» first. */
const SKINS = ['default', 'dark', 'darkfar', 'double-lines', 'featured', 'featured-plus', 'gotar', 'gray-green-purple256', 'gray-orange-blue256',
  'julia256', 'mc46', 'modarcon16', 'modarcon16-defbg', 'modarcon16-defbg-thin', 'modarcon16-thin', 'modarcon16root', 'modarcon16root-defbg',
  'modarcon16root-defbg-thin', 'modarcon16root-thin', 'modarin256', 'modarin256-defbg', 'modarin256-defbg-thin', 'modarin256-thin',
  'modarin256root', 'modarin256root-defbg', 'modarin256root-defbg-thin', 'modarin256root-thin', 'nicedark', 'sand256', 'seasons-autumn16M',
  'seasons-spring16M', 'seasons-summer16M', 'seasons-winter16M', 'xoria256', 'yadt256', 'yadt256-defbg'];

function appearance(app: McApp): void {
  const s = app.setup;
  const skin = (v: string): string => (v === 'default' ? mcT('< Default >') : v);
  // mc fits the skin's name in 20 columns on its button.
  const field = chooser(app, 'Skin:', 'Skins', SKINS, s.skin, (n, v) => { n.skin = v; }, (v) => skin(v).padEnd(20).slice(0, 20), skin);
  open(app, 'Appearance', 53, [
    { ...field, option: Object.assign(field.option, { right: true }) }, RULE, check(s, '&Shadows', 'shadows'),
  ]);
}

/** mc's codepages (Choose codepage), with its keys 0-9 and a-d. */
const CODEPAGES = ['7-bit ASCII', 'ISO 8859-1', 'ISO 8859-2', 'ISO 8859-5', 'Windows 1250', 'Windows 1251', 'CP 437', 'CP 850', 'CP 852', 'CP 866',
  'KOI8-R', 'KOI8-U', 'UTF-8', 'Other 8 bit'];

function displayBits(app: McApp): void {
  const s = app.setup;
  const listed = (c: string, i: number): string => `${'0123456789abcd'[i] ?? ' '}  ${c}`;
  open(app, 'Display bits', 55, [
    chooser(app, 'Input / display codepage:', 'Choose codepage', CODEPAGES, s.displayCodepage, (n, v) => { n.displayCodepage = v; }, (v) => v, listed),
    RULE, check(s, 'F&ull 8 bits input', 'use8thBitAsMeta', true),
  ]);
}

/** Learn keys: the keys as mc lists them (three columns); each one pressed is marked OK. Netfix's keys need no learning. */
const LEARN: readonly (readonly [string, string?])[][] = [
  [['Escape'], ...Array.from({ length: 12 }, (_, i): [string, string] => [`Function key ${i + 1}`, `F${i + 1}`])],
  [...Array.from({ length: 8 }, (_, i): [string, string] => [`Function key ${i + 13}`, `F${i + 13}`]), ['Completion/M-tab'], ['BackTab/S-tab'],
    ['Backspace', 'Backspace'], ['Up arrow', 'ArrowUp'], ['Down arrow', 'ArrowDown']],
  [['Left arrow', 'ArrowLeft'], ['Right arrow', 'ArrowRight'], ['Insert', 'Insert'], ['Delete', 'Delete'], ['Home', 'Home'], ['End key', 'End'],
    ['Page Up', 'PageUp'], ['Page Down', 'PageDown'], ['/ on keypad', '/'], ['* on keypad', '*'], ['- on keypad', '-'], ['+ on keypad', '+']],
];

function learnKeys(app: McApp): void {
  const keys = LEARN.flatMap((col, i) => [...(i ? [COLUMN] : []), ...col.map(([label, key]): Field => ({ option: { label, kind: 'key', on: false, ...(key ? { key } : {}) } }))]);
  const text = mcT('Press all the keys mentioned here. After you have done it, check\nwhich keys are not marked with OK. Press space on the missing\nkey, or click with the mouse to define it. Move around with Tab.');
  open(app, 'Learn keys', 76, [...keys, RULE, plain('text', text.replace(/^/gm, '  '))], '&Save');
}

function virtualFs(app: McApp): void {
  const s = app.setup;
  open(app, 'Virtual File System Setting', 54, [
    input(s, 'Timeout for freeing VFSs (sec):', 'vfsTimeout'), RULE,
    input(s, 'FTP anonymous password:', 'ftpPassword'), input(s, 'FTP directory cache timeout (sec):', 'ftpDirTimeout'),
    check(s, '&Always use ftp proxy:', 'ftpAlwaysProxy'), input(s, '', 'ftpProxyHost'),
    check(s, '&Use ~/.netrc', 'useNetrc'), check(s, 'Use &passive mode', 'ftpPassive'), check(s, 'Use passive mode over pro&xy', 'ftpPassiveProxy'),
  ]);
}

function save(app: McApp): void {
  const err = saveSetup(app.local, app.setup);
  if (err) { app.fail(err); return; }
  app.dirty = false;
  app.dialog = { kind: 'message', title: hotLabel(mcT('&Save setup')).text, lines: [mcFormat(mcT('Setup saved to %s'), app.local.show ? app.local.show(iniPath(app.local)) : iniPath(app.local))], error: false };
}

/** Runs an Options menu item; false when `a` is not one of them. */
export function optionAction(app: McApp, a: string): boolean {
  const run: Record<string, (app: McApp) => void> = {
    config: configuration, layout, panelOptions, confirm: confirmation, appearance, displayBits, learnKeys, vfs: virtualFs, saveSetup: save,
  };
  const f = run[a];
  if (f) { f(app); return true; }
  // Alt+, changes the layout for this session only: nothing for Auto save setup to write.
  if (a === 'split') { app.setup = { ...app.setup, horizontalSplit: !app.setup.horizontalSplit }; return true; }
  return false;
}
