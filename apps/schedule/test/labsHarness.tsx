// The whole app over two in-memory rooms, for the tests of the Labs that sit in Week, Day and the event dialog. A test file
// mocks the SDK and the kit with these (`vi.mock` has to be in the file itself) and then drives what a person sees.
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { vi } from "vitest";
import type { ScheduleEvent } from "../src/model";

type Row = { id: string; value: unknown; seq: number; pending?: true };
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
  get = (id: string) => this.rows.find((r) => r.id === id);
  update = vi.fn(async (id: string, value: unknown): Promise<Row> => {
    const row = { id, value, seq: ++this.seq };
    this.rows = [...this.rows.filter((r) => r.id !== id), row];
    this.tell();
    return row;
  });
  remove = vi.fn(async (id: string) => { this.rows = this.rows.filter((r) => r.id !== id); this.tell(); });
  batch = vi.fn(async () => {});
  subscribe = () => () => {};
  close = () => {};
}

export const me = { id: "u1", name: "Rico" };
export const asha = { id: "u2", name: "Asha" };
export const ben = { id: "u3", name: "Ben" };

export const lab = {
  settings: {} as Record<string, unknown>,
  onSettings: undefined as ((s: Record<string, unknown>) => void) | undefined,
  onVisibility: undefined as ((v: boolean) => void) | undefined,
  /** What other apps answer, and which apps are here. */
  call: vi.fn(async (_action: string, _input: unknown): Promise<unknown> => ({})),
  apps: [] as { id: string; name?: string; enabled?: boolean }[],
  openView: vi.fn(),
  /** Who listens for view params, the pane the view is in, and what was handed to other apps or said in a toast. */
  onParams: new Set<(p: Record<string, unknown>, h: { initial: boolean }) => unknown>(),
  instance: "pane-1",
  send: vi.fn(async (_req: unknown): Promise<unknown> => ({ ok: true, handler: null })),
  toast: vi.fn(),
  kind: "workspace",
  shared: new FakeRoom({}),
  mine: new FakeRoom({}),
  /** Set to refuse the Only me room, as when it cannot be opened. */
  privateError: undefined as Error | undefined,
  kv: new Map<string, unknown>(),
  kvFails: false,
  cap: vi.fn(async (_cap: string, op: string, input: { key: string; value?: unknown }): Promise<unknown> => {
    if (lab.kvFails) throw new Error("storage is off");
    if (op === "set") { lab.kv.set(input.key, input.value); return {}; }
    return { value: lab.kv.get(input.key) };
  }),
};

export const sdkMock = (real: object) => ({
  ...real,
  mini: {
    get context() { return { account: "fixture", workspace: "team:first", project: undefined }; },
    get visible() { return true; },
    onActive: () => () => {},
    get settings() { return lab.settings; },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => {
      if (name === "visibility") { lab.onVisibility = cb as unknown as (v: boolean) => void; return () => { lab.onVisibility = undefined; }; }
      if (name !== "settings") return () => {};
      lab.onSettings = cb;
      return () => { lab.onSettings = undefined; };
    },
    view: { get instance() { return lab.instance; } },
    onViewParams: (fn: (p: Record<string, unknown>, h: { initial: boolean }) => unknown) => { lab.onParams.add(fn); return () => { lab.onParams.delete(fn); }; },
    intents: { send: (req: unknown) => lab.send(req) },
    collab: {
      room: async (name: string) => {
        if (name === "schedule") return lab.shared;
        if (lab.privateError) throw lab.privateError;
        return lab.mine;
      },
      onScope: () => () => {},
      scope: () => lab.shared.scope,
    },
    ui: { setTitle: () => {}, openView: lab.openView, toast: lab.toast, toastError: lab.toast },
    activeInterval: (fn: () => void, _ms: number, o?: { immediate?: boolean }) => { if (o?.immediate) fn(); return () => {}; },
    cap: lab.cap,
    call: (action: string, input: unknown) => lab.call(action, input),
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
    return { entries: room?.rows ?? [], peers: [], readOnly: room?.readOnly ?? false, status: room?.status ?? "loading" };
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
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  lab.settings = {};
  lab.kind = "workspace";
  lab.shared = new FakeRoom({ key: "team", kind: "workspace", label: { workspace: "Team" }, self: me });
  lab.mine = new FakeRoom({ key: "private", kind: "personal", label: { workspace: "Me" }, self: me });
  lab.privateError = undefined;
  lab.kv.clear();
  lab.kvFails = false;
  lab.cap.mockClear();
  lab.call.mockReset().mockResolvedValue({});
  lab.apps = [];
  lab.openView.mockReset();
  lab.onParams.clear();
  lab.instance = "pane-1";
  lab.send.mockClear();
  lab.toast.mockReset();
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
/** Click, then let what the press started (a write and its answer) settle. */
export const click = async (el: HTMLElement | null | undefined, what: string) => {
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
/** Another app hands something over: view params, as the shell delivers them (`initial`: the view was opened, or restored, with them). */
export const handOver = async (params: Record<string, unknown>, initial = false) => {
  await act(async () => { await Promise.all([...lab.onParams].map((fn) => fn(params, { initial }))); await new Promise((r) => setTimeout(r, 0)); });
};
