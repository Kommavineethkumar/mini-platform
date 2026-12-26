// A small stand-in for Mini, shared by the Labs tests: the app's storage, its settings and a portal project.
import { render } from "preact";
import { act } from "preact/test-utils";
import { vi } from "vitest";
import { askAgain } from "@mini/kit";
import type { Update } from "../src/core";
import { key } from "../src/service";

export const LOCAL = { workspace: "local:one" };
export const SHARED = { account: "acct", org: "org1", workspace: "portal/ws1", project: "p1" };
export const state = {
  context: LOCAL as Record<string, string>, settings: {} as Record<string, unknown>, me: "me1" as string | Error, people: undefined as unknown,
  updates: [] as unknown[], tasks: [] as unknown[], store: new Map<string, unknown>(), listeners: new Map<string, Set<(v: unknown) => void>>(),
};
/** The page a portal sends: the newest first, or those that come before a time and an id. */
const page = (q: URLSearchParams): unknown[] => {
  const before = Number(q.get("before") ?? 0), id = q.get("beforeId") ?? "", list = state.updates as Update[];
  return (before ? list.filter(u => u.createdAt < before || (u.createdAt === before && u.id < id)) : list).slice(0, Number(q.get("limit") ?? 50));
};
export const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown): Promise<unknown> => {
  if (path === "me") { if (state.me instanceof Error) throw state.me; return { user: { id: state.me, name: "Me" } }; }
  if (method === "GET" && path.includes("/board")) {
    if (state.people instanceof Error) throw state.people;
    return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [], people: structuredClone(state.people) };
  }
  if (method === "GET" && path.split("?")[0]?.endsWith("/updates")) return { updates: structuredClone(page(new URLSearchParams(path.split("?")[1]))) };
  if (method === "POST" && path.endsWith("/updates")) return { update: { ...(body as object), id: "posted", createdAt: Date.now(), author: { id: state.me, name: "Me" } } };
  return {};
});
export const cap = vi.fn(async (name: string, op: string, a: { key: string; keys: string[]; value?: unknown; replacement?: { value?: unknown } }): Promise<unknown> => {
  if (name === "actions.invoke") return { actions: [{ id: "teamboard.tasks.list.v1" }] };
  if (op === "get") return { value: structuredClone(state.store.get(a.key)) };
  if (op === "getMany") return { values: Object.fromEntries(a.keys.filter(k => state.store.has(k)).map(k => [k, state.store.get(k)])) };
  if (op === "compareExchange") { state.store.set(a.key, a.replacement?.value); return { swapped: true }; }
  return {};
});
export const fake = {
  get context() { return state.context; }, get settings() { return state.settings; },
  on: (name: string, cb: (v: unknown) => void) => {
    const all = state.listeners.get(name) ?? new Set();
    state.listeners.set(name, all.add(cb));
    return () => { all.delete(cb); };
  },
  ui: { setTitle() {}, openView() {} }, cap, portal: { request },
  call: async () => ({ checks: [], board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: state.tasks }),
};

export const root = document.createElement("div");
export const must = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`Missing ${what}`); return value; };
export const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); }); };
export const send = async (name: string, value: unknown) => { await act(async () => { for (const cb of [...(state.listeners.get(name) ?? [])]) cb(value); }); await settle(); };
export const mount = async (App: () => preact.JSX.Element, settings: Record<string, unknown> = {}) => {
  state.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await settle();
};
export const reset = async () => {
  await act(async () => { render(null, root); });
  root.remove();
  // Each test is a new window: which apps are here is asked again.
  askAgain(fake);
  Object.assign(state, { context: LOCAL, settings: {}, me: "me1", people: undefined, updates: [], tasks: [], store: new Map(), listeners: new Map() });
  request.mockClear(); cap.mockClear();
};
export const saveLocal = (list: Update[]) => { state.store.set(key(LOCAL, "updates"), list); };
export const button = (name: string) => [...root.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
export const click = async (name: string) => { await act(async () => { must(button(name), `button ${name}`).click(); }); await settle(); };
export const box = (name: string) => must([...root.querySelectorAll("label")].find(l => l.textContent?.trim().startsWith(name))?.parentElement?.querySelector("textarea")
  ?? root.querySelectorAll("textarea")[["Completed", "Up next", "Blockers"].indexOf(name)], `box ${name}`);
export const type = async (name: string, text: string) => { await act(() => { const el = box(name); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
export const body = (done: string, next: string, blockers: string) => `## Completed\n${done || "None"}\n\n## Up next\n${next || "None"}\n\n## Blockers\n${blockers || "None"}`;
export const post = (id: string, at: number, text: string, author: { id?: string; name: string } = { name: "You" }, health: Update["health"] = "on_track"): Update =>
  ({ id, createdAt: at, health, body: text, author });
/** Local time, so the tests hold in any time zone. */
export const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
