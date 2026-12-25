// A live view of a terminal on the computer, on the paired phone. Asking raises a request on the computer; nothing shows
// until the person allows it there. View-only unless the person asked for (and was given) typing.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatShortcut } from "@mini/kit";
import { focusFree } from "./bits";
import type { RemoteCtl } from "./state";
import { TERM_KEYS } from "../termkeys";
import { createTerminalView, viewMessage, type TerminalView, type ViewState } from "../terminalview";

/** The part of xterm this view uses, so a test can stand in for the real one. */
export interface TermLike {
  cols: number;
  rows: number;
  open(el: HTMLElement): void;
  write(bytes: Uint8Array): void;
  reset(): void;
  onData(cb: (data: string) => void): { dispose(): void };
  onResize(cb: (size: { cols: number; rows: number }) => void): { dispose(): void };
  dispose(): void;
}
export type TermLoader = () => Promise<TermLike>;

const TERM_TEXT_PX = 13;

/** The screen's colours come from the kit tokens in force (light or dark, any theme), read when the view opens. */
export function termTheme(style: Pick<CSSStyleDeclaration, "getPropertyValue">): Record<string, string> {
  const token = (name: string) => style.getPropertyValue(name).trim();
  const pairs: Array<[string, string]> = [["background", "--field"], ["foreground", "--ink"], ["cursor", "--accent"], ["selectionBackground", "--accent-fill"]];
  const theme: Record<string, string> = {};
  for (const [key, name] of pairs) if (token(name)) theme[key] = token(name);
  return theme;
}

/** The options for the real terminal: no blinking cursor when the person asked for less motion, the kit's colours, and its text
 *  where a screen reader can read it (the drawn screen is a picture to one). */
export function termOptions(env: { matchMedia?: (q: string) => { matches: boolean }; style?: Pick<CSSStyleDeclaration, "getPropertyValue"> }) {
  const reduce = env.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  return { convertEol: false, cursorBlink: !reduce, fontSize: TERM_TEXT_PX, scrollback: 2000, allowProposedApi: false, screenReaderMode: true, theme: env.style ? termTheme(env.style) : {} };
}

const loadXterm: TermLoader = async () => {
  const [{ Terminal }] = await Promise.all([import("@xterm/xterm"), import("@xterm/xterm/css/xterm.css")]);
  const style = typeof document === "undefined" ? undefined : getComputedStyle(document.documentElement);
  return new Terminal(termOptions({ matchMedia: globalThis.matchMedia?.bind(globalThis), style })) as unknown as TermLike;
};

