// @vitest-environment happy-dom
// A teammate on a version from before remixes, tasks and stickers writes to the same rooms. What that version writes is done here
// as it does it: a listing made afresh from the fields it knows, and Builder's card judged by the entries it can read. What people
// on this version made is still there after.
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope } from "@mini/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, collab: undefined as unknown, params: null as null | ((p: unknown) => unknown) }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    get collab() { return fx.collab; }, get settings() { return fx.settings; }, on: () => () => {},
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {}, request: async () => [], kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: () => {} },
  },
}));
import { createCollabRoom, type CollabHost } from "@mini/sdk";
import { App } from "../src/App";
import { appOutlineId, listSessions, remixedFrom, roomOf, SESSIONS_ROOM, validSession, type AppOutline, type Item, type OutlineWords, type RemixFrom, type SessionInfo } from "../src/model";
import { remixFrom as remixInProfile } from "../src/profile";
import { familyOf, remixesOf } from "../src/remix";
import { Session } from "../src/Session";
import { letCardGo, telling } from "../src/sessionInStep";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const FROM: RemixFrom = { session: "cfirst01", title: "First", kind: "brainstorm", makers: [ben], people: 1, cards: 1 };
const REMIX: SessionInfo = { title: "Remix of First", kind: "brainstorm", by: { ...asha, from: FROM }, at: 10, from: FROM };
/** How an older version lists a session it opens with another title or time (its App.tsx): the fields it knows, `by` as it was. */
const relisted = (have: SessionInfo, title: string): SessionInfo => ({ title, kind: have.kind, by: have.by, at: have.at });

describe("a remix an older version lists again", () => {
  const list = [
    { id: "cfirst01", value: { title: "First", kind: "brainstorm", by: ben, at: 1 } satisfies SessionInfo },
    { id: "cremix01", value: relisted(REMIX, "Another title") },
  ];

  it("still says which session it came from, everywhere that is shown", () => {
    expect(list[1]?.value).not.toHaveProperty("from");
    expect(validSession("cremix01", list[1]?.value)).toBeNull();
    expect(remixedFrom(list[1]?.value)).toEqual(FROM);
    expect(remixesOf(list, "cfirst01").map((r) => r.id)).toEqual(["cremix01"]);
    expect(familyOf(list, "cremix01")?.nodes.map((n) => n.id)).toEqual(["cfirst01", "cremix01"]);
    expect(remixInProfile(list[1]?.value)?.id).toBe("cfirst01");
    // Whoever reads the row gets the credit line in its place and the person alone.
    expect(listSessions(list, 100).earlier[0]).toEqual({ session: "cremix01", title: "Another title", kind: "brainstorm", by: asha, at: 10, from: FROM });
  });

  it("a copy that cannot be read is none, and a listing without one is as it was", () => {
    expect(remixedFrom({ by: { ...asha, from: { title: "x" } as never } })).toBeUndefined();
    expect(remixedFrom(list[0]?.value)).toBeUndefined();
  });
});

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const store = new Map<string, string>();
const kv = {
  get: async (k: string) => { const v = store.get(k); return v === undefined ? undefined : JSON.parse(v) as unknown; },
  set: async (k: string, v: unknown) => { store.set(k, JSON.stringify(v)); }, delete: async (k: string) => { store.delete(k); },
  list: async (prefix = "") => [...store.keys()].filter((k) => k.startsWith(prefix)),
};
const host = { kv, scope: () => SCOPE, onScope: () => () => {}, workspace: () => SCOPE.workspaceId, appId: () => "dev.mini.creative" } as unknown as CollabHost;
const roomNow = async (name: string) => createCollabRoom<unknown, unknown>(host, name, {});
const seed = async (name: string, rows: Record<string, unknown>) => {
  const r = await roomNow(name);
  await r.batch(Object.entries(rows).map(([id, value]) => ({ op: "set" as const, id, value })));
  r.close();
};
const inRoom = async (name: string) => { const r = await roomNow(name), out = r.entries(); r.close(); return out; };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

let root: HTMLDivElement;
beforeEach(() => {
  store.clear(); fx.settings = {};
  fx.collab = { scope: () => SCOPE, onScope: () => () => {}, setMode() {}, room: (name: string, o = {}) => createCollabRoom(host, name, o) };
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; });

describe("what this version lists", () => {
  it("a new remix keeps its credit line with who started it too", async () => {
    fx.settings = { labsRemix: true };
    await seed(SESSIONS_ROOM, { cfirst01: { title: "First", kind: "brainstorm", by: ben, at: 1 } });
    await seed(roomOf("cfirst01"), { c1: { t: "card", text: "Picnic", lane: "ideas", by: ben, at: 2 } });
    await act(async () => { render(<App />, root); });
    await flush();
    await act(async () => { await fx.params?.({ session: "cfirst01", title: "First", kind: "brainstorm" }); });
    await flush();
    await act(async () => { root.querySelector<HTMLButtonElement>(".remix-go")?.click(); });
    await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Start my remix"))?.click(); await new Promise((r) => setTimeout(r, 400)); });
    const made = (await inRoom(SESSIONS_ROOM)).find((e) => e.id !== "cfirst01")?.value as SessionInfo;
    expect(made.from).toMatchObject({ session: "cfirst01", makers: [ben] });
    expect(remixedFrom(relisted(made, "Another title"))).toEqual(made.from);
  });

  it("a remix opened from the Schedule at a new time keeps its credit line", async () => {
    await seed(SESSIONS_ROOM, { cremix01: relisted(REMIX, "Remix of First") });
    await act(async () => { render(<App />, root); });
    await flush();
    await act(async () => { await fx.params?.({ session: "cremix01", title: "Remix of First", kind: "brainstorm", starts: 100, ends: 200 }); });
    await flush();
    expect((await inRoom(SESSIONS_ROOM))[0]?.value).toEqual({ ...REMIX, starts: 100, ends: 200 });
  });
});

