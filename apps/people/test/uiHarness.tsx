// A small Mini for the screens' tests: People's worker kept in memory, the app mounted in it, and a person's hands.
import { render } from "preact";
import { act } from "preact/test-utils";
import { vi } from "vitest";
import type { Change, Contact, Draft, GroupDraft, Mine, SavedGroup } from "../src/types";

export const TODAY = new Date(2026, 11, 24, 10);
let seq = 0;
export const person = (name: string, more: Partial<Contact> = {}): Contact =>
  ({ id: `c_${String(++seq).padStart(16, "0")}`, name, emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: seq, updatedAt: seq, ...more });

const state = {
  people: [] as Contact[], groups: [] as SavedGroup[], me: null as Mine | null, apart: [] as string[], log: [] as (Change & { before: Contact[] })[], kv: new Map<string, unknown>(), listeners: new Map<string, Set<(v: unknown) => void>>(),
  params: {} as Record<string, unknown>, slot: "full-page", fail: new Map<string, { code?: string; message: string }>(), clock: 1000,
  /** People's real worker, in place of the short one below. */
  worker: null as null | ((action: string, input: unknown) => Promise<unknown>),
  /** Another app that is here: runs its actions. */
  other: null as null | ((action: string, input: unknown) => Promise<unknown>),
};
export const store = state;
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const mark = (label: string, count: number, before: Contact[]): Change => {
  const c = { id: `ch${state.log.length + 1}`, at: Date.now(), label, count };
  state.log.unshift({ ...c, before });
  return c;
};
const actions: Record<string, (input: never) => unknown> = {
  "people.list.v1": () => ({ people: state.people }),
  "people.notsame.list.v1": () => ({ pairs: state.apart }),
  "people.links.v1": () => ({ links: [] }),
  "people.groups.v1": () => ({ groups: state.groups }),
  "people.groups.save.v1": ({ group }: { group: GroupDraft & { id?: string } }) => {
    const { name, rules, any, id = `g_${String(++seq).padStart(16, "0")}` } = group, kept: SavedGroup = { name, rules, ...(any ? { any } : {}), id, createdAt: 1, updatedAt: ++state.clock };
    state.groups = [...state.groups.filter((g) => g.id !== id), kept];
    return { group: kept };
  },
  "people.groups.remove.v1": ({ id }: { id: string }) => { state.groups = state.groups.filter((g) => g.id !== id); return { ok: true }; },
  "people.me.v1": () => ({ me: state.people.some((c) => c.id === state.me?.id) ? state.me : null }),
  "people.me.set.v1": ({ me }: { me: Mine | null }) => { state.me = me; return { me }; },
  "people.changes.v1": () => ({ changes: state.log.map(({ before: _b, ...c }) => c) }),
  "people.save.v1": ({ contact, was }: { contact: Draft & { id?: string }; was?: number }) => {
    const before = copy(state.people), old = state.people.find((c) => c.id === contact.id);
    if (old && was !== old.updatedAt) throw { code: "conflict", message: "This contact changed." };
    const c = { ...contact, id: old?.id ?? `c_new${++seq}`, createdAt: old?.createdAt ?? ++state.clock, updatedAt: ++state.clock } as Contact;
    state.people = old ? state.people.map((x) => (x.id === c.id ? c : x)) : [...state.people, c];
    return { contact: c, change: mark(`Saved ${c.name}`, 1, before) };
  },
  "people.remove.v1": ({ ids }: { ids: string[] }) => { const before = copy(state.people); state.people = state.people.filter((c) => !ids.includes(c.id)); return { change: mark("Removed 1", ids.length, before) }; },
  "people.tag.v1": ({ ids, add, remove }: { ids: string[]; add?: string; remove?: string }) => {
    const before = copy(state.people), is = (t: string, as?: string) => t.toLowerCase() === as?.toLowerCase(), some = state.people.filter((c) => ids.includes(c.id));
    const todo = some.filter((c) => (add ? !c.tags.some((t) => is(t, add)) : c.tags.some((t) => is(t, remove))));
    for (const c of todo) Object.assign(c, { tags: add ? [...c.tags, add] : c.tags.filter((t) => !is(t, remove)), updatedAt: ++state.clock });
    return { changed: todo.length, same: some.length - todo.length, full: 0, change: todo.length ? mark("Tagged", todo.length, before) : null };
  },
  "people.import.v1": ({ fileName, add, fill }: { fileName: string; add: Draft[]; fill: Contact[] }) => {
    const before = copy(state.people);
    state.people = [...state.people.map((c) => fill.find((f) => f.id === c.id) ?? c), ...add.map((d) => ({ ...d, id: `c_in${++seq}`, createdAt: 1, updatedAt: 1 }))];
    return { added: add.length, filled: fill.length, change: mark(`Imported from ${fileName}`, add.length, before) };
  },
  "people.merge.v1": ({ keep, drop, result }: { keep: string; drop: string; result: Draft }) => {
    const before = copy(state.people), c = { ...result, id: keep, createdAt: 1, updatedAt: ++state.clock };
    state.people = state.people.filter((x) => x.id !== drop).map((x) => (x.id === keep ? c : x));
    return { contact: c, change: mark("Merged", 2, before) };
  },
  "people.notsame.v1": ({ a, b, again }: { a: string; b: string; again?: boolean }) => { const p = [a, b].sort().join("|"); state.apart = again ? state.apart.filter((x) => x !== p) : [...state.apart, p]; return { ok: true }; },
  "people.undo.v1": ({ change }: { change: string }) => { const c = state.log.find((x) => x.id === change); if (c) { state.people = c.before; state.log = state.log.filter((x) => x !== c); } return { undone: 1, kept: 0 }; },
};
const other = (action: string, input: unknown): Promise<unknown> => state.other ? state.other(action, input) : Promise.reject(Object.assign(new Error(`No installed app provides ${action} here.`), { code: "not_found" }));
export const openView = vi.fn();
export const call = vi.fn(async (action: string, input: unknown): Promise<unknown> => {
  const no = state.fail.get(action);
  if (no) throw no;
  if (!action.startsWith("people.")) return other(action, input);
  if (state.worker) return copy(await state.worker(action, input));
  return copy(actions[action]?.(input as never));
});
export const mini: Record<string, unknown> & { on: (name: string, cb: (v: unknown) => void) => () => void } = {
  get view() { return { slot: state.slot, params: state.params }; },
  on: (name: string, cb: (v: unknown) => void) => { const all = state.listeners.get(name) ?? new Set(); state.listeners.set(name, all.add(cb)); /* As the SDK does: what the view was opened with comes to the first listener. */ if (name === "intent" && state.params.intent) queueMicrotask(() => cb(state.params)); return () => { all.delete(cb); }; },
  kv: { get: async (k: string) => state.kv.get(k), set: async (k: string, v: unknown) => { state.kv.set(k, v); } },
  call, visible: true, context: { workspace: "local:w" },
  invoke: async (action: string, input: unknown) => ({ status: "ok", output: await other(action, input) }),
  onActive: (cb: (on: boolean) => void) => { cb(true); return mini.on("visibility", (v) => cb(!!v)); },
  ui: { openView, toastError: vi.fn() },
};

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
// happy-dom knows no drag events by property, and Preact names its listeners by them.
for (const on of ["ondrop", "ondragenter", "ondragover", "ondragleave"]) if (!(on in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, on, { value: null, writable: true, configurable: true });
export const root = document.createElement("div");
export const flush = async (ms = 0) => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
export async function mount(App: () => preact.JSX.Element, people: Contact[], o: { params?: Record<string, unknown>; slot?: string; left?: unknown } = {}): Promise<void> {
  Object.assign(state, { people, params: o.params ?? {}, slot: o.slot ?? "full-page" });
  if (o.left) state.kv.set("view", o.left);
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await flush();
}
export async function reset(): Promise<void> {
  await act(async () => { render(null, root); });
  root.remove();
  Object.assign(state, { people: [], groups: [], me: null, apart: [], log: [], kv: new Map(), listeners: new Map(), params: {}, slot: "full-page", fail: new Map(), clock: 1000, other: null, worker: null });
  call.mockClear(); openView.mockClear();
}
export const tell = async (name: string, v: unknown) => { await act(async () => { for (const cb of [...(state.listeners.get(name) ?? [])]) cb(v); }); await flush(); };

/** What a control is called: its label, else its words. */
export const named = (el: Element | null): string => el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? "";
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
export const maybe = (name: string | RegExp) => all("button, a[href]").find((b) => (typeof name === "string" ? named(b) === name : name.test(named(b))));
export const button = (name: string | RegExp): HTMLButtonElement => { const b = maybe(name); if (!b) throw new Error(`No button ${name}. There are: ${all("button").map(named).join(" · ")}`); return b as HTMLButtonElement; };
export const press = async (name: string | RegExp) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await flush(); };
export const field = (name: string): HTMLInputElement => {
  const el = all("input, textarea, select").find((f) => (f.getAttribute("aria-label") ?? (f.id && document.querySelector(`label[for="${f.id}"]`)?.textContent)) === name);
  if (!el) throw new Error(`No field ${name}`);
  return el as HTMLInputElement;
};
export const type = async (name: string, text: string) => { const el = field(name); await act(async () => { el.focus(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
export const key = async (k: string, o: KeyboardEventInit = {}, on: Element | null = document.activeElement) => { await act(async () => { (on ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
export const says = (): string => document.body.textContent ?? "";
export const rows = (): string[] => all(".pp-row .pp-row-name").map((r) => r.textContent ?? "");
export const drop = async (name: string, text: string) => {
  const e = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files: [new File([text], name)] } });
  await act(async () => { root.querySelector(".pp")?.dispatchEvent(e); });
  await flush(40);
};
