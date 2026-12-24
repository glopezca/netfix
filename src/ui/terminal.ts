/** Console widget for the IOS CLI, cmd.exe and bash: ANSI colours, Tab completion, Ctrl+C/D/L and full-screen editors. */
import { t } from '../i18n/t.ts';
import { el } from './dom.ts';
import { ansiRow, columns, drawFrame, editorKey, fillAnsi } from './term-render.ts';
import { clearRequest } from '../core/ansi.ts';
import type { AnsiStyle } from '../core/ansi.ts';
import { createEditor } from '../editors/index.ts';
import { keybar } from './keybar.ts';
import type { Frame, KeyInput } from '../editors/index.ts';

/** A full-screen program shown instead of the scrollback. */
/**
 * The keys a terminal leaves to the browser's clipboard, as GNOME Terminal and the macOS one do: Ctrl+Shift+C/V,
 * Ctrl+Insert / Shift+Insert, and ⌘C/⌘V. Ctrl+C and Ctrl+V stay the program's (nano's ^V, vim's visual block).
 */
export function clipboardKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'metaKey' | 'altKey'>): 'copy' | 'paste' | null {
  const k = e.key.toLowerCase();
  if (e.altKey) return null;
  if ((e.ctrlKey && e.shiftKey && k === 'v') || (e.shiftKey && !e.ctrlKey && k === 'insert') || (e.metaKey && !e.ctrlKey && k === 'v')) return 'paste';
  if ((e.ctrlKey && e.shiftKey && k === 'c') || (e.ctrlKey && !e.shiftKey && k === 'insert') || (e.metaKey && !e.ctrlKey && k === 'c')) return 'copy';
  return null;
}

interface FullScreen {
  key(k: KeyInput): void;
  readonly ctrlClipboard?: boolean;
  /** The frame to draw, or null when the program has ended. */
  frame(width: number, height: number): Frame | null;
  /** Output to print when it ends (the shell continues). */
  finish(): string[];
}
import type { EditSpec } from '../bash/types.ts';
import type { Completion } from '../shells/base.ts';

export interface ConsoleBackend {
  prompt(): string;
  run(line: string): string[];
  help?(lineBeforeQuestion: string): string[];
  /** IOS returns the completed line; bash returns the line and every candidate. */
  complete?(line: string): string | Completion | null;
  ctrlZ?(): string[];
  secret?(): boolean;
  /** Subscribe to asynchronous output (logs). Returns an unsubscribe function. */
  onAsync?(cb: (line: string) => void): () => void;
  interrupt?(): string[];
  eof?(): string[];
  editRequest?(): EditSpec | null;
  saveEdit?(path: string, content: string): string | null;
  closeEdit?(): string[];
  screenFrame?(width: number, height: number): Frame | null;
  screenKey?(key: KeyInput): string[];
  /** Applies the device's timestamp-prompt setting to the shell (Linux: PS1). */
  applyPrompt?(): void;
  /** A command waiting live for a reply (0.92.0): its output when the wait ends; null: none. */
  later?(): Promise<string[]> | null;
  /** 0.113.0: pauses or resumes the command running (ShellSession.setPaused). */
  setPaused?(on: boolean): void;
  /** 0.116.3: true once when the local shell ended (exit, Ctrl+D): the terminal calls its onExit. */
  takeExit?(): boolean;
}

const MAX_LINES = 3000;
const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
/** Page Up / Page Down of the key bar scroll most of a screen, keeping a line or two in view. */
const PAGE_FRACTION = 0.9;

export class Terminal {
  readonly root: HTMLElement;
  private readonly screen: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly lineEl: HTMLElement;
  private readonly editorEl: HTMLElement;
  private readonly backend: ConsoleBackend;
  private readonly history: string[] = [];
  private historyIdx = 0;
  private readonly unsubscribe: (() => void) | undefined;
  private readonly afterRun: () => void;
  private readonly onExit: (() => void) | undefined;
  private style: AnsiStyle = {};
  private full: FullScreen | null = null;
  private lastTab = '';
  /** Hidden text field that receives typing for full-screen programs (virtual keyboards need a field). */
  private readonly ime: HTMLTextAreaElement;
  private ctrl = false;

