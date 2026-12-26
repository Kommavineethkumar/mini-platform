// @vitest-environment happy-dom
// From a session that has ended to the one after it: the same name, kind and voting rules, with what is still to do offered there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTitle, RULES_ID, type Card, type Entry, type Item, type Person, type SessionInfo } from "../src/model";
import { NEXT_FAILED, nextSession, nextTitle, OPEN_NEXT, START_NEXT } from "../src/nextSession";
import { earlierSessions } from "../src/lastTime";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), make: (): unknown => undefined, me: { id: "u_ana", name: "Ana" } }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {},
      room: async (name: string) => {
        if (!fx.rooms.has(name)) fx.rooms.set(name, fx.make());
        return (fx.rooms.get(name) as Shared).as(fx.me);
      },
    },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    kv: { get: async () => undefined, set: async () => {} }, onViewParams: () => () => {}, activeInterval: () => () => {},
  },
}));
const { App } = await import("../src/App");
fx.make = () => sharedRoom();

const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" };
const NOW = Date.now(), THEN = NOW - 60_000;
const info = (o: Partial<SessionInfo> = {}): SessionInfo => ({ title: "Weekly sync", kind: "meeting", by: ANA, at: THEN, ...o });
const over = { "mini.live": { v: 1, title: "Weekly sync", kind: "meeting", host: ANA, startedAt: THEN, endedAt: NOW - 1000, timer: null, spotlight: null } };
const todo: Entry<Item> = { id: "a", value: { t: "card", text: "Book the venue", lane: "actions", by: BEN, at: THEN + 1 } as Card };
const rules: Entry<Item> = { id: RULES_ID, value: { t: "rules", votes: 3, hidden: false, by: ANA, at: THEN } as Item };

/** The list of sessions, which writes land in. */
function listing(first: { id: string; value: SessionInfo }[]) {
  let rows = first.map((e) => ({ ...e, seq: 1 }));
  const subs = new Set<() => void>(), gate: { fail?: Error } = {};
  return {
    gate, rows: () => rows,
    as: (me: Person) => ({
      ...sharedRoom().as(me), entries: () => rows, get: (id: string) => rows.find((r) => r.id === id),
      subscribe: (type: string, cb: () => void) => { if (type === "change") subs.add(cb); return () => { subs.delete(cb); }; },
      update: async (id: string, value: SessionInfo) => { if (gate.fail) throw gate.fail; const e = { id, value, seq: rows.length + 1 }; rows = [...rows, e]; for (const f of [...subs]) f(); return e; },
    }),
  };
}
let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); fx.rooms.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); check(); });
async function openEnded(rows: { id: string; value: SessionInfo }[]) {
  const list = listing(rows);
  fx.rooms.set("sessions", list);
  fx.rooms.set("s.old", sharedRoom([todo, rules], "k", over));
  await act(async () => { render(<App />, root); });
  await until(() => expect(root.querySelector('[data-session="old"] .session-open')).toBeTruthy());
  await act(async () => { root.querySelector<HTMLElement>('[data-session="old"] .session-open')?.click(); });
  await until(() => expect(button("Start again")).toBeTruthy());
  return list;
}

/** A row of What next, beside Start again; the menu is open after it. */
const nextRow = async (name: string) => {
  if (!document.querySelector('[role="menuitem"]')) await act(async () => { button("What next")?.click(); });
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.trim() === name);
};