export function PhoneTerminal({ ctl, loadTerm = loadXterm }: { ctl: RemoteCtl; loadTerm?: TermLoader }) {
  const link = ctl.source.terminal;
  const sessions = ctl.snapshot.sessions.filter((s) => s.kind === "terminal");
  const [chosen, setChosen] = useState("");
  const [state, setState] = useState<ViewState>({ phase: "idle" });
  const [typing, setTyping] = useState(false);
  const host = useRef<HTMLElement>(null);
  const view = useRef<TerminalView | null>(null);
  const term = useRef<TermLike | null>(null);
  const pending = useRef<Array<[Uint8Array, boolean]>>([]);
  const subs = useRef<Array<{ dispose(): void }>>([]);

  const stopTerm = () => { for (const s of subs.current.splice(0)) s.dispose(); term.current?.dispose(); term.current = null; };
  useEffect(() => () => { view.current?.close(); stopTerm(); }, []);
  // The screen is built once the view is live and its box is on the page.
  const live = state.phase === "live";
  useEffect(() => {
    const v = view.current;
    if (live && v && host.current && !term.current) void mount(v, state.phase === "live" && state.write);
  }, [live]);
  const busy = state.phase === "asking" || state.phase === "waiting" || live;
  // "See it" and "Close" take each other's place: the keyboard goes on to what came.
  const row = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(busy);
  useLayoutEffect(() => {
    if (wasBusy.current === busy) return;
    wasBusy.current = busy;
    if (focusFree()) row.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [busy]);
  if (!link || sessions.length === 0) return null;
  const target = sessions.some((s) => s.id === chosen) ? chosen : sessions[0].id;
  const types = state.phase === "live" && state.write;
  /** The screen takes Tab for the shell. While it is only looked at Tab goes on, and typing is left with the keys that leave Terminal itself. */
  const leave = (e: KeyboardEvent) => {
    if (e.key === "Tab" && !types) { e.stopPropagation(); return; }
    if (e.key.toLowerCase() !== "x" || !e.shiftKey || e.altKey || e.ctrlKey === e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    row.current?.querySelector<HTMLElement>("button")?.focus();
  };

  const start = async (write: boolean) => {
    ctl.haptic();
    view.current?.close();
    stopTerm();
    pending.current = [];
    setTyping(write);
    const v = createTerminalView(link, {
      state: (s) => {
        setState(s);
      },
      output: (bytes, reset) => {
        const t = term.current;
        if (!t) { pending.current.push([bytes, reset]); return; }
        if (reset) t.reset();
        t.write(bytes);
      },
    });
    view.current = v;
    await v.run(target, write);
  };

  const mount = async (v: TerminalView, write: boolean) => {
    const t = await loadTerm();
    if (view.current !== v || !host.current) { t.dispose(); return; }
    t.open(host.current);
    term.current = t;
    for (const [bytes, reset] of pending.current.splice(0)) { if (reset) t.reset(); t.write(bytes); }
    if (write) {
      host.current.querySelector("textarea")?.setAttribute("aria-describedby", "phone-term-leave");
      subs.current.push(t.onData((d) => { void v.send(d); }));
      subs.current.push(t.onResize((z) => { void v.resize(z.cols, z.rows); }));
      void v.resize(t.cols, t.rows);
    }
  };

  const message = viewMessage(state);
  return (
    <section class="phone-terminal" aria-label="Terminal on your computer">
      <h2 class="m-h">Terminal</h2>
      <div class="m-row" ref={row}>
        {sessions.length > 1 ? (
          <select aria-label="Terminal to see" value={target} disabled={busy} onChange={(e) => setChosen((e.currentTarget as HTMLSelectElement).value)}>
            {sessions.map((s, i) => <option key={s.id} value={s.id}>{s.title || `Terminal ${i + 1}`}</option>)}
          </select>
        ) : (
          <span class="muted">{sessions[0]?.title || "Terminal 1"}</span>
        )}
        {busy ? (
          <button type="button" class="btn" title={types ? `${formatShortcut("Mod+Shift+X")} comes here from the terminal` : undefined} onClick={() => { view.current?.close(); }}>Close</button>
        ) : (
          <>
            <button type="button" class="btn" onClick={() => void start(false)}>{state.phase === "idle" ? "See it" : "Ask again"}</button>
            <button type="button" class="btn" onClick={() => void start(true)}>See and type</button>
          </>
        )}
      </div>
      {message && <p role="status" class="m-note" data-phase={state.phase}>{message}</p>}
      {state.phase === "live" && !typing && <p class="m-note">View only. Ask with “See and type” to type from here.</p>}
      <section ref={host} class="phone-terminal-screen" aria-label="Terminal output" hidden={!live} onKeyDownCapture={leave} />
      {types && <p id="phone-term-leave" class="sr-only">To leave the terminal with the keyboard, press {formatShortcut("Mod+Shift+X")}.</p>}
      {types && (
        <fieldset class="phone-term-keys" aria-label="Terminal keys">
          {TERM_KEYS.map((k) => <button key={k.id} type="button" class="btn phone-term-key" title={k.title} aria-label={k.title} onClick={() => void view.current?.send(k.data)}>{k.label}</button>)}
        </fieldset>
      )}
    </section>
  );
}
