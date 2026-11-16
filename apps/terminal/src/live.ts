// One xterm.js instance bound to one host PTY session. Output arrives as binary frames over the PTY websocket (see
// ptylink.ts for the flow control that keeps a flood from burying the webview); keystrokes go back the same way.
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type IMarker } from "@xterm/xterm";
import { isSecretPrompt } from "./history";
import { shortcutFor, type Shortcut } from "./keys";
import { LineTracker } from "./linetrack";
import { needsPasteConfirm, sanitizePaste } from "./paste";
import { attachRenderer, probeGl, type GlProbe, type RendererDeps, type RendererHandle, type RendererKind } from "./renderer";
import { lastLines } from "./sessions";
import { xtermOptions, type OsKind, type TermSettings } from "./settings";
import type { Rect } from "./layout";
import { CommandMarks, findFileLinks, jumpTarget, parseOsc133, parseOsc7, type FileLink } from "./shellint";
import { findColors, schemeIsDark, schemeTheme, type SchemeId } from "./theme";
import type { PtyLink } from "./ptylink";

export interface LiveHooks {
  onSelection(text: string): void;
  onContextMenu(x: number, y: number): void;
  onAskAgent(): void;
  onCopied(ok: boolean): void;
  onExit(code: number | null, id: string): void;
  /** Open the find bar. */
  onFind(): void;
  /** Move to the next (1) or previous (-1) match of the current search. */
  onFindStep(dir: 1 | -1): void;
  /** Font zoom: 1 bigger, -1 smaller, 0 back to the default. */
  onZoom(step: 1 | -1 | 0): void;
  /** Ask the person before pasting this text; resolve true to paste. */
  onConfirmPaste(text: string): Promise<boolean>;
  /** A link was activated (Cmd/Ctrl-click). */
  onLink(uri: string): void;
  onRenderer?(kind: RendererKind, reason: string): void;
  onFindResults?(index: number, count: number): void;
  /** Open the command history picker. */
  onHistory?(): void;
  /** A line was typed and submitted at this session's prompt (never from a full-screen program or an echo-off prompt). */
  onCommand?(line: string, id: string): void;
  /** Any other app shortcut pressed inside the terminal (tabs, splits, prompt jumps, ...). */
  onShortcut?(sc: Shortcut): void;
  /** Keystrokes typed into this session (for broadcast input to the other panes of the tab). */
  onInput?(data: string, id: string): void;
  /** The pane was clicked or focused (it becomes the tab's focused pane). */
  onFocus?(id: string): void;
  /** Shell integration: the folder (OSC 7), the title (OSC 0/2), a finished command (OSC 133 D), a bell. */
  onCwd?(cwd: string, id: string): void;
  onTitle?(title: string, id: string): void;
  onCommandDone?(exitCode: number | null, id: string): void;
  onBell?(id: string): void;
  /** A `path:line` link was activated (Cmd/Ctrl-click); `cwd` is the folder the shell was in. */
  onFileLink?(link: FileLink, cwd: string, id: string): void;
}

export interface LiveOptions {
  dark: boolean;
  settings: TermSettings;
  os: OsKind;
  hooks: LiveHooks;
  /** Colour scheme of this session (its profile's, else the setting). */
  scheme?: SchemeId;
  /** The folder the session started in, until the shell reports one (OSC 7). */
  cwd?: string;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* sandboxed iframes may refuse: fall back to a user-gesture copy */ }
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.appendChild(ta);
  const prev = document.activeElement as HTMLElement | null;
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove(); prev?.focus?.();
  return ok;
}

/** Trailing-edge debounce with a ceiling, so a long drag-resize still refits every `maxWait` ms. */
export function debounce(fn: () => void, wait: number, maxWait = wait * 4) {
  let t: ReturnType<typeof setTimeout> | null = null;
  let first = 0;
  const run = () => { if (t) clearTimeout(t); t = null; first = 0; fn(); };
  const call = () => {
    const now = Date.now();
    if (!first) first = now;
    if (t) clearTimeout(t);
    t = setTimeout(run, Math.max(0, Math.min(wait, first + maxWait - now)));
  };
  call.cancel = () => { if (t) clearTimeout(t); t = null; first = 0; };
  call.flush = () => { if (t) run(); };
  return call;
}