describe("the next one", () => {
  it("starts from the end of a session, with its name, kind and voting rules, and offers what is still to do", async () => {
    const list = await openEnded([{ id: "old", value: info() }]);
    const start = await nextRow(START_NEXT);
    await act(async () => { start?.click(); });
    await until(() => expect(root.querySelector(".last-time .catch-text")?.textContent).toContain("1 action"));
    const made = list.rows()[1];
    expect(made?.value).toEqual({ title: "Weekly sync", kind: "meeting", by: ANA, at: expect.any(Number) });
    expect((fx.rooms.get(`s.${made?.id}`) as Shared).value(RULES_ID)).toMatchObject({ votes: 3, hidden: false });
    // A session that has not run says nothing of a next one.
    expect(await nextRow(START_NEXT)).toBeUndefined();
  });

  it("opens the one a teammate started or planned, instead of making another", async () => {
    const list = await openEnded([{ id: "old", value: info() }, { id: "new", value: info({ by: BEN, at: NOW - 10 }) }]);
    expect(await nextRow(START_NEXT)).toBeUndefined();
    const go = await nextRow(OPEN_NEXT);
    await act(async () => { go?.click(); });
    await until(() => expect(root.querySelector(".last-time")).toBeTruthy());
    expect(list.rows()).toHaveLength(2);
  });

  it("stays where it is and says why when it cannot be started", async () => {
    const list = await openEnded([{ id: "old", value: info() }]);
    list.gate.fail = new Error("No network");
    const start = await nextRow(START_NEXT);
    await act(async () => { start?.click(); });
    await until(() => expect(root.querySelector(".creative-notice")?.textContent).toContain(NEXT_FAILED));
    expect(await nextRow(START_NEXT)).toBeTruthy();
  });
});

it("goes to the session cards were copied to, from the notice", async () => {
  await openEnded([{ id: "old", value: info() }, { id: "plan", value: info({ title: "Plan the offsite", at: THEN - 5 }) }]);
  await act(async () => { const c = root.querySelector<HTMLElement>('[data-card="a"]'); c?.focus(); c?.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true })); });
  await act(async () => { button("Move to")?.click(); });
  const row = (words: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.startsWith(words));
  await act(async () => { row("Copy to another session")?.click(); });
  await act(async () => { row("Plan the offsite")?.click(); });
  await until(() => expect(button("Open Plan the offsite")).toBeTruthy());
  await act(async () => { button("Open Plan the offsite")?.click(); });
  await until(() => expect(root.querySelector("h1")?.textContent).toContain("Plan the offsite"));
  await until(() => expect(root.querySelector('section.lane[aria-label="Actions"]')?.textContent).toContain("Book the venue"));
});

describe("which session is next, and its name", () => {
  const of = { session: "old", title: "Weekly sync", kind: "meeting" as const };
  it("is the first later one of that name and kind", () => {
    const rows = [{ id: "old", value: info() }, { id: "c", value: info({ at: THEN + 9 }) }, { id: "b", value: info({ title: "weekly  Sync", at: THEN + 5 }) }, { id: "k", value: info({ kind: "review", at: THEN + 1 }) }, { id: "x", value: info({ title: "Other", at: THEN + 1 }) }, { id: "z", value: info({ at: THEN - 1 }) }];
    expect(nextSession(rows, of)?.session).toBe("b");
    expect(nextSession(rows.slice(0, 1), of)).toBeNull();
    const starts = NOW + 1000, ends = NOW + 2000;
    expect(nextSession([rows[0] as (typeof rows)[0], { id: "p", value: info({ starts, ends }) }], of)).toMatchObject({ session: "p", starts, ends });
  });
  it("keeps the name, but takes today's where the name was the day, and a copy goes by the name it copies", () => {
    expect(nextTitle("Weekly sync", "meeting")).toBe("Weekly sync");
    expect(nextTitle("Copy of Weekly sync", "meeting")).toBe("Weekly sync");
    expect(nextTitle(defaultTitle("meeting", THEN - 9e9), "meeting", NOW)).toBe(defaultTitle("meeting", NOW));
    // A duplicate made without cards is offered what the session it copies left to do.
    const rows = [{ id: "old", value: info() }, { id: "o", value: info({ title: "Other", at: THEN + 1 }) }, { id: "copy", value: info({ title: "Copy of Weekly sync", at: NOW }) }];
    expect(earlierSessions(rows, { session: "copy", title: "Copy of Weekly sync", kind: "meeting" }, "meeting")[0]?.session).toBe("old");
  });
});