  /** IOS consoles show lines starting with % (messages) in their own colour. */
  private readonly iosMessages: boolean;

  /** onExit (0.116.3): the shell ended with exit (or Ctrl+D): the window holding the terminal closes, as a real one. */
  constructor(backend: ConsoleBackend, opts: { intro?: string[]; label: string; afterRun?: () => void; iosMessages?: boolean; footer?: HTMLElement; onExit?: () => void }) {
    this.backend = backend;
    this.iosMessages = opts.iosMessages ?? false;
    this.afterRun = opts.afterRun ?? (() => undefined);
    this.onExit = opts.onExit;
    this.screen = el('div', { class: 'term-screen', role: 'log', 'aria-live': 'polite' });
    this.promptEl = el('span', { class: 'term-prompt' });
    this.input = el('input', {
      class: 'term-input', type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-label': opts.label,
    });
    this.lineEl = el('label', { class: 'term-line' }, this.promptEl, this.input);
    this.editorEl = el('div', { class: 'term-editor', tabindex: '0', role: 'application', 'aria-label': `Editor · ${opts.label}`, hidden: true });
    this.ime = el('textarea', { class: 'term-ime', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-hidden': 'true', tabindex: '-1' });
    this.root = el('div', { class: 'terminal' }, this.screen, this.lineEl, this.editorEl, this.ime, keybar(this), opts.footer);
    this.root.addEventListener('click', (e) => {
      if (window.getSelection()?.toString() !== '') return;
      if ((e.target as HTMLElement).closest('.term-keys')) return;
      if (this.full) this.focusFull(); else if (e.target !== this.input) this.input.focus();
    });
    this.ime.addEventListener('keydown', (e) => this.onEditorKey(e));
    this.ime.addEventListener('input', (e) => this.onImeInput(e as InputEvent));
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('input', () => this.onInput());
    this.editorEl.addEventListener('keydown', (e) => this.onEditorKey(e));
    this.editorEl.addEventListener('paste', (e) => this.onEditorPaste(e));
    this.unsubscribe = backend.onAsync?.((l) => this.print([l]));
    this.print(opts.intro ?? []);
    this.refreshPrompt();
    this.followLater(); // a backend already waiting (an ssh opened before the terminal)
  }

  /** The prompt setting of the device changed: apply it to the shell and draw the prompt again. */
  syncPrompt(): void {
    this.backend.applyPrompt?.();
    this.refreshPrompt();
  }

  focus(): void {
    if (this.full) this.focusFull();
    else this.input.focus({ preventScroll: true });
  }

  /** Full-screen programs: a fine pointer keeps the editor focused; touch screens type into the hidden field. */
  private focusFull(): void {
    if (window.matchMedia('(pointer: coarse)').matches) {
      this.ime.value = ' ';
      this.ime.focus({ preventScroll: true });
    } else this.editorEl.focus({ preventScroll: true });
  }

  /** The sticky Ctrl of the touch key bar; its button shows the state however the key gets used. */
  private setCtrl(on: boolean): void {
    this.ctrl = on;
    for (const b of this.root?.querySelectorAll('.term-keys [data-key="Ctrl"]') ?? []) b.setAttribute('aria-pressed', String(on));
  }

  ctrlArmed(): boolean {
    return this.ctrl;
  }

  /** A key of the touch key bar. */
  virtualKey(key: string): void {
    if (key === 'Ctrl') { this.setCtrl(!this.ctrl); return; }
    const ctrl = this.ctrl;
    this.setCtrl(false);
    if (this.full) {
      const k = key === '^C' ? { key: 'c', ctrl: true } : key === '^D' ? { key: 'd', ctrl: true } : { key, ctrl };
      this.feed([k]);
      return;
    }
    if (key === 'Tab') this.complete();
    else if (key === 'ArrowUp' || key === 'ArrowDown') this.browseHistory(key === 'ArrowUp' ? -1 : 1);
    else if (key === 'ArrowLeft' || key === 'ArrowRight') this.moveCaret(key === 'ArrowLeft' ? -1 : 1);
    else if (key === 'Home' || key === 'End') this.moveCaret(key === 'Home' ? -this.input.value.length : this.input.value.length);
    else if (key === 'PageUp' || key === 'PageDown') this.scrollPage(key === 'PageUp' ? -1 : 1);
    else if (key === '^C') this.ctrlKey('c');
    else if (key === '^D') this.ctrlKey('d');
    this.input.focus({ preventScroll: true });
  }

  private scrollPage(direction: -1 | 1): void {
    this.screen.scrollBy({ top: direction * this.screen.clientHeight * PAGE_FRACTION });
  }

  private moveCaret(delta: number): void {
    const pos = Math.max(0, Math.min(this.input.value.length, (this.input.selectionStart ?? 0) + delta));
    this.input.setSelectionRange(pos, pos);
  }

  /** Text typed on a virtual keyboard into the hidden field (" " is a sentinel so Backspace is seen). */
  private onImeInput(e: InputEvent): void {
    const value = this.ime.value;
    const keys: KeyInput[] = [];
    if (value === '' || e.inputType === 'deleteContentBackward') keys.push({ key: 'Backspace' });
    else for (const ch of value.slice(1)) keys.push(ch === '\n' ? { key: 'Enter' } : { key: ch, ctrl: this.ctrl });
    this.setCtrl(false);
    this.ime.value = ' ';
    this.feed(keys);
  }

  private feed(keys: readonly KeyInput[]): void {
    const full = this.full;
    if (!full) return;
    for (const k of keys) full.key(k);
    if (!this.redrawEditor()) this.closeFullScreen();
  }

  dispose(): void {
    this.unsubscribe?.();
  }

  print(lines: readonly string[]): void {
    if (lines.length === 0) return;
    const frag = document.createDocumentFragment();
    for (const raw of lines) {
      const req = clearRequest(raw);
      if (req.clear) { this.screen.textContent = ''; frag.textContent = ''; if (req.after === '') continue; }
      const r = ansiRow(req.after, this.style, this.iosMessages && raw.startsWith('%') ? 'term-row term-msg' : 'term-row');
      this.style = r.style;
      frag.appendChild(r.row);
    }
    this.screen.appendChild(frag);
    while (this.screen.childElementCount > MAX_LINES) this.screen.firstElementChild?.remove();
    this.screen.scrollTop = this.screen.scrollHeight;
  }

  private refreshPrompt(): void {
    fillAnsi(this.promptEl, this.backend.prompt());
    const secret = this.backend.secret?.() ?? false;
    this.input.classList.toggle('term-secret', secret);
    this.screen.scrollTop = this.screen.scrollHeight;
  }

  private echo(text: string): void {
    const secret = this.backend.secret?.() ?? false;
    this.print([`${this.backend.prompt()}${secret ? '' : text}`]);
  }

  /** Prints a command's output, then opens the editor if a program asked for one. */
  private after(lines: readonly string[]): void {
    this.print(lines);
    this.afterRun();
    // a new shell is ready behind it: the next time the terminal opens, it starts clean
    if (this.onExit && this.backend.takeExit?.()) {
      this.screen.textContent = '';
      this.onExit();
    }
    this.refreshPrompt();
    this.openFullScreenIfRequested();
    this.followLater();
  }

  /** A command waiting live for a reply (0.92.0): the rest of its output, and the prompt, when the wait ends. */
  private followLater(): void {
    const next = this.backend.later?.();
    if (next) void next.then((l) => this.after(l), () => this.after([]));
  }

  /** 0.113.0: pauses or resumes the command running (a host page's Pause); resumed, what it prints next follows. */
  setPaused(on: boolean): void {
    this.backend.setPaused?.(on);
    if (!on) this.followLater();
  }

  /** 0.113.0: Ctrl+C as if pressed (a host page's Stop button): ^C, the command's end and the prompt. */
  interrupt(): void {
    if (!this.full) this.ctrlKey('c');
  }

  /** 0.134.0: at its prompt: no full-screen program and no password being asked (a typed line would become it). */
  atPrompt(): boolean {
    return !this.full && !(this.backend.secret?.() ?? false);
  }

  /** A line run as if typed and Enter pressed (a host page's Run button); ignored while a full-screen program is open. */
  type(line: string): void {
    if (this.full) return;
    this.input.value = line;
    this.submit();
  }

  private submit(): void {
    const text = this.input.value;
    this.echo(text);
    this.input.value = '';
    if (text.trim() !== '' && !(this.backend.secret?.() ?? false)) {
      this.history.push(text);
      this.historyIdx = this.history.length;
    }
    this.after(this.backend.run(text));
  }

  /** IOS shows help as soon as `?` is typed, keeping the rest of the line. */
  private onInput(): void {
    if (this.ctrl) {
      // Sticky Ctrl from the key bar: the letter just typed is the control key.
      const ch = this.input.value.slice(-1).toLowerCase();
      this.input.value = this.input.value.slice(0, -1);
      this.setCtrl(false);
      this.ctrlKey(ch);
      return;
    }
    const v = this.input.value;
    if (!v.endsWith('?') || !this.backend.help) return;
    const before = v.slice(0, -1);
    this.echo(v);
    this.print(this.backend.help(before));
    this.input.value = before;
    this.refreshPrompt();
  }

  private onKey(e: KeyboardEvent): void {
    // 0.120.0: Alt+↑/↓ and Alt+PgUp/PgDn are the window's (maximise, restore, its tabs), not the history's or the scroll's
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^(ArrowUp|ArrowDown|PageUp|PageDown)$/.test(e.key)) return;
    const ctrl = e.ctrlKey && !e.altKey;
    const k = e.key.toLowerCase();
    if (e.key === 'Enter') { e.preventDefault(); this.submit(); }
    else if (e.key === 'Tab') { e.preventDefault(); this.complete(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); this.browseHistory(e.key === 'ArrowUp' ? -1 : 1); }
    // RePág/AvPág (also with Shift, as in GNOME Terminal) roll the screen: the command line has the focus, so they never reached it
    else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); this.scrollPage(e.key === 'PageUp' ? -1 : 1); }
    else if (ctrl && ['z', 'c', 'd', 'l'].includes(k) && !(k === 'c' && this.input.selectionStart !== this.input.selectionEnd)) {
      if (this.ctrlKey(k)) e.preventDefault();
    }
    if (e.key !== 'Tab') this.lastTab = '';
  }

  /** Ctrl+Z, Ctrl+C, Ctrl+D and Ctrl+L on the command line; true when handled. */
  private ctrlKey(k: string): boolean {
    if (k === 'z' && this.backend.ctrlZ) {
      this.echo(`${this.input.value}^Z`);
      this.input.value = '';
      this.after(this.backend.ctrlZ());
    } else if (k === 'c') {
      this.echo(`${this.input.value}^C`);
      this.input.value = '';
      this.after(this.backend.interrupt?.() ?? []);
    } else if (k === 'd' && this.input.value === '' && this.backend.eof) {
      this.echo('');
      this.after(this.backend.eof());
    } else if (k === 'l') {
      this.screen.textContent = '';
    } else return false;
    return true;
  }

  private complete(): void {
    const value = this.input.value;
    const r = this.backend.complete?.(value);
    if (!r) return;
    if (typeof r === 'string') { this.input.value = r; return; }
    if (r.candidates.length > 1 && r.line === value && this.lastTab === value) {
      this.echo(value);
      this.print(columns(r.candidates, this.cols()));
    }
    this.input.value = r.line;
    this.lastTab = r.line;
  }

  private browseHistory(delta: number): void {
    if (this.history.length === 0) return;
    this.historyIdx = Math.min(this.history.length, Math.max(0, this.historyIdx + delta));
    this.input.value = this.history[this.historyIdx] ?? '';
    const end = this.input.value.length;
    this.input.setSelectionRange(end, end);
  }

  // ------------------------------------------------------------ full-screen programs (nano, vim, mc)

  /** nano/vim run here with a local engine; mc runs where the shell runs and sends frames. */
  private openFullScreenIfRequested(): void {
    if (this.full) return;
    const spec = this.backend.editRequest?.();
    const backend = this.backend;
    if (spec) {
      const editor = createEditor(spec, { save: (path, content) => (backend.saveEdit ? backend.saveEdit(path, content) : t('term.cantSave')) });
      this.full = {
        key: (k) => editor.key(k), frame: (w, h) => (editor.closed ? null : editor.frame(w, h)), finish: () => backend.closeEdit?.() ?? [],
        get ctrlClipboard() { return editor.ctrlClipboard === true; },
      };
    } else if (backend.screenFrame?.(DEFAULT_COLS, DEFAULT_ROWS)) {
      let pending: string[] = [];
      this.full = { key: (k) => { pending = [...pending, ...(backend.screenKey?.(k) ?? [])]; }, frame: (w, h) => backend.screenFrame?.(w, h) ?? null, finish: () => pending };
    } else return;
    this.screen.hidden = true;
    this.lineEl.hidden = true;
    this.editorEl.hidden = false;
    this.root.dataset.full = 'true';
    this.redrawEditor();
    this.focusFull();
  }

  private closeFullScreen(): void {
    const finish = this.full?.finish;
    this.full = null;
    delete this.root.dataset.full;
    this.editorEl.hidden = true;
    this.screen.hidden = false;
    this.lineEl.hidden = false;
    this.after(finish?.() ?? []);
    if (!this.full) this.input.focus({ preventScroll: true });
  }

  private cols(): number {
    const probe = el('span', { class: 'term-probe' }, 'MMMMMMMMMM');
    this.root.appendChild(probe);
    const charWidth = probe.getBoundingClientRect().width / 10;
    probe.remove();
    const width = this.root.clientWidth - 24;
    return charWidth > 0 && width > 0 ? Math.max(20, Math.floor(width / charWidth)) : DEFAULT_COLS;
  }

  /** Draws the current frame; returns false when the program has ended. */
  private redrawEditor(): boolean {
    if (!this.full) return false;
    const probe = el('div', { class: 'ed-row term-probe' }, 'M');
    this.editorEl.appendChild(probe);
    const lineHeight = probe.getBoundingClientRect().height;
    probe.remove();
    // The editor's own box: on touch screens the key bar takes part of the terminal, and the last rows must stay visible.
    const room = (this.editorEl.clientHeight || this.root.clientHeight) - 16;
    const rows = lineHeight > 0 ? Math.max(6, Math.floor(room / lineHeight)) : DEFAULT_ROWS;
    const frame = this.full.frame(this.cols(), rows);
    if (frame) drawFrame(this.editorEl, frame);
    return frame !== null;
  }

  private onEditorKey(e: KeyboardEvent): void {
    const k = editorKey(e);
    // Virtual keyboards report "Unidentified"/"Process": their text arrives through the input event.
    if (!k || !this.full || k.key === 'Unidentified' || k.key === 'Process') return;
    // The browser's copy and paste (the paste event types the text): its keys, Ctrl+C/V where the program has none, or with text selected.
    const ctrlCV = k.ctrl && !k.shift && !k.alt && ['v', 'c'].includes(k.key.toLowerCase());
    const clip = clipboardKey(e);
    // Browsers have no Ctrl+Shift+C (it opens the developer tools): copy the selection here (the copy event still fires).
    if (clip === 'copy' && window.getSelection()?.toString()) { e.preventDefault(); document.execCommand('copy'); return; }
    if (clip || (ctrlCV && (this.full.ctrlClipboard || window.getSelection()?.toString()))) return;
    e.preventDefault();
    e.stopPropagation();
    this.feed([this.ctrl ? { ...k, ctrl: true } : k]);
    this.setCtrl(false);
  }

  private onEditorPaste(e: ClipboardEvent): void {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const full = this.full;
    if (!full || !text) return;
    e.preventDefault();
    for (const ch of text.replace(/\r\n?/g, '\n')) full.key({ key: ch === '\n' ? 'Enter' : ch === '\t' ? 'Tab' : ch });
    if (!this.redrawEditor()) this.closeFullScreen();
  }
}
