/**
 * Midnight Commander's setup: what the Options menu's dialogs change (Configuration, Layout, Panel options,
 * Confirmation, Appearance, Display bits, Virtual FS), saved by Options › Save setup in mc's own ini file
 * (~/.config/mc/ini; on Windows %APPDATA%\Midnight Commander\ini) with mc 4.8.30's sections, keys and defaults, and
 * read again when mc starts.
 */
import type { McFs } from './mc-fs.ts';
import { joinPath } from './mc-fs.ts';

export const DEFAULT_SETUP = {
  // Configuration: File operations, Esc key mode, Pause after run, Other options.
  verbose: true, computeTotals: true, classicProgressbar: true, mkdirAutoname: true, preallocateSpace: false,
  oldEscMode: true, escTimeout: 1000000, pauseAfterRun: 1,
  useInternalEdit: false, useInternalView: true, askFilename: false, autoMenu: false, dropMenus: false, shellPatterns: true,
  completeShowAll: false, rotatingDash: true, cdSymlinks: true, safeDelete: false, safeOverwrite: false, autoSaveSetup: true,
  // Layout.
  horizontalSplit: false, verticalEqual: true, horizontalEqual: true, leftPanelSize: 50, topPanelSize: 0, outputLines: 0,
  menubarVisible: true, commandPrompt: true, keybarVisible: true, hintbarVisible: true, xtermTitle: true, freeSpace: true,
  // Panel options.
  showMiniInfo: true, kilobyteSi: false, mixAllFiles: false, showBackups: true, showDotFiles: true, fastReload: false,
  markMovesDown: true, reverseFilesOnly: true, simpleSwap: false, autoSavePanels: false,
  lynxMotion: false, pageScrolling: true, centerScrolling: false, mousePageScrolling: true,
  fileTypes: true, permissions: false, quickSearch: 2,
  // Confirmation.
  confirmDelete: true, confirmOverwrite: true, confirmExecute: false, confirmExit: false, confirmHotlistDelete: false,
  confirmHistoryCleanup: true,
  // Appearance and Display bits.
  skin: 'default', shadows: true, displayCodepage: 'UTF-8', use8thBitAsMeta: false,
  // Virtual FS.
  vfsTimeout: 60, ftpPassword: 'anonymous@', ftpDirTimeout: 900, ftpAlwaysProxy: false, ftpProxyHost: 'gate', useNetrc: true,
  ftpPassive: true, ftpPassiveProxy: false,
};

export type McSetup = { -readonly [K in keyof typeof DEFAULT_SETUP]: (typeof DEFAULT_SETUP)[K] };

