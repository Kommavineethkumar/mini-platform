// The whole app over two in-memory rooms, for the tests of the Labs that sit in Week, Day and the event dialog. A test file
// mocks the SDK and the kit with these (`vi.mock` has to be in the file itself) and then drives what a person sees.
import { overInvoke } from "./waits";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { vi } from "vitest";
import type { ScheduleEvent } from "../src/model";

type Row = { id: string; value: unknown; seq: number; by?: string; at?: number; pending?: true };
type Listener = () => void;

export class FakeRoom {
  rows: Row[] = [];
  readOnly = false;
  status = "live";
  capabilities = { canRead: true };
  seq = 100;
  listeners = new Set<Listener>();
  constructor(readonly scope: Record<string, unknown>) {}
  tell() { for (const l of [...this.listeners]) l(); }
  entries = () => this.rows;
  get = (id: string) => this.rows.find((r) => r.id === id);
  update = vi.fn(async (id: string, value: unknown): Promise<Row> => {
    const row = { id, value, seq: ++this.seq };
    this.rows = [...this.rows.filter((r) => r.id !== id), row];
    this.tell();
    return row;
  });
  remove = vi.fn(async (id: string) => { this.rows = this.rows.filter((r) => r.id !== id); this.tell(); });
  /** As the room does it on this device: in order, each against the version it was read at, and told of as it lands. */
  batch = vi.fn(async (ops: { op: "set" | "del"; id: string; value?: unknown; ifSeq?: number }[], o?: { onApplied?: (i: number, seq: number) => void }): Promise<void> => {
    let refused = false;
    for (const [i, op] of ops.entries()) {
      if (op.ifSeq !== undefined && op.ifSeq !== (this.get(op.id)?.seq ?? 0)) { refused = true; continue; }
      const seq = ++this.seq;
      const rest = this.rows.filter((r) => r.id !== op.id);
      this.rows = op.op === "del" ? rest : [...rest, { id: op.id, value: op.value, seq }];
      o?.onApplied?.(i, seq);
    }
    this.tell();
    if (refused) throw new Error("Someone else changed it.");
  });
  /** Who listens to what this room says of itself; `say` says it. */
  heard = new Map<string, Set<(e: unknown) => void>>();
  subscribe = (type: string, f: (e: never) => void) => { const all = this.heard.get(type) ?? new Set(); this.heard.set(type, all.add(f as (e: unknown) => void)); return () => { all.delete(f as (e: unknown) => void); }; };
  say = (type: string, e: unknown) => { for (const f of [...this.heard.get(type) ?? []]) f(e); };
  close = () => {};
}

/** The SDK's own error, which the app knows a conflict by; `sdkMock` is handed the real SDK. */
let Conflict: typeof import("@mini/sdk").CollabConflictError | undefined;
const clash = (id: string): Error => (Conflict ? new Conflict({ id } as ConstructorParameters<typeof Conflict>[0]) : new Error("Someone else changed it."));

/** A room beside the schedule (the answers, the busy times): entries carry who wrote them, as the Portal records it, and a batch writes. */
export class RepliesFake extends FakeRoom {
  write = (ops: { op: "set" | "del"; id: string; value?: unknown }[], by = "u1") => {
    for (const o of ops) this.rows = [...this.rows.filter((r) => r.id !== o.id), ...(o.op === "set" ? [{ id: o.id, value: o.value, seq: ++this.seq, by, at: Date.now() }] : [])];
    this.tell();
  };
  /** What somebody else wrote that reaches the Portal just before this window's next batch does. */
  first: (() => void) | undefined;
  batch = vi.fn(async (ops: ({ ifSeq?: number } & Parameters<RepliesFake["write"]>[0][number])[] = []) => {
    this.first?.(); this.first = undefined;
    const fits = ops.filter((o) => o.ifSeq === undefined || o.ifSeq === (this.get(o.id)?.seq ?? 0));
    this.write(fits);
    if (fits.length < ops.length) throw clash(ops.find((o) => !fits.includes(o))?.id ?? "");
  });
  /** As the Portal does: a version that was not the one seen is refused, and the writer is who this window belongs to. */
  update = vi.fn(async (id: string, value: unknown, o?: { ifSeq?: number }): Promise<Row> => {
    const had = this.get(id);
    if (o?.ifSeq !== undefined && o.ifSeq !== (had?.seq ?? 0)) throw new Error("conflict");
    this.write([{ op: "set", id, value }]);
    return this.get(id) as Row;
  });
  close = vi.fn();
}

export const me = { id: "u1", name: "Rico" };
export const asha = { id: "u2", name: "Asha" };
export const ben = { id: "u3", name: "Ben" };

