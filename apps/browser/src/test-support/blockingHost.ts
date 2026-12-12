// A fake `host.webview` that really blocks while a JavaScript dialog is open, for the tests of page prompts and the agent.
//
//   "webkit"   (system engine, WebKitGTK): page JS is paused by the dialog. Script-world ops (snapshot, eval, overlay, fill/select
//              script input, capture) never complete until the dialog is answered; the host stops them at its script limit
//              (20 s in reality, `scriptTimeoutMs` here) with error `timeout`. Native input (click, press, type, hover, scroll)
//              returns at once and the `dialog` event follows.
//   "chromium" (engine packs over CDP): snapshot, frames, capture, overlay and script input answer `conflict` /
//              `detail.reason: "dialog_open"` at once; native input returns at once; `eval` (Runtime.evaluate) has no guard and
//              hangs like WebKit's until the 20 s CDP limit (`scriptTimeoutMs` here).
//
// Permission, auth and file-chooser prompts never block ops on either engine.
import { vi } from "vitest";

export type EngineKind = "webkit" | "chromium";
export interface Trigger { dialog?: { kind: "alert" | "confirm" | "prompt" | "beforeunload"; message: string; defaultText?: string }; after?: number; blocksOp?: boolean; /** Chromium script path: the engine stops waiting once the dialog opens and answers `settled: false` (the op is still in flight). */ unsettled?: boolean }

const SCRIPT_ACTIONS = new Set(["fill", "select", "check", "uncheck", "focus"]);

export function createHost(engine: EngineKind, opts: { scriptTimeoutMs?: number } = {}) {
  const timeoutMs = opts.scriptTimeoutMs ?? 300;
  type HostEventListener = (e: Record<string, unknown>) => void;
  let events: HostEventListener | null = null;
  // Every subscriber hears each event, as with the real wv.onEvent (pages, and a wait's DOM-change listener).
  const listeners = new Set<HostEventListener>();
  let seq = 0;
  let made = 0;
  const st = {
    engine,
    dialog: null as null | { requestId: string; kind: string },
    waiters: [] as (() => void)[],
    /** What the page saw: the results of dialogs, in order. */
    pageSaw: [] as string[],
    answers: [] as any[],
    /** Ops that were left hanging at the moment they were called (for assertions). */
    hung: [] as string[],
    triggers: new Map<string, Trigger>(),
    page: null as any,
  };
  const err = (code: string, message = "", detail?: unknown) => Object.assign(new Error(message), { code, detail });
  const release = () => { const w = st.waiters.splice(0); w.forEach((f) => f()); };

  /** Called by script-world ops. */
  const script = async (op: string) => {
    if (!st.dialog) return;
    if (st.engine === "chromium" && op !== "eval") throw err("conflict", "A dialog is open on this page. Answer it (answerDialog) first.", { reason: "dialog_open" });
    st.hung.push(op);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(err("timeout", "The page took too long to answer.")), timeoutMs);
      st.waiters.push(() => { clearTimeout(t); resolve(); });
    });
  };

  const emit = (e: Record<string, unknown>) => events?.({ type: "webview.event", id: "wv1", ...e });
  const openDialog = (d: NonNullable<Trigger["dialog"]>) => {
    const requestId = `d${++seq}`;
    st.dialog = { requestId, kind: d.kind };
    emit({ event: "dialog", requestId, kind: d.kind, message: d.message, ...(d.defaultText !== undefined ? { defaultText: d.defaultText } : {}) });
    return requestId;
  };

  const fire = async (ref: string | undefined, script_: boolean): Promise<{ settled?: false }> => {
    const t = ref ? st.triggers.get(ref) : undefined;
    if (!t?.dialog) return {};
    setTimeout(() => openDialog(t.dialog!), t.after ?? 10);
    if (script_ && t.unsettled) { await new Promise((r) => setTimeout(r, (t.after ?? 10) + 5)); return { settled: false }; }
    // A script-path action runs the page's handler inside the op: the op cannot finish while the dialog is open.
    if (script_ && t.blocksOp !== false) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(err("timeout", "The page took too long to answer.")), timeoutMs);
        st.waiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
    return {};
  };

  const wv = {
    create: vi.fn(async (_a: any) => { const id = `wv${++made}`; setTimeout(() => emit({ id, event: "loaded" }), 5); return { id }; }),
    navigate: vi.fn(async (id: string) => { setTimeout(() => events?.({ type: "webview.event", id, event: "loaded" }), 5); return {}; }),
    setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})),
    eval: vi.fn(async (_id: string, _s: string): Promise<any> => { await script("eval"); return {}; }),
    capture: vi.fn(async () => { throw new Error("unsupported"); }),
    snapshot: vi.fn(async (_id: string, _a?: any) => { await script("snapshot"); return JSON.parse(JSON.stringify(st.page)); }),
    perform: vi.fn(async (_id: string, a: any): Promise<any> => {
      const isScript = SCRIPT_ACTIONS.has(a.action);
      if (isScript) await script("perform");
      const extra = await fire(a.ref, isScript);
      return { trusted: !isScript, ...extra };
    }),
    overlay: vi.fn(async (_id: string, _a: any) => { await script("overlay"); return {}; }),
    consoleLog: vi.fn(async (_id: string, _a?: any): Promise<any> => ({ entries: [], next: 0 })),
    network: vi.fn(async (_id: string, _a?: any): Promise<any> => ({ entries: [], next: 0, complete: true })),
    setStorePolicy: vi.fn(async () => ({})), inspect: vi.fn(async () => ({})),
    answerDialog: vi.fn(async (_id: string, requestId: string, accept: boolean, text?: string) => {
      if (st.dialog?.requestId !== requestId) throw err("not_found", "That request is not waiting for an answer.");
      st.answers.push({ kind: "dialog", requestId, accept, text });
      st.pageSaw.push(`${st.dialog.kind}:${st.dialog.kind === "prompt" ? (accept ? text ?? "" : "null") : accept}`);
      st.dialog = null;
      release();
      return {};
    }),
    answerPermission: vi.fn(async (_id: string, requestId: string, allow: boolean) => { st.answers.push({ kind: "permission", requestId, allow }); return {}; }),
    answerFileChooser: vi.fn(async (_id: string, requestId: string, a: any) => { st.answers.push({ kind: "file", requestId, ...a }); return {}; }),
    answerAuth: vi.fn(async (_id: string, requestId: string, a: any) => { st.answers.push({ kind: "auth", requestId, ...a }); return {}; }),
    onEvent: vi.fn((fn: HostEventListener) => { listeners.add(fn); events = (e) => { for (const l of [...listeners]) l(e); }; return () => { listeners.delete(fn); }; }),
    watch: vi.fn(async (_id: string, _ms: number): Promise<{ ok: boolean; armed: boolean }> => ({ ok: true, armed: true })),
  };

  return { wv, st, emit, openDialog, setPage: (p: any) => { st.page = p; }, hasHandler: () => !!events };
}