describe("Builder's card, taken up in a way an older version cannot see", () => {
  const outline = (...items: string[]): OutlineWords => ({ title: "Tally", groups: [{ title: "Buttons", items }] });
  const said = "What changed in Tally\nNew: Sign up";
  const CARD = { t: "card", text: said, lane: "good", at: 5, fromApp: { app: "builder", at: 5 } } as const;
  const KEPT: AppOutline = { t: "outline", app: "builder", outline: outline("Add", "Sign up"), base: outline("Add"), card: "app1", said, at: 5 };
  const KEY = appOutlineId("builder");
  type Row = { id: string; value: unknown; seq: number };
  /** What an older version writes when Builder says the app is as it was before the card: it reads only the kinds it knows. */
  const olderHears = (rows: readonly Row[]) => {
    const seen = rows.filter((e) => ["card", "vote", "react", "stack", "stackname", "outline"].includes((e.value as { t: string }).t));
    return telling(outline("Add"), "review", { get: (id) => seen.find((e) => e.id === id), entries: () => seen }, 50, () => "app2")?.ops.map((o) => `${o.op} ${o.id}`);
  };

  it("is taken away by it with what is on it, unless the outline lets go of the card", async () => {
    await seed(roomOf("x1"), { app1: CARD, [KEY]: KEPT });
    expect(olderHears(await inRoom(roomOf("x1")))).toEqual(["del app1", `set ${KEY}`]);
    await act(async () => { render(<Session opening={{ session: "x1", title: "Tally", kind: "review" }} onBack={() => {}} />, root); });
    await flush();
    expect((await inRoom(roomOf("x1"))).find((e) => e.id === KEY)?.value).toEqual(KEPT);
    // This person puts a sticker on it.
    const open = await roomNow(roomOf("x1"));
    const me = { id: "me", name: "You" };
    await act(() => render(null, root));
    await open.update("k:app1:me:star", { t: "sticker", card: "app1", kind: "star", x: 0.5, y: 0.5, tilt: 0, by: me, at: 6 });
    open.close();
    await act(async () => { render(<Session opening={{ session: "x1", title: "Tally", kind: "review" }} onBack={() => {}} />, root); });
    await flush();
    await flush();
    const rows = await inRoom(roomOf("x1"));
    const { card: _card, said: _said, ...rest } = KEPT;
    expect(rows.find((e) => e.id === KEY)?.value).toEqual(rest);
    expect(rows.find((e) => e.id === "app1")?.value).toEqual(CARD);
    expect(olderHears(rows)).toEqual(["set app2", `set ${KEY}`]);
  });

  it("is let go of only by who took it up, for each such entry, and once", () => {
    const at = (value: unknown, kept: AppOutline = KEPT) => {
      const rows = [{ id: "app1", value: CARD, seq: 1 }, { id: KEY, value: kept, seq: 2 }, { id: "x", value, seq: 3 }];
      return { get: (id: string) => rows.find((e) => e.id === id), entries: () => rows } as never as Parameters<typeof letCardGo>[0];
    };
    const mine = (o: object) => ({ card: "app1", by: asha, at: 6, ...o });
    for (const t of ["task", "todo", "ink", "sticker", "park", "agree"]) expect(letCardGo(at(mine({ t })), asha.id)?.ifSeq, t).toBe(2);
    expect(letCardGo(at({ t: "link", from: "c9", to: "app1", by: asha, at: 6 }), asha.id)).not.toBeNull();
    // A vote is known to every version; another card's sticker and a teammate's are not this person's to act on.
    expect(letCardGo(at(mine({ t: "vote" })), asha.id)).toBeNull();
    expect(letCardGo(at(mine({ t: "sticker", card: "c9" })), asha.id)).toBeNull();
    expect(letCardGo(at(mine({ t: "sticker" })), ben.id)).toBeNull();
    const { card: _card, said: _said, ...gone } = KEPT;
    expect(letCardGo(at(mine({ t: "sticker" }), gone), asha.id)).toBeNull();
  });

  it("is left alone by this version as well when it has a drawing, a sticker or a link", () => {
    for (const value of [{ t: "ink", card: "app1" }, { t: "sticker", card: "app1" }, { t: "link", from: "app1", to: "c9" }] as unknown as Item[]) {
      const rows = [{ id: "app1", value: CARD, seq: 1 }, { id: KEY, value: KEPT, seq: 2 }, { id: "x", value, seq: 3 }];
      const told = telling(outline("Add"), "review", { get: (id) => rows.find((e) => e.id === id), entries: () => rows }, 50, () => "app2");
      expect(told?.ops.map((o) => `${o.op} ${o.id}`)).toEqual(["set app2", `set ${KEY}`]);
    }
  });
});
