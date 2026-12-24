// "Watch with the team", from the menu to the shared room and back: what is sent and what never is, a page behind a sign-in, being told
// too, two people changing one watch, and what someone who only reads is offered. The round itself: teamWatchRun.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, type CollabEntry, type CollabRole, type CollabScope } from "@mini/types";
import { NO_SHARED_INFO } from "@mini/types/sharedItem";

const posted: Record<string, unknown>[] = [];
vi.mock("./shell", async (orig) => ({ ...(await orig<typeof import("./shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));
vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

import "./ui/TeamWatchDialog";
import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { boot, dispatch, tabs } from "./state";
import { owners } from "./pages";
import { TEAM_WATCH_ROOM, teamWatchProblem, type TeamWatch, type TeamWatchEntry } from "./core/teamWatches";
import { laterSide } from "./teamPages";
import { TEAM_LOOK_ACTION, teamWatches } from "./teamWatches";
import { TEAM_WATCH_ACTION, TEAM_WATCH_SCHEDULE } from "./teamWatchRun";

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
type Handler = Parameters<typeof mini.handle>[1];
const handlers = new Map<string, Handler>();
const originalUi = mini.ui;
let root: HTMLElement, spies: { mockRestore(): void }[] = [], toast: ReturnType<typeof vi.fn>;

/** The team's room on the Portal: it says who wrote each entry, and refuses a write made against an older one. */
let entries: Map<string, CollabEntry<TeamWatchEntry>>, listeners: Set<() => void>, seq = 0, offline = false, scope: CollabScope;
const people = { asha: { id: "u_asha", name: "Asha" }, ben: { id: "u_ben", name: "Ben" } };
const scopeOf = (role: CollabRole = "member"): CollabScope => ({ kind: "workspace", key: "w:acc/org/ws", workspaceId: "ws", label: { workspace: "Harbour" }, role, capabilities: capabilitiesFor(role, "workspace"), self: people.asha });
const tell = () => { for (const l of [...listeners]) l(); };
const write = (by: string, id: string, value: TeamWatchEntry) => { entries.set(id, { id, value: structuredClone(value), by, seq: ++seq, at: Date.now() }); tell(); };
const failed = (code: string) => Object.assign(new Error(code), { collabCode: code });
type Op = { op: "del"; id: string } | { op: "set"; id: string; value: TeamWatchEntry };
const collab = {
  scope: () => scope,
  onScope: () => () => {},
  room: vi.fn(async (name: string) => {
    const at = scope, mine = name === TEAM_WATCH_ROOM;
    const guard = (id: string, value?: TeamWatchEntry) => { if (offline) throw failed("collab_offline"); const problem = value && teamWatchProblem(id, value); if (problem) throw new Error(problem); };
    return {
      scope: at, readOnly: !at.capabilities.canWrite, status: "live",
      get: (id: string) => (mine ? entries.get(id) : undefined), entries: () => (mine ? [...entries.values()] : []),
      update: async (id: string, value: TeamWatchEntry, o: { ifSeq?: number } = {}) => { guard(id, value); if (o.ifSeq !== undefined && o.ifSeq !== (entries.get(id)?.seq ?? 0)) throw failed("collab_conflict"); write(need(at.self).id, id, value); },
      batch: async (ops: Op[]) => { for (const o of ops) { guard(o.id, "value" in o ? o.value : undefined); if ("value" in o) write(need(at.self).id, o.id, o.value); else entries.delete(o.id); } tell(); },
      subscribe: (ev: string, cb: () => void) => { if (mine && ev === "change") listeners.add(cb); return () => { listeners.delete(cb); }; },
      close: () => {},
    };
  }),
};
const shared = { show: () => {}, onOpen: () => () => {}, discuss: vi.fn(), handOver: vi.fn(), info: () => NO_SHARED_INFO, onInfo: () => () => {} };
const install = (key: string, value: unknown) => Object.defineProperty(mini, key, { value, configurable: true });

/** The worker's side: how the page looks signed out, whether the Board takes a task, and what a round answers. */
let first: unknown, board: boolean, round: unknown;
const called: [string, unknown][] = [], caps: [string, string, unknown][] = [];

const bens = (over: Partial<TeamWatch> = {}): TeamWatch => ({ v: 1, url: "https://tides.example/tables", title: "Tide tables", every: 60, at: Date.now() - 1_000, by: people.ben, ...over });
const bensWatch = async (over: Partial<TeamWatch> = {}) => { await act(async () => { write("u_ben", "w:tw01", bens(over)); write("u_ben", "f:u_ben", { v: 1, on: ["tw01"], by: people.ben }); await wait(); }); };
const open = (id: string, extra: Record<string, unknown> = {}) => act(async () => { await dispatch({ type: "open", id, url: `https://${id}.example/story`, title: `Story ${id}`, now: Date.now(), ...extra } as Parameters<typeof dispatch>[0]); await wait(); });
const item = async (id: string) => { await act(async () => { await need(handlers.get("toolbar.item"), "the band's handler")({ id } as never, {} as never); await wait(); }); };
/** The dialog, once the page was looked at and the Board answered. */
const askWatch = async () => { await item("menu:teamWatch"); await act(async () => { await vi.waitFor(() => { if (need(dialog()).textContent?.includes("Looking at the page")) throw new Error("still looking"); }); await wait(20); }); return need(dialog()); };
const menuRow = () => (need([...posted].reverse().find((x) => x.type === "toolbar.state" && x.state), "a toolbar state").state as { menu: { id: string }[] }).menu.find((e) => e.id === "menu:teamWatch");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const find = (label: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const button = (label: string, within?: ParentNode) => need(find(label, within), label);
const press = async (label: string, within?: ParentNode) => { await act(async () => { const b = button(label, within); b.focus(); b.click(); await wait(); }); };
const field = (name: string) => need([...need(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(name))?.closest("div,label")?.querySelector<HTMLInputElement>("input") ?? [...need(dialog()).querySelectorAll<HTMLInputElement>("input")][name === "Name" ? 0 : 1], name);
const type = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); await wait(10); }); };
const value = (id: string) => entries.get(id)?.value;
const watches = () => [...entries.values()].filter((e) => e.id.startsWith("w:"));
const list = async () => {
  await open("l", { url: "mini://readlater" });
  await act(async () => { await vi.waitFor(() => button("Team")); });
  await press("Team");
  return need(root.querySelector<HTMLElement>('[aria-labelledby="team-watches-title"]'), `the watched pages in: ${root.textContent}`);
};

beforeEach(async () => {
  posted.length = 0; called.length = 0; caps.length = 0; handlers.clear(); entries = new Map(); listeners = new Set(); offline = false; scope = scopeOf(); laterSide.value = "mine";
  first = { ok: true, means: "", says: "High water 09:12" }; board = false; round = { page: "read", n: 0 };
  install("collab", collab); install("shared", shared);
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  owners.value = {};
  toast = vi.fn();
  const handle = mini.handle.bind(mini), call = mini.call.bind(mini), cap = mini.cap.bind(mini);
  spies = [
    vi.spyOn(mini, "handle").mockImplementation((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn); }),
    vi.spyOn(mini, "call").mockImplementation((async (name: string, args: unknown) => { if (name !== TEAM_LOOK_ACTION && name !== TEAM_WATCH_ACTION) return call(name, args as never); called.push([name, args]); const r = name === TEAM_LOOK_ACTION ? first : round; if (r instanceof Error) throw r; return r; }) as never),
    vi.spyOn(mini, "cap").mockImplementation((async (c: string, m: string, args: unknown) => {
      if (c === "actions.invoke") return board ? { status: "ok", output: { board: { readOnly: false } } } : { status: "unavailable" };
      if (c === "schedule" && (args as { id?: string }).id === TEAM_WATCH_SCHEDULE) { caps.push([c, m, args]); return {}; }
      return cap(c, m, args as never);
    }) as never),
  ];
  Object.defineProperty(mini, "ui", { value: new Proxy(originalUi, { get: (t, f) => (f === "toast" || f === "toastError" ? toast : Reflect.get(t, f)) }) });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await wait(); });
  await open("a");
});
afterEach(() => { render(null, root); root.remove(); for (const s of spies) s.mockRestore(); Object.defineProperty(mini, "ui", { value: originalUi }); document.body.innerHTML = ""; });

