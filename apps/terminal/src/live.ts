// One xterm.js instance bound to one host PTY session. Output arrives as binary frames over the PTY websocket; keystrokes go back the same way.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import type { PtyConnection } from "@mini/sdk";
import { lastLines } from "./sessions";
import { termTheme } from "./theme";

export interface LiveHooks {
  onSelection(text: string): void;
  onContextMenu(x: number, y: number): void;
  onAskAgent(): void;
  onCopied(ok: boolean): void;
  onExit(code: number | null): void;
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

export class LiveSession {
  readonly term: Terminal;
  readonly fit = new FitAddon();
  readonly el: HTMLDivElement;
  id = "";
  conn: PtyConnection | null = null;
  ended = false;
  exitCode: number | null = null;
  private offs: (() => void)[] = [];

  constructor(host: HTMLElement, dark: boolean, private hooks: LiveHooks) {
    this.el = document.createElement("div");
    this.el.className = "pane-term hidden";
    host.appendChild(this.el);
    this.term = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12.5, lineHeight: 1.25,
      cursorBlink: true, scrollback: 5000, allowProposedApi: true, macOptionIsMeta: true, theme: termTheme(dark),
      rightClickSelectsWord: false,
    });
    this.term.loadAddon(this.fit);
    this.term.open(this.el);
    this.term.attachCustomKeyEventHandler((e) => this.key(e));
    const sel = this.term.onSelectionChange(() => this.hooks.onSelection(this.term.getSelection()));
    this.offs.push(() => sel.dispose());
    this.el.addEventListener("contextmenu", this.ctx);
  }

  private ctx = (e: MouseEvent) => { e.preventDefault(); this.hooks.onContextMenu(e.clientX, e.clientY); };

  private key(e: KeyboardEvent): boolean {
    if (e.type !== "keydown") return true;
    const mod = e.metaKey || (e.ctrlKey && e.shiftKey);
    if (mod && e.key.toLowerCase() === "c" && this.term.hasSelection()) { void this.copy(); return false; }
    if (e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") { this.hooks.onAskAgent(); return false; }
    return true;
  }

  async copy(): Promise<void> {
    const t = this.term.getSelection();
    if (!t) return;
    this.hooks.onCopied(await copyToClipboard(t));
  }

  /** Connect the output/input streams. The host replays scrollback to a new connection, so this works for reattach too. */
  bind(id: string, conn: PtyConnection): void {
    this.id = id; this.conn = conn;
    const d = this.term.onData((s) => conn.send(s));
    const r = this.term.onResize(({ cols, rows }) => conn.resize(cols, rows));
    this.offs.push(() => d.dispose(), () => r.dispose());
    this.offs.push(conn.onData((b) => this.term.write(b)));
    this.offs.push(conn.onExit((code) => {
      this.ended = true; this.exitCode = code;
      this.term.write(`\r\n\x1b[2m[process exited${code !== null ? ` with code ${code}` : ""}]\x1b[0m\r\n`);
      this.hooks.onExit(code);
    }));
    conn.ready.then(() => { this.safeFit(); conn.resize(this.term.cols, this.term.rows); }).catch(() => {});
  }

  safeFit(): void {
    if (this.el.classList.contains("hidden") || !this.el.clientWidth || !this.el.clientHeight) return;
    try { this.fit.fit(); } catch { /* not laid out yet */ }
  }

  show(): void { this.el.classList.remove("hidden"); requestAnimationFrame(() => { this.safeFit(); this.term.focus(); }); }
  hide(): void { this.el.classList.add("hidden"); }
  focus(): void { this.term.focus(); }
  setTheme(dark: boolean): void { this.term.options.theme = termTheme(dark); }

  /** Visible text plus recent scrollback, as plain text. */
  text(lines = 200): string {
    const b = this.term.buffer.active;
    const out: string[] = [];
    for (let i = 0; i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? "");
    return lastLines(out.join("\n"), lines);
  }

  dispose(): void {
    this.el.removeEventListener("contextmenu", this.ctx);
    this.offs.forEach((f) => { try { f(); } catch { /* ignore */ } });
    this.offs = [];
    this.conn?.close();
    this.term.dispose();
    this.el.remove();
  }
}