export const lab = {
  settings: {} as Record<string, unknown>,
  /** Set to refuse a change of the app's own settings. */
  settingsFail: false,
  onSettings: undefined as ((s: Record<string, unknown>) => void) | undefined,
  onVisibility: undefined as ((v: boolean) => void) | undefined,
  /** The page is in another workspace or project now. */
  onScope: undefined as ((s: { key: string; kind: string }) => void) | undefined,
  /** What the view is opened with. */
  onParams: undefined as ((p: unknown) => void) | undefined,
  asks: "",
  /** What other apps answer, and which apps are here. */
  call: vi.fn(async (_action: string, _input: unknown): Promise<unknown> => ({})),
  apps: [] as { id: string; name?: string; enabled?: boolean }[],
  /** What the installed apps can do. */
  actions: [] as { id: string }[],
  openView: vi.fn(),
  /** Whether the person may write in the team's place. */
  mayWrite: true,
  /** What an intent answers. */
  sendIntent: vi.fn(async (_req: unknown): Promise<unknown> => ({ ok: true, handler: null })),
  /** The shell's toast. Left out, the host has none, and what it would say is spoken in the page. */
  toast: undefined as ((text: string, action?: string) => void) | undefined,
  onCommand: undefined as ((c: { name: string; args?: unknown }) => void) | undefined,
  /** Whoever listens for what the view is opened with. */
  onViewParams: new Set<(p: Record<string, unknown>, h: { initial: boolean; resume: boolean }) => unknown>(),
  /** The pane the view is in. */
  instance: "pane-1",
  kind: "workspace",
  shared: new FakeRoom({}),
  mine: new FakeRoom({}),
  replies: new RepliesFake({}),
  busy: new RepliesFake({}),
  which: new RepliesFake({}),
  away: new RepliesFake({}),
  open: new RepliesFake({}),
  kept: new RepliesFake({}),
  /** Which of the team's own apps have their dates here for everyone. */
  dates: new RepliesFake({}),
  /** Mini setting fields of a record that a made app shares, and who hears that one changed. */
  setRecord: vi.fn(async (_o: { app: string; key: string; fields: Record<string, unknown>; expect?: Record<string, unknown> }): Promise<unknown> => ({ ok: false, why: "These records are not shared here." })),
  onRecords: undefined as ((e: { app: string; table: string }) => void) | undefined,
  /** Set to refuse the room of the time kept free of meetings. */
  keptError: undefined as Error | undefined,
  /** Set to refuse the room of the open hours. */
  openError: undefined as Error | undefined,
  /** Set to refuse the room of the days people are away. */
  awayError: undefined as Error | undefined,
  talk: new RepliesFake({}),
  /** Set to refuse the room of what to talk about, or to keep it from opening. */
  talkError: undefined as Error | undefined,
  talkOpens: undefined as Promise<void> | undefined,
  /** Set to refuse the room of the times people ask about. */
  whichError: undefined as Error | undefined,
  /** Set to refuse the busy times' room. */
  busyError: undefined as Error | undefined,
  /** Set to refuse the answers' room. */
  repliesError: undefined as Error | undefined,
  /** The rooms the page opened, by name. */
  opened: [] as string[],
  /** What each of them was opened with. */
  openedWith: {} as Record<string, { notifySetConfirmation?: boolean } | undefined>,
  /** Set to refuse the Only me room, as when it cannot be opened. */
  privateError: undefined as Error | undefined,
  /** The item the view names for the team, each time it said another, and whoever opens a teammate's key. */
  sharedItems: [] as ({ key: string; title: string } | null)[],
  /** The keys Mini was told are not shared any more. */
  sharedGone: [] as string[],
  /** The event the view says it has open, for an Agent beside it, each time it said another. */
  besideItems: [] as unknown[],
  onShared: undefined as ((key: string) => void) | undefined,
  /** The item the view says can be linked to other apps' items, each time it said another. */
  linkable: [] as ({ key: string; title: string } | null)[],
  kv: new Map<string, unknown>(),
  kvFails: false,
  cap: vi.fn(async (_cap: string, op: string, input: { key: string; value?: unknown }): Promise<unknown> => {
    if (lab.kvFails) throw new Error("storage is off");
    if (op === "list") return { actions: lab.actions };
    if (op === "set") { lab.kv.set(input.key, input.value); return {}; }
    return { value: lab.kv.get(input.key) };
  }),
};