/** The last `n` lines of a buffer as text, reading only what is needed (not the whole scrollback). */
export function bufferTail(buf: { length: number; getLine(i: number): { translateToString(trim?: boolean): string } | undefined }, n: number): string {
  let end = buf.length;
  while (end > 0 && !(buf.getLine(end - 1)?.translateToString(true) ?? "").length) end--;
  const start = Math.max(0, end - n);
  const out: string[] = [];
  for (let i = start; i < end; i++) out.push(buf.getLine(i)?.translateToString(true) ?? "");
  return lastLines(out.join("\n"), n);
}

const realDeps: RendererDeps = {
  probe: (() => { let v: GlProbe | null = null; return () => (v ??= probeGl()); })(),
  createAddon: () => new WebglAddon(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export class LiveSession {
  readonly term: Terminal;
  readonly fit = new FitAddon();
  readonly search = new SearchAddon({ highlightLimit: 2000 });
  readonly el: HTMLDivElement;
  readonly renderer: RendererHandle;
  id = "";
  conn: PtyLink | null = null;
  ended = false;
  exitCode: number | null = null;
  private offs: (() => void)[] = [];
  private settings: TermSettings;
  private visible = false;
  private dark: boolean;
  private tracker = new LineTracker();
  private scheme: SchemeId;
  /** Shell integration state: prompt marks (lines follow scrollback trimming), exit codes, the folder. */
  readonly marks = new CommandMarks();
  private prompts: IMarker[] = [];
  cwd: string;
  readonly scheduleFit: ReturnType<typeof debounce>;

  constructor(host: HTMLElement, private o: LiveOptions) {
    this.settings = o.settings;
    this.dark = o.dark;
    this.scheme = o.scheme ?? o.settings.scheme;
    this.cwd = o.cwd ?? "";
    this.el = document.createElement("div");
    // Laid out but invisible while xterm measures its cells; `hide()` later takes it out of rendering altogether.
    this.el.className = "pane-term boot";
    host.appendChild(this.el);
    this.term = new Terminal({
      ...xtermOptions(o.settings, o.os),
      theme: schemeTheme(this.scheme, o.dark),
      allowProposedApi: true,
      rightClickSelectsWord: false,
      allowTransparency: false,
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = "11";
    this.term.loadAddon(new WebLinksAddon((e, uri) => { if (o.os === "mac" ? e.metaKey : e.ctrlKey) o.hooks.onLink(uri); }));
    this.term.open(this.el);
    this.shellIntegration();
    this.renderer = attachRenderer(this.term, o.settings.renderer, realDeps, { suspended: true }); // the GL context is taken in show()
    this.renderer.onChange((k, why) => { this.el.dataset.renderer = k; o.hooks.onRenderer?.(k, why); });
    this.term.attachCustomKeyEventHandler((e) => this.key(e));
    const sel = this.term.onSelectionChange(() => o.hooks.onSelection(this.term.getSelection()));
    const res = this.search.onDidChangeResults((r) => o.hooks.onFindResults?.(r.resultIndex, r.resultCount));
    this.offs.push(() => sel.dispose(), () => res.dispose());
    this.scheduleFit = debounce(() => this.safeFit(), 60, 250);
    this.el.addEventListener("contextmenu", this.ctx);
    this.el.addEventListener("paste", this.onPaste, true);
    this.el.addEventListener("mouseup", this.onMouseUp);
    this.el.addEventListener("mousedown", this.onDown);
    this.el.classList.remove("boot");
    this.el.classList.add("hidden");
  }

  private onDown = () => { if (this.id) this.o.hooks.onFocus?.(this.id); };

  /** OSC 133 marks, OSC 7 folders, titles, bells and `path:line` links. */
  private shellIntegration(): void {
    const t = this.term, h = this.o.hooks;
    const osc133 = t.parser.registerOscHandler(133, (data) => {
      const m = parseOsc133(data);
      if (!m) return false;
      const buf = t.buffer.active;
      const line = buf.baseY + buf.cursorY;
      if (m.kind === "promptStart" && this.settings.commandMarks) {
        const mk = t.registerMarker(0);
        if (mk) { this.prompts.push(mk); mk.onDispose(() => { this.prompts = this.prompts.filter((x) => x !== mk); }); }
        if (this.prompts.length > 1000) this.prompts.shift()?.dispose();
      }
      const done = this.marks.feed(m, line);
      if (done) {
        h.onCommandDone?.(done.exitCode, this.id);
        if (this.settings.commandMarks && done.exitCode !== null && done.exitCode !== 0) this.flagFailure();
      }
      return true;
    });
    const osc7 = t.parser.registerOscHandler(7, (data) => {
      const cwd = parseOsc7(data);
      if (cwd) { this.cwd = cwd; h.onCwd?.(cwd, this.id); }
      return false; // the host tracks it too
    });
    const title = t.onTitleChange((x) => h.onTitle?.(x, this.id));
    const bell = t.onBell(() => { h.onBell?.(this.id); this.el.classList.add("bell"); setTimeout(() => this.el.classList.remove("bell"), 400); });
    const links = t.registerLinkProvider({
      provideLinks: (y, cb) => {
        if (!this.settings.fileLinks) { cb(undefined); return; }
        const line = t.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
        const found = findFileLinks(line);
        if (!found.length) { cb(undefined); return; }
        cb(found.map((f) => ({
          range: { start: { x: f.start + 1, y }, end: { x: f.end, y } },
          text: line.slice(f.start, f.end),
          decorations: { pointerCursor: true, underline: true },
          activate: (e: MouseEvent) => { if (this.o.os === "mac" ? e.metaKey : e.ctrlKey) h.onFileLink?.(f, this.cwd, this.id); },
        })));
      },
    });
    this.offs.push(() => osc133.dispose(), () => osc7.dispose(), () => title.dispose(), () => bell.dispose(), () => links.dispose());
  }

  /** A red mark in the overview ruler and the left margin at the prompt of the command that just failed. */
  private flagFailure(): void {
    const mk = this.prompts[this.prompts.length - 1];
    if (!mk || mk.isDisposed) return;
    const d = this.term.registerDecoration({ marker: mk, width: 1, overviewRulerOptions: { color: "#ff5f57", position: "left" } });
    d?.onRender((el) => el.classList.add("cmd-fail"));
  }

  /** Scroll to the previous (-1) or next (1) prompt. False when there is none that way. */
  jumpPrompt(dir: 1 | -1): boolean {
    const buf = this.term.buffer.active;
    const target = jumpTarget(this.prompts.filter((m) => !m.isDisposed).map((m) => m.line), buf.viewportY, dir);
    if (target === null) { if (dir === 1) this.term.scrollToBottom(); return false; }
    this.term.scrollToLine(target);
    return true;
  }

  /** Has the shell sent OSC 133 marks (so prompt jumps work)? */
  get integrated(): boolean { return this.prompts.length > 0; }

  /** Position the pane inside the screen (fractions of it) and show whether it has the keyboard. */
  place(r: Rect | null, focused: boolean, gap = 0): void {
    const st = this.el.style;
    if (!r) { st.left = st.top = st.width = st.height = ""; this.el.classList.remove("split", "focused"); return; }
    const whole = r.x === 0 && r.y === 0 && r.w === 1 && r.h === 1;
    this.el.classList.toggle("split", !whole);
    this.el.classList.toggle("focused", focused && !whole);
    st.left = `calc(${r.x * 100}% + ${r.x > 0 ? gap : 0}px)`;
    st.top = `calc(${r.y * 100}% + ${r.y > 0 ? gap : 0}px)`;
    st.width = `calc(${r.w * 100}% - ${r.x > 0 ? gap : 0}px)`;
    st.height = `calc(${r.h * 100}% - ${r.y > 0 ? gap : 0}px)`;
    st.right = st.bottom = "auto";
  }

  /** Change this session's colour scheme (a profile's choice, or the setting). */
  setScheme(id: SchemeId): void { this.scheme = id; this.setTheme(this.dark); }

  /** Write raw input as if typed (broadcast from another pane, snippets). */
  type(data: string): void { if (!this.ended && data) this.conn?.send(data); }

  /** All of the scrollback as plain text (for export). */
  fullText(): string { return bufferTail(this.term.buffer.active, this.term.buffer.active.length); }

  private ctx = (e: MouseEvent) => { e.preventDefault(); this.o.hooks.onContextMenu(e.clientX, e.clientY); };

  private onMouseUp = () => {
    if (this.settings.copyOnSelect && this.term.hasSelection()) void this.copy(true);
  };

  /** Every paste (Cmd+V, the context menu, middle click) goes through here. */
  private onPaste = (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    e.preventDefault(); e.stopPropagation();
    void this.pasteText(text);
  };

  async pasteText(raw: string): Promise<boolean> {
    const text = sanitizePaste(raw);
    if (!text) return false;
    const bracketed = this.term.modes.bracketedPasteMode;
    if (needsPasteConfirm(text, { guard: this.settings.pasteGuard, bracketed }) && !(await this.o.hooks.onConfirmPaste(text))) return false;
    this.term.paste(text);
    return true;
  }

  private key(e: KeyboardEvent): boolean {
    const sc = shortcutFor(e, this.o.os, this.term.hasSelection());
    if (!sc) return true;
    e.preventDefault();
    const h = this.o.hooks;
    switch (sc) {
      case "copy": void this.copy(); break;
      case "paste": void navigator.clipboard?.readText().then((t) => this.pasteText(t)).catch(() => {}); break;
      case "find": h.onFind(); break;
      case "findNext": h.onFindStep(1); break;
      case "findPrev": h.onFindStep(-1); break;
      case "clear": this.clear(); break;
      case "zoomIn": h.onZoom(1); break;
      case "zoomOut": h.onZoom(-1); break;
      case "zoomReset": h.onZoom(0); break;
      case "askAgent": h.onAskAgent(); break;
      case "history": h.onHistory?.(); break;
      default: h.onShortcut?.(sc); break;
    }
    return false;
  }

  /**
   * Follow what is typed so submitted lines can be offered again (the history picker). Nothing is reported from a full-screen
   * program (vim, less: keys there are not commands) or when the cursor sits on an echo-off prompt such as "Password:".
   */
  private track(data: string): void {
    const lines = this.tracker.feed(data);
    if (!lines.length || !this.o.hooks.onCommand) return;
    const buf = this.term.buffer.active;
    if (buf.type === "alternate") return;
    const prompt = buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? "";
    if (isSecretPrompt(prompt)) return;
    for (const l of lines) this.o.hooks.onCommand(l, this.id);
  }

  /**
   * Insert a single-line history entry at the terminal cursor without submitting it.
   */
  insert(text: string): void {
    if (this.ended || !text) return;
    this.term.paste(text);
    this.term.focus();
  }

  async copy(quiet = false): Promise<void> {
    const t = this.term.getSelection();
    if (!t) return;
    const ok = await copyToClipboard(t);
    if (!quiet || !ok) this.o.hooks.onCopied(ok);
  }

  /** Clear the screen and the scrollback, keeping the current prompt line. */
  clear(): void { this.term.clear(); this.search.clearDecorations(); }

  /** Connect the output/input streams. The host replays scrollback to a new connection, so this works for reattach too. */
  bind(id: string, conn: PtyLink): void {
    this.id = id; this.conn = conn;
    const d = this.term.onData((s) => { conn.send(s); this.track(s); this.o.hooks.onInput?.(s, this.id); });
    const b = this.term.onBinary((s) => conn.send(Uint8Array.from(s, (c) => c.charCodeAt(0))));
    const r = this.term.onResize(({ cols, rows }) => conn.resize(cols, rows));
    this.offs.push(() => d.dispose(), () => b.dispose(), () => r.dispose());
    // xterm queues writes and parses them in time slices; the callback fires once a chunk is parsed, which is when the
    // host may send more (conn.processed → ack). Nothing else runs per chunk.
    this.offs.push(conn.onData((bytes) => this.term.write(bytes, () => conn.processed(bytes.length))));
    this.offs.push(conn.onExit((code) => {
      this.ended = true; this.exitCode = code;
      this.term.write(`\r\n\x1b[2m[process exited${code !== null ? ` with code ${code}` : ""}]\x1b[0m\r\n`);
      this.o.hooks.onExit(code, this.id);
    }));
    conn.ready.then(() => { this.safeFit(); conn.resize(this.term.cols, this.term.rows); }).catch(() => {});
  }

  safeFit(): void {
    if (!this.visible || !this.el.clientWidth || !this.el.clientHeight) return;
    try { this.fit.fit(); } catch { /* not laid out yet */ }
  }

  show(focus = true): void {
    const was = this.visible;
    this.visible = true;
    this.el.classList.remove("hidden");
    if (!was) { this.renderer.resume(); this.el.dataset.renderer = this.renderer.kind; }
    requestAnimationFrame(() => { if (!this.visible) return; this.safeFit(); this.term.refresh(0, this.term.rows - 1); if (focus) this.term.focus(); });
  }
  get shown(): boolean { return this.visible; }
  hide(): void {
    if (!this.visible && this.el.classList.contains("hidden")) return;
    this.visible = false;
    this.scheduleFit.cancel();
    this.el.classList.add("hidden");
    this.renderer.suspend();
  }
  focus(): void { this.term.focus(); }
  setTheme(dark: boolean): void { this.dark = dark; this.term.options.theme = schemeTheme(this.scheme, dark); this.renderer.refresh(); }

  /** Apply changed settings to the live terminal. */
  apply(s: TermSettings, os: OsKind = this.o.os): void {
    const next = xtermOptions(s, os);
    const o = this.term.options as unknown as Record<string, unknown>;
    let metrics = false;
    for (const [k, v] of Object.entries(next)) {
      if (o[k] === v) continue;
      o[k] = v;
      if (k === "fontFamily" || k === "fontSize" || k === "lineHeight" || k === "letterSpacing") metrics = true;
    }
    this.settings = s;
    if (!this.o.scheme && s.scheme !== this.scheme) this.setScheme(s.scheme);
    this.renderer.prefer(s.renderer);
    if (metrics) { this.renderer.refresh(); this.scheduleFit(); }
  }

  /** The screen's device pixel ratio changed (moved to another display, or the display's scale changed). */
  dprChanged(): void {
    this.renderer.refresh();
    this.scheduleFit.flush();
    this.scheduleFit();
  }

  // ---- find
  find(term: string, opts: { caseSensitive: boolean; regex: boolean }, dir: 1 | -1 = 1, incremental = false): boolean {
    if (!term) { this.search.clearDecorations(); return false; }
    const so: ISearchOptions = { caseSensitive: opts.caseSensitive, regex: opts.regex, incremental, decorations: findColors(schemeIsDark(this.scheme, this.dark)) };
    try { return dir === 1 ? this.search.findNext(term, so) : this.search.findPrevious(term, so); } catch { return false; }
  }
  clearFind(): void { this.search.clearDecorations(); this.term.clearSelection(); }

  /** Visible text plus recent scrollback, as plain text. */
  text(lines = 200): string { return bufferTail(this.term.buffer.active, lines); }

  dispose(): void {
    this.visible = false;
    this.el.removeEventListener("contextmenu", this.ctx);
    this.el.removeEventListener("paste", this.onPaste, true);
    this.el.removeEventListener("mouseup", this.onMouseUp);
    this.el.removeEventListener("mousedown", this.onDown);
    this.scheduleFit.cancel();
    this.offs.forEach((f) => { try { f(); } catch { /* ignore */ } });
    this.offs = [];
    this.conn?.close();
    this.renderer.dispose();
    this.term.dispose();
    this.el.remove();
  }
}