const MC = 'Midnight-Commander';
/** Each setting: its ini section and key, as mc writes them (in mc's order). */
const KEYS: readonly (readonly [keyof McSetup, string, string])[] = [
  ['verbose', MC, 'verbose'], ['shellPatterns', MC, 'shell_patterns'], ['autoSaveSetup', MC, 'auto_save_setup'],
  ['preallocateSpace', MC, 'preallocate_space'], ['autoMenu', MC, 'auto_menu'], ['useInternalView', MC, 'use_internal_view'],
  ['useInternalEdit', MC, 'use_internal_edit'], ['confirmDelete', MC, 'confirm_delete'], ['confirmOverwrite', MC, 'confirm_overwrite'],
  ['confirmExecute', MC, 'confirm_execute'], ['confirmHistoryCleanup', MC, 'confirm_history_cleanup'], ['confirmExit', MC, 'confirm_exit'],
  ['confirmHotlistDelete', MC, 'confirm_directory_hotlist_delete'], ['safeDelete', MC, 'safe_delete'], ['safeOverwrite', MC, 'safe_overwrite'],
  ['use8thBitAsMeta', MC, 'use_8th_bit_as_meta'], ['dropMenus', MC, 'drop_menus'], ['oldEscMode', MC, 'old_esc_mode'],
  ['cdSymlinks', MC, 'cd_symlinks'], ['completeShowAll', MC, 'show_all_if_ambiguous'], ['computeTotals', MC, 'file_op_compute_totals'],
  ['classicProgressbar', MC, 'classic_progressbar'], ['useNetrc', MC, 'use_netrc'], ['ftpAlwaysProxy', MC, 'ftpfs_always_use_proxy'],
  ['ftpPassive', MC, 'ftpfs_use_passive_connections'], ['ftpPassiveProxy', MC, 'ftpfs_use_passive_connections_over_proxy'],
  ['askFilename', MC, 'editor_ask_filename_before_edit'], ['rotatingDash', MC, 'nice_rotating_dash'], ['shadows', MC, 'shadows'],
  ['mkdirAutoname', MC, 'auto_fill_mkdir_name'], ['pauseAfterRun', MC, 'pause_after_run'], ['escTimeout', MC, 'old_esc_mode_timeout'],
  ['vfsTimeout', MC, 'vfs_timeout'], ['ftpDirTimeout', MC, 'ftpfs_directory_timeout'], ['skin', MC, 'skin'],
  ['outputLines', 'Layout', 'output_lines'], ['leftPanelSize', 'Layout', 'left_panel_size'], ['topPanelSize', 'Layout', 'top_panel_size'],
  ['hintbarVisible', 'Layout', 'message_visible'], ['keybarVisible', 'Layout', 'keybar_visible'], ['xtermTitle', 'Layout', 'xterm_title'],
  ['commandPrompt', 'Layout', 'command_prompt'], ['menubarVisible', 'Layout', 'menubar_visible'], ['freeSpace', 'Layout', 'free_space'],
  ['horizontalSplit', 'Layout', 'horizontal_split'], ['verticalEqual', 'Layout', 'vertical_equal'], ['horizontalEqual', 'Layout', 'horizontal_equal'],
  ['ftpProxyHost', 'Misc', 'ftp_proxy_host'], ['ftpPassword', 'Misc', 'ftpfs_password'], ['displayCodepage', 'Misc', 'display_codepage'],
  ['showMiniInfo', 'Panels', 'show_mini_info'], ['kilobyteSi', 'Panels', 'kilobyte_si'], ['mixAllFiles', 'Panels', 'mix_all_files'],
  ['showBackups', 'Panels', 'show_backups'], ['showDotFiles', 'Panels', 'show_dot_files'], ['fastReload', 'Panels', 'fast_reload'],
  ['markMovesDown', 'Panels', 'mark_moves_down'], ['reverseFilesOnly', 'Panels', 'reverse_files_only'],
  ['autoSavePanels', 'Panels', 'auto_save_setup_panels'], ['lynxMotion', 'Panels', 'navigate_with_arrows'],
  ['pageScrolling', 'Panels', 'panel_scroll_pages'], ['centerScrolling', 'Panels', 'panel_scroll_center'],
  ['mousePageScrolling', 'Panels', 'mouse_move_pages'], ['fileTypes', 'Panels', 'filetype_mode'], ['permissions', 'Panels', 'permission_mode'],
  ['quickSearch', 'Panels', 'quick_search_mode'], ['simpleSwap', 'Panels', 'simple_swap'],
];

/** The folder of the ini file under the home folder. */
export const iniDir = (fs: McFs): string => joinPath(fs.profile ?? fs.home, fs.windows ? 'AppData/Roaming/Midnight Commander' : '.config/mc');
export const iniPath = (fs: McFs): string => joinPath(iniDir(fs), 'ini');

/** `text` as the type of `field`'s default; undefined when it is not one (a key with a bad value keeps the default). */
function parsed(field: keyof McSetup, text: string): boolean | number | string | undefined {
  const def = DEFAULT_SETUP[field];
  if (typeof def === 'boolean') return text === 'true' || text === '1' ? true : text === 'false' || text === '0' ? false : undefined;
  if (typeof def === 'number') return /^\d{1,9}$/.test(text) ? Number(text) : undefined;
  return text;
}

/** The setup in the ini file, over the defaults (no file, or a key missing or not of its type: the default). */
export function loadSetup(fs: McFs): McSetup {
  // With the host's editor program (as $VIEWER), Enter and F3 open files in it: Use internal view starts off.
  const setup: McSetup = { ...DEFAULT_SETUP, useInternalView: fs.edit === undefined };
  const text = fs.read(iniPath(fs));
  if (typeof text !== 'string') return setup;
  const values: Record<string, unknown> = setup;
  let section = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const head = /^\[(.+)\]$/.exec(line);
    if (head) { section = head[1] ?? ''; continue; }
    const kv = /^([^=]+)=(.*)$/.exec(line);
    const def = kv && KEYS.find(([, s, k]) => s === section && k === kv[1]?.trim());
    const value = def ? parsed(def[0], kv?.[2]?.trim() ?? '') : undefined;
    if (def && value !== undefined) values[def[0]] = value;
  }
  return setup;
}

export function setupText(setup: Readonly<McSetup>): string {
  const sections = [...new Set(KEYS.map(([, s]) => s))];
  return sections.map((s) => [`[${s}]`, ...KEYS.filter(([, sec]) => sec === s).map(([f, , k]) => `${k}=${String(setup[f])}`)].join('\n')).join('\n\n') + '\n';
}

/** Writes the ini file (making its folder); an error message or null. */
export function saveSetup(fs: McFs, setup: Readonly<McSetup>): string | null {
  return fs.mkdir(iniDir(fs)) ?? fs.write(iniPath(fs), setupText(setup));
}