const seen = new Set<(v: boolean) => void>();
const withConflict = (real: object): object => { Conflict = (real as typeof import("@mini/sdk")).CollabConflictError; return real; };
export const sdkMock = (real: object) => ({
  ...withConflict(real),
  mini: {
    get context() { return { account: "fixture", workspace: "team:first", project: undefined }; },
    get visible() { return true; },
    onActive: () => () => {},
    get settings() { return lab.settings; },
    // As the host does it: null takes the value away, and every window of the app is told.
    updateSettings: async (patch: Record<string, unknown>) => {
      if (lab.settingsFail) throw new Error("not saved");
      lab.settings = Object.fromEntries(Object.entries({ ...lab.settings, ...patch }).filter(([, v]) => v !== null));
      lab.onSettings?.(lab.settings);
      return lab.settings;
    },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => {
      if (name === "visibility") {
        const listen = cb as unknown as (v: boolean) => void;
        seen.add(listen);
        lab.onVisibility = (v) => { for (const l of [...seen]) l(v); };
        return () => { seen.delete(listen); if (!seen.size) lab.onVisibility = undefined; };
      }
      if (name === "command") { lab.onCommand = cb as unknown as (c: { name: string; args?: unknown }) => void; return () => { lab.onCommand = undefined; }; }
      if (name === "records.changed") { lab.onRecords = cb as unknown as typeof lab.onRecords; return () => { lab.onRecords = undefined; }; }
      if (name !== "settings") return () => {};
      lab.onSettings = cb;
      return () => { lab.onSettings = undefined; };
    },
    view: { get instance() { return lab.instance; } },
    // Every reader hears the params, as in the host.
    onViewParams: (cb: (p: unknown, h?: unknown) => void) => {
      const was = lab.onParams;
      lab.onParams = (p) => { was?.(p); cb(p, { initial: false, resume: false }); };
      lab.onViewParams.add(cb);
      return () => { lab.onViewParams.delete(cb); };
    },
    intents: { send: (req: unknown) => lab.sendIntent(req) },
    collab: {
      teamScope: () => ({ capabilities: { canWrite: lab.mayWrite } }),
      room: async (name: string, options?: { notifySetConfirmation?: boolean }) => {
        lab.opened.push(name);
        lab.openedWith[name] = options;
        if (name === "schedule") return lab.shared;
        if (name === "schedule-replies") {
          if (lab.repliesError) throw lab.repliesError;
          return lab.replies;
        }
        if (name === "schedule-busy") {
          if (lab.busyError) throw lab.busyError;
          return lab.busy;
        }
        if (name === "schedule-away") {
          if (lab.awayError) throw lab.awayError;
          return lab.away;
        }
        if (name === "schedule-dates") return lab.dates;
        if (name === "schedule-kept") {
          if (lab.keptError) throw lab.keptError;
          return lab.kept;
        }
        if (name === "schedule-open") {
          if (lab.openError) throw lab.openError;
          return lab.open;
        }
        if (name === "schedule-talk") {
          await lab.talkOpens;
          if (lab.talkError) throw lab.talkError;
          return lab.talk;
        }
        if (name === "schedule-which-time") {
          if (lab.whichError) throw lab.whichError;
          return lab.which;
        }
        if (lab.privateError) throw lab.privateError;
        return lab.mine;
      },
      onScope: (cb: (s: { key: string; kind: string }) => void) => { lab.onScope = cb; return () => { lab.onScope = undefined; }; },
      scope: () => lab.shared.scope,
    },
    get ui() { return { setTitle: () => {}, openView: lab.openView, besideItem: (item: unknown) => { lab.besideItems.push(item); return () => {}; }, ...(lab.toast ? { toast: lab.toast, toastError: lab.toast } : {}) }; },
    shared: {
      show: (item: { key: string; title: string } | null) => { lab.sharedItems.push(item); },
      gone: (key: string) => { lab.sharedGone.push(key); },
      set: (o: Parameters<typeof lab.setRecord>[0]) => lab.setRecord(o),
      linkable: (item: { key: string; title: string } | null) => { lab.linkable.push(item); },
      onOpen: (fn: (key: string) => void) => { lab.onShared = fn; return () => { lab.onShared = undefined; }; },
    },
    // As the SDK does it: one that says so runs again when the view is back.
    activeInterval: (fn: () => void, _ms: number, o?: { immediate?: boolean; resume?: string }) => {
      const back = (v: boolean) => { if (v) fn(); };
      if (o?.resume === "always") { seen.add(back); lab.onVisibility = (v) => { for (const l of [...seen]) l(v); }; }
      if (o?.immediate) fn();
      return () => { seen.delete(back); };
    },
    cap: lab.cap,
    call: (action: string, input: unknown) => lab.call(action, input),
    invoke: async (action: string, input: unknown) => { try { return { status: "ok", output: await lab.call(action, input) }; } catch (error) { return { status: "error", error }; } },
    /** As the SDK does it; `lab.asks` is the action a rule asks about first, answered with `answer` of waits.ts. */
    invokeOrWait: overInvoke(async (action, input) => { if (action === lab.asks) return { status: "pending", request: "r" }; try { return { status: "ok", output: await lab.call(action, input) }; } catch (error) { return { status: "error", error }; } }),
    request: async () => lab.apps,
  },
});

