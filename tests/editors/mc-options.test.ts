/**
 * Midnight Commander's Options menu as mc 4.8.30 draws it (the dialogs below are copied from the real one at 100×32,
 * English), the menu bar as mc shows it (hotkeys only while active; F9 drops a menu only with Drop down menus on) and
 * what Netfix carries out of the options.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import { hostSystem } from '../../src/shells/host-system.ts';
import type { ShellSession } from '../../src/shells/base.ts';
import type { KeyInput } from '../../src/editors/buffer.ts';
import { setLocale } from '../../src/i18n/locale.ts';
import { menuBar } from '../../src/editors/mc-menu.ts';

const W = 100;
const H = 32;
const rows = (sh: ShellSession): string[] => (sh.screenFrame?.(W, H)?.rows ?? []).map((r) => r.map((s) => s.text).join(''));
const press = (sh: ShellSession, ...keys: (string | KeyInput)[]): void => { for (const k of keys) sh.screenKey?.(typeof k === 'string' ? { key: k } : k); };
const has = (sh: ShellSession, text: string): boolean => rows(sh).some((r) => r.includes(text));
/** Options (F9, three titles on, ↓) and an item's hotkey. */
const options = (sh: ShellSession, hotkey: string): void => press(sh, 'F9', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown', hotkey);

function mc(setup = ''): { sh: ShellSession; pc: Pc } {
  const t = new Topology();
  const pc = t.add('pc', 0, 0).device as Pc;
  const sh = createShell(pc, 'linux');
  sh.run(`mkdir -p docs/sub && touch docs/a.txt docs/a.txt~${setup}`);
  sh.run('mc docs');
  rows(sh); // a first frame: the screen's size (Layout shows the panels' widths)
  return { sh, pc };
}

/** The dialog on screen: from its titled top border to its bottom one. */
function dialog(sh: ShellSession): string {
  const r = rows(sh);
  const top = r.findIndex((x, i) => i > 1 && /┌─+ \S/.test(x) && x.indexOf('┌') > 2);
  const c = r[top]?.indexOf('┌') ?? 0;
  const w = (r[top]?.indexOf('┐', c) ?? 0) - c + 1;
  const end = r.findIndex((x, i) => i > top && x[c] === '└');
  return r.slice(top, end + 1).map((x) => x.slice(c, c + w)).join('\n');
}

const REAL: Record<string, string> = {
  c: `┌─────────────────── Configure options ───────────────────┐
│ ┌ File operations ────────┐ ┌ Other options ──────────┐ │
│ │ [x] Verbose operation   │ │ [ ] Use internal edit   │ │
│ │ [x] Compute totals      │ │ [x] Use internal view   │ │
│ │ [x] Classic progressbar │ │ [ ] Ask new file name   │ │
│ │ [x] Mkdir autoname      │ │ [ ] Auto menus          │ │
│ │ [ ] Preallocate space   │ │ [ ] Drop down menus     │ │
│ └─────────────────────────┘ │ [x] Shell patterns      │ │
│ ┌ Esc key mode ───────────┐ │ [ ] Complete: show all  │ │
│ │ [x] Single press        │ │ [x] Rotating dash       │ │
│ │ Timeout: 1000000        │ │ [x] Cd follows links    │ │
│ └─────────────────────────┘ │ [ ] Safe delete         │ │
│ ┌ Pause after run ────────┐ │ [ ] Safe overwrite      │ │
│ │ ( ) Never               │ │ [x] Auto save setup     │ │
│ │ (*) On dumb terminals   │ │                         │ │
│ │ ( ) Always              │ │                         │ │
│ └─────────────────────────┘ └─────────────────────────┘ │
├─────────────────────────────────────────────────────────┤
│                   [< OK >] [ Cancel ]                   │
└─────────────────────────────────────────────────────────┘`,
  l: `┌─────────────────────── Layout ────────────────────────┐
│ ┌ Panel split ───────────┐ ┌ Other options ─────────┐ │
│ │ (*) Vertical           │ │ [x] Menubar visible    │ │
│ │ ( ) Horizontal         │ │ [x] Command prompt     │ │
│ │ [x] Equal split        │ │ [x] Keybar visible     │ │
│ │ 050[<] = [>]050        │ │ [x] Hintbar visible    │ │
│ └────────────────────────┘ │ [x] XTerm window title │ │
│ ┌ Console output ────────┐ │ [x] Show free space    │ │
│ │ Output lines:[+]00[-]  │ │                        │ │
│ └────────────────────────┘ └────────────────────────┘ │
├───────────────────────────────────────────────────────┤
│                  [< OK >] [ Cancel ]                  │
└───────────────────────────────────────────────────────┘`,
  p: `┌──────────────────────── Panel options ────────────────────────┐
│ ┌ Main options ──────────────┐ ┌ Navigation ────────────────┐ │
│ │ [x] Show mini-status       │ │ [ ] Lynx-like motion       │ │
│ │ [ ] Use SI size units      │ │ [x] Page scrolling         │ │
│ │ [ ] Mix all files          │ │ [ ] Center scrolling       │ │
│ │ [x] Show backup files      │ │ [x] Mouse page scrolling   │ │
│ │ [x] Show hidden files      │ └────────────────────────────┘ │
│ │ [ ] Fast dir reload        │ ┌ File highlight ────────────┐ │
│ │ [x] Mark moves down        │ │ [x] File types             │ │
│ │ [x] Reverse files only     │ │ [ ] Permissions            │ │
│ │ [ ] Simple swap            │ └────────────────────────────┘ │
│ │ [ ] Auto save panels setup │ ┌ Quick search ──────────────┐ │
│ │                            │ │ ( ) Case insensitive       │ │
│ │                            │ │ ( ) Case sensitive         │ │
│ │                            │ │ (*) Use panel sort mode    │ │
│ └────────────────────────────┘ └────────────────────────────┘ │
├───────────────────────────────────────────────────────────────┤
│                      [< OK >] [ Cancel ]                      │
└───────────────────────────────────────────────────────────────┘`,
  o: `┌────────────── Confirmation ──────────────┐
│ [x] Delete                               │
│ [x] Overwrite                            │
│ [ ] Execute                              │
│ [ ] Exit                                 │
│ [ ] Directory hotlist delete             │
│ [x] History cleanup                      │
├──────────────────────────────────────────┤
│           [< OK >] [ Cancel ]            │
└──────────────────────────────────────────┘`,
  a: `┌─────────────────── Appearance ────────────────────┐
│ Skin:                    [ < Default >          ] │
├───────────────────────────────────────────────────┤
│ [x] Shadows                                       │
├───────────────────────────────────────────────────┤
│                [< OK >] [ Cancel ]                │
└───────────────────────────────────────────────────┘`,
  d: `┌─────────────────── Display bits ────────────────────┐
│ Input / display codepage: [ UTF-8 ]                 │
├─────────────────────────────────────────────────────┤
│ [x] Full 8 bits input                               │
├─────────────────────────────────────────────────────┤
│                 [< OK >] [ Cancel ]                 │
└─────────────────────────────────────────────────────┘`,
  k: `┌─────────────────────────────── Learn keys ───────────────────────────────┐
│  [Escape          ]     [Function key 13 ]     [Left arrow      ]        │
│  [Function key 1  ]     [Function key 14 ]     [Right arrow     ]        │
│  [Function key 2  ]     [Function key 15 ]     [Insert          ]        │
│  [Function key 3  ]     [Function key 16 ]     [Delete          ]        │
│  [Function key 4  ]     [Function key 17 ]     [Home            ]        │
│  [Function key 5  ]     [Function key 18 ]     [End key         ]        │
│  [Function key 6  ]     [Function key 19 ]     [Page Up         ]        │
│  [Function key 7  ]     [Function key 20 ]     [Page Down       ]        │
│  [Function key 8  ]     [Completion/M-tab]     [/ on keypad     ]        │
│  [Function key 9  ]     [BackTab/S-tab   ]     [* on keypad     ]        │
│  [Function key 10 ]     [Backspace       ]     [- on keypad     ]        │
│  [Function key 11 ]     [Up arrow        ]     [+ on keypad     ]        │
│  [Function key 12 ]     [Down arrow      ]                               │
├──────────────────────────────────────────────────────────────────────────┤
│   Press all the keys mentioned here. After you have done it, check       │
│   which keys are not marked with OK. Press space on the missing          │
│   key, or click with the mouse to define it. Move around with Tab.       │
├──────────────────────────────────────────────────────────────────────────┤
│                          [< Save >] [ Cancel ]                           │
└──────────────────────────────────────────────────────────────────────────┘`,
  v: `┌─────────── Virtual File System Setting ────────────┐
│ Timeout for freeing VFSs (sec): 60                 │
├────────────────────────────────────────────────────┤
│ FTP anonymous password: anonymous@                 │
│ FTP directory cache timeout (sec): 900             │
│ [ ] Always use ftp proxy:                          │
│ gate                                               │
│ [x] Use ~/.netrc                                   │
│ [x] Use passive mode                               │
│ [ ] Use passive mode over proxy                    │
├────────────────────────────────────────────────────┤
│                [< OK >] [ Cancel ]                 │
└────────────────────────────────────────────────────┘`,
};

test('every Options dialog is mc 4.8.30\'s: its groups, items, defaults, widths and buttons', () => {
  setLocale('en-GB');
  try {
    for (const [hotkey, real] of Object.entries(REAL)) {
      const { sh } = mc();
      options(sh, hotkey);
      assert.equal(dialog(sh), real, `Options › ${hotkey}`);
    }
  } finally {
    setLocale('es-ES');
  }
});

test('the menu bar marks its hotkeys only while active; F9 drops a menu only with Drop down menus on', () => {
  assert.ok(!menuBar(80, null).some((s) => s.style === 'hotkey'), 'inactive: no hotkeys marked');
  assert.ok(menuBar(80, { menu: 0, item: 0, dropped: false }).some((s) => s.style === 'hotkey'), 'active');
  const { sh } = mc();
  options(sh, 'c');
  press(sh, 'd', 'Enter', 'F9');
  assert.ok(has(sh, 'forMato de listado...'), 'menús Desplegables on: F9 opens Izquierdo');
});

test('Learn keys marks each key pressed with mc\'s mark; Appearance\'s skin list sets the skin Save setup writes', () => {
  const { sh, pc } = mc();
  options(sh, 't');
  press(sh, 'F3', 'Home');
  assert.ok(has(sh, '[F3              ] ✓') && has(sh, '[Inicio          ] ✓'));
  press(sh, 'Enter');
  options(sh, 'a');
  press(sh, 'Enter');
  assert.ok(has(sh, ' Skins ') && has(sh, '< Por defecto >'), 'the list of skins');
  press(sh, 'ArrowDown', 'Enter');
  assert.ok(has(sh, '[ dark                 ]'), 'back in Aspecto with the one picked');
  press(sh, 's', 'Enter');
  options(sh, 'g');
  const ini = hostSystem(pc).fs.readFile('/home/alumno/.config/mc/ini');
  assert.match(ini, /^skin=dark$/m);
  assert.match(ini, /^shadows=false$/m);
  assert.match(ini, /\[Panels\][\s\S]*^show_backups=true$/m);
});

test('Panel options: Show backup files off hides names ending in ~; Lynx-like motion enters folders with → and leaves with ←', () => {
  const { sh } = mc();
  assert.ok(has(sh, 'a.txt~'));
  options(sh, 'l');
  press(sh, 'a', 'x', 'Enter'); // mostrar Archivos de respaldo off, navegación al estilo LynX on
  assert.ok(!has(sh, 'a.txt~'));
  press(sh, 'ArrowDown', 'ArrowRight');
  assert.match(rows(sh)[1] ?? '', /~\/docs\/sub/);
  press(sh, 'ArrowLeft');
  assert.match(rows(sh)[1] ?? '', /─ ~\/docs ─/);
});