describe("adding a watch", () => {
  it("shows the page as anybody sees it, sends nothing until Add, and then turns the round on here", async () => {
    await open("s", { url: "https://me:pw@s.example/stock?id=7&access_token=abc", title: "Stock" });
    const d = await askWatch();
    expect(d.textContent).toContain("Everyone in Harbour sees this watch and can ask to be told too.");
    expect(d.textContent).toContain("Seen signed out: High water 09:12");
    expect(d.textContent).toContain("Sign-in details were taken out of this address");
    expect(d.textContent).not.toContain("abc");
    expect(called).toEqual([[TEAM_LOOK_ACTION, { url: "https://s.example/stock?id=7" }]]);
    expect(entries.size).toBe(0);
    await press("Watch page", d);
    expect(watches().map((e) => e.value)).toEqual([{ v: 1, url: "https://s.example/stock?id=7", title: "Stock", every: 60, at: expect.any(Number), by: people.asha }]);
    expect(teamWatches.value[0]?.told).toBe(true);
    expect(dialog()).toBeNull();
    expect(caps.some(([, m, a]) => m === "set" && (a as { action: string }).action === TEAM_WATCH_ACTION)).toBe(true);
    expect(toast).toHaveBeenLastCalledWith("The team can see this watch now. You’ll be told when the page changes.");
  });

  it("does not add a page behind a sign-in, and says why", async () => {
    first = { ok: false, problem: "sign_in", means: "" };
    const d = await askWatch();
    expect(d.textContent).toMatch(/sign/i);
    expect(d.textContent).not.toContain("You can still add it");
    expect(button("Watch page", d).disabled).toBe(true);
    expect(entries.size).toBe(0);
  });

  it("can add a page whose site is down for now", async () => {
    first = { ok: false, problem: "site_error", means: "" };
    await askWatch();
    expect(need(dialog()).textContent).toContain("You can still add it, and Mini tries again.");
    await press("Watch page", need(dialog()));
    expect(watches()).toHaveLength(1);
  });

  it("offers the Board only where it takes a task, and makes none unless it was ticked", async () => {
    await askWatch();
    expect(need(dialog()).textContent).not.toContain("Board");
    await press("Cancel", need(dialog()));
    board = true;
    const d = await askWatch();
    expect(d.textContent).toContain("Add a task to the Board when that happens");
    const box = need(d.querySelector<HTMLElement>('input[type="checkbox"], [role="checkbox"]'));
    expect((box as HTMLInputElement).checked || box.getAttribute("aria-checked") === "true").toBe(false);
    await act(async () => { box.click(); await wait(10); });
    await press("Watch page", d);
    expect(watches()[0]?.value).toMatchObject({ board: true });
  });

  it("is not offered for a private tab or a page that is not on the web", async () => {
    expect(menuRow()).toBeDefined();
    await open("p", { private: true });
    expect(menuRow()).toBeUndefined();
    await open("n", { url: "mini://newtab" });
    expect(menuRow()).toBeUndefined();
  });

  it("keeps what was typed when it did not go", async () => {
    await askWatch();
    await type(field("Name"), "Stock of the blue one");
    offline = true;
    await press("Watch page", need(dialog()));
    expect(need(dialog()).textContent).toContain("Check your connection");
    expect(field("Name").value).toBe("Stock of the blue one");
  });
});