export const kitMock = (real: object) => ({
  ...real,
  useCollabRoom: (room: FakeRoom | null) => {
    const [, draw] = useState(0);
    useEffect(() => {
      if (!room) return;
      const l = () => draw((n) => n + 1);
      room.listeners.add(l);
      return () => { room.listeners.delete(l); };
    }, [room]);
    return { entries: room?.entries() ?? [], peers: [], readOnly: room?.readOnly ?? false, status: room?.status ?? "loading" };
  },
  CollabStatusPill: () => null,
});

export const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};
export const event = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Event", kind: "meeting", start: 0, end: 1, host: me, attendees: [], ...o });
export const row = (id: string, o: Partial<ScheduleEvent>): Row => ({ id, seq: 1, value: event(o) });

export let root: HTMLDivElement;
export function setUp(now: number, width = 1200) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  lab.mayWrite = true;
  // Nothing the test before asked answers this one.
  for (const l of [...seen]) l(false);
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  lab.settings = {};
  lab.asks = "";
  lab.settingsFail = false;
  lab.onParams = undefined;
  lab.kind = "workspace";
  lab.shared = new FakeRoom({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.mine = new FakeRoom({ key: "private", kind: "personal", label: { workspace: "Me" }, self: me });
  lab.replies = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.busy = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.which = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.away = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.open = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.openError = undefined;
  lab.talk = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.talkError = undefined;
  lab.talkOpens = undefined;
  lab.repliesError = undefined;
  lab.whichError = undefined;
  lab.busyError = undefined;
  lab.kept = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.keptError = undefined;
  lab.dates = new RepliesFake({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.setRecord.mockReset();
  lab.onRecords = undefined;
  lab.awayError = undefined;
  lab.opened = [];
  lab.openedWith = {};
  lab.privateError = undefined;
  lab.sharedItems = []; lab.sharedGone = []; lab.linkable = [];
  lab.besideItems = [];
  lab.onShared = undefined;
  lab.kv.clear();
  lab.kvFails = false;
  lab.cap.mockClear();
  lab.call.mockReset().mockResolvedValue({});
  lab.apps = [];
  lab.actions = [];
  lab.openView.mockReset();
  lab.instance = "pane-1";
  lab.sendIntent.mockReset().mockResolvedValue({ ok: true, handler: null });
  lab.toast = undefined;
  root = document.createElement("div");
  document.body.append(root);
}
export async function tearDown() {
  await act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
}

export const buttons = (within: ParentNode = document) => [...within.querySelectorAll("button")];
export const button = (text: string, within: ParentNode = document) => buttons(within).find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
/** Mini hands the view its params, as when the launcher opens it at something. */
export const handOver = (params: Record<string, unknown>, handoff: { initial?: boolean; resume?: boolean } = {}) =>
  act(async () => { await Promise.all([...lab.onViewParams].map((fn) => fn(params, { initial: false, resume: false, ...handoff }))); await new Promise((r) => setTimeout(r, 0)); });
/** The clock stands still here: half a second later, the same question is a new one (the kit's `oneAsk`). */
export const moment = () => { vi.setSystemTime(Date.now() + 500); };
/** Click, a moment after the last thing that happened, then let what the press started (a write and its answer) settle. */
export const click = async (el: HTMLElement | null | undefined, what: string) => {
  moment();
  await act(async () => { need(el, what).click(); await new Promise((r) => setTimeout(r, 0)); });
};
export const press = (text: string, within: ParentNode = document) => click(button(text, within), `“${text}”`);
export const field = (label: string): HTMLInputElement => {
  const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.trim() === label);
  return need(document.getElementById(need(l, `label ${label}`).getAttribute("for") ?? ""), label) as HTMLInputElement;
};
export const type = async (label: string, text: string) => {
  const input = field(label);
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
export const setLabs = async (settings: Record<string, unknown>) => {
  lab.settings = settings;
  await act(async () => { need(lab.onSettings, "settings listener")(settings); });
};
/** Opens every folded line under the fields of the event dialog, as a person would before using what is in it. */
export const openFolds = async () => {
  for (const b of [...document.querySelectorAll<HTMLElement>('.known-fold > .mini-disc-head[aria-expanded="false"]')]) await click(b, "a folded line");
};