describe("the watched pages", () => {
  it("offers a teammate’s watch, and tells only who asked", async () => {
    await bensWatch();
    expect(caps).toEqual([]);
    const l = await list();
    expect(l.textContent).toContain("Tide tables");
    await press("Tell me too when Tide tables changes", l);
    expect(value("f:u_asha")).toMatchObject({ on: ["tw01"] });
    expect(caps.length).toBeGreaterThan(0);
    expect(find("Tell me too when Tide tables changes")).toBeUndefined();
    await press("More for Tide tables");
    await press("Stop telling me");
    expect(value("f:u_asha")).toMatchObject({ on: [] });
    expect(value("w:tw01")).toBeDefined();
  });

  it("shows what a teammate saved meanwhile before it is written over", async () => {
    await bensWatch();
    await list();
    await press("More for Tide tables");
    await press("Edit…");
    await type(field("Name"), "Tides");
    await act(async () => { write("u_ben", "w:tw01", bens({ every: 1440 })); await wait(); });
    await press("Save", need(dialog()));
    expect(need(dialog()).textContent).toMatch(/Ben changed this watch while you did: .*Save again to use yours\./);
    expect(value("w:tw01")).toMatchObject({ title: "Tide tables", every: 1440 });
    await press("Save", need(dialog()));
    expect(value("w:tw01")).toMatchObject({ title: "Tides", every: 60 });
    expect(dialog()).toBeNull();
  });

  it("asks before it removes a watch for everyone", async () => {
    await bensWatch();
    await list();
    await press("More for Tide tables");
    await press("Remove for everyone…");
    expect(need(dialog()).textContent).toContain("also not Ben");
    await press("Keep it", need(dialog()));
    expect(value("w:tw01")).toBeDefined();
    await press("More for Tide tables");
    await press("Remove for everyone…");
    await press("Remove", need(dialog()));
    expect(value("w:tw01")).toBeUndefined();
  });

  it("says what a check found", async () => {
    await bensWatch();
    const l = await list();
    await press("More for Tide tables");
    await press("Check now");
    expect(l.textContent).toContain("Tide tables: No change since the last check.");
    round = { page: "busy" };
    await press("More for Tide tables");
    await press("Check now");
    expect(l.textContent).toContain("A teammate’s computer is checking this page right now.");
  });
});

describe("someone who only reads", () => {
  it("sees the watches and is offered nothing that writes", async () => {
    render(null, root);
    scope = scopeOf("viewer");
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await bensWatch();
    const l = await list();
    expect(l.textContent).toContain("Tide tables");
    expect(find("Tell me too when Tide tables changes")).toBeUndefined();
    await press("More for Tide tables");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent?.trim())).toEqual(["Copy address"]);
    expect(caps).toEqual([]);
  });
});
