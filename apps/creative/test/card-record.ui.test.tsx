// @vitest-environment happy-dom
// A record of an app the team made, on a card (cardRecord.ts, RecordBlock.tsx): picked in "Bring in from other apps…", drawn as it is now for whoever
// looks, changed and opened from there. A person its app does not show it to sees neither its name nor what it says, on the board and on screen.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Looked, RecordCard } from "@mini/types/recordCard";
import type { Card, Entry, Item, Person } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const LISTS = ["teamboard.tasks.list.v1", "notes.list.v1", "notes.search.v1", "browser.tabs.list.v1", "browser.bookmarks.list.v1"];
const fx = vi.hoisted(() => ({ room: undefined as unknown, kind: "workspace", readOnly: false, invoke: vi.fn(), cap: vi.fn(), openView: vi.fn(), look: vi.fn(), find: vi.fn(), set: vi.fn(), openItem: vi.fn(), toast: vi.fn(), heard: null as null | ((c: object) => void), kv: new Map<string, unknown>(), narrow: false, settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: fx.kind, key: "k", label: { workspace: "Team" } }), onScope: () => () => {},
      room: async () => { const r = (fx.room as Shared).as({ id: "u_ana", name: "Ana" }, fx.readOnly); return { ...r, scope: { ...r.scope, kind: fx.kind, account: "acc", orgId: "org", workspaceId: "ws_1", ...(fx.kind === "project" ? { projectId: "prj_1" } : {}) } }; },
    },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, invoke: fx.invoke, call: async () => ({ board: { columns: [] }, tasks: [] }),
    settings: fx.settings, on: () => () => {}, onActive: () => () => {}, ui: { setTitle: () => {}, openView: fx.openView, toastError: fx.toast },
    shared: { look: fx.look, find: fx.find, set: fx.set, openItem: fx.openItem, show: () => {}, did: () => {}, onOpen: () => () => {}, onInfo: () => () => {}, info: () => ({}), onRecords: (cb: (c: object) => void) => { fx.heard = cb; return () => {}; } }, request: async () => ["browser", "notes", "teamboard"].map((a) => ({ id: `dev.mini.${a}`, enabled: true })),
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); } }, onViewParams: () => () => {}, activeInterval: () => () => {},
  },
}));
const { Session } = await import("../src/Session");

const BEN: Person = { id: "u_ben", name: "Ben" }, NOW = Date.now();
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "agenda", by: BEN, at: NOW - 1000, ...o } });
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
let answers: Record<string, unknown>, root: HTMLDivElement, room: Shared, here: string[];
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); fx.kv.clear(); fx.openView.mockReset(); fx.kind = "workspace"; fx.readOnly = false; fx.narrow = false; here = LISTS;
  for (const k of Object.keys(fx.settings)) delete fx.settings[k];
  answers = {
    "teamboard.tasks.list.v1": { board: { columns: COLUMNS }, tasks: [{ id: "t1", title: "Fix login", columnId: "todo", assignee: "Priya" }, { id: "t2", title: "Ship the beta", columnId: "todo" }, { id: "t3", title: "Old thing", columnId: "done" }] },
    "notes.list.v1": { notes: [{ id: "n_1", title: "Trip plan", text: "Trip plan\nThe code is 4711", updatedAt: NOW }] },
    "notes.search.v1": { notes: [{ id: "n_2", title: "Hotels", text: "Hotels\nlogin at the desk", updatedAt: NOW }] },
    "browser.tabs.list.v1": { tabs: [{ url: "https://docs.example/a", title: "The docs", lastActive: 2 }] },
    "browser.bookmarks.list.v1": { bookmarks: [] },
  };
  fx.cap.mockReset().mockImplementation(async () => ({ actions: here.map((id) => ({ id })) }));
  fx.invoke.mockReset().mockImplementation(async (action: string) => { const a = answers[action]; if (a instanceof Error) throw a; return { status: "ok", output: a }; });
  room = sharedRoom();
  root = document.body.appendChild(document.createElement("div"));
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((q: string) => (/max-width/.test(q) ? ({ matches: fx.narrow, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } as unknown as MediaQueryList) : real(q)));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove(); vi.restoreAllMocks();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog")) n.remove();
});
const settle = async () => { for (let n = 0; n < 4; n++) await act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); }); };
async function open(entries: Entry<Item>[] = []) {
  room = sharedRoom(entries); fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Weekly sync", kind: "meeting" }} onBack={() => {}} />, root); });
  await settle();
}

const REC = { app: "team.leads", key: "record:lead:a", name: "Leads" }, NEW = { label: "New", value: "New", done: false }, WON = { label: "Won", value: "Won", done: true };
const lead = (o: Partial<RecordCard> = {}): RecordCard => ({ app: REC.app, key: REC.key, appName: "Leads", title: "Acme Ltd", kind: "Lead", dates: [], status: { field: "stage", ...NEW, choices: [NEW, WON] }, ...o });
const seen = (r = lead()): Looked[] => [{ app: r.app, key: r.key, is: "here", record: r }];
const CARD = card("r", { text: "A record in Leads", record: REC });
const el = () => root.querySelector<HTMLElement>('[data-card="r"]') as HTMLElement;
const button = (name: string, at: ParentNode = el()) => [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(name));
beforeEach(() => {
  fx.look.mockReset().mockResolvedValue(seen()); fx.set.mockReset().mockResolvedValue({ ok: true }); fx.openItem.mockReset().mockReturnValue(true); fx.toast.mockReset();
  fx.find.mockReset().mockResolvedValue({ records: [lead()], missed: false });
});

describe("a record on a card", () => {
  it("says its name, what it is and how far, opens in its own app, and follows a teammate's change", async () => {
    await open([CARD]);
    expect(el().querySelector(".card-text")?.textContent).toBe("Acme Ltd");
    expect(el().querySelector(".card-record-under")?.textContent).toBe("Lead · Leads");
    await act(async () => button("Open Acme Ltd in Leads")?.click());
    expect(fx.openItem).toHaveBeenCalledWith({ app: REC.app, key: REC.key });
    fx.look.mockResolvedValue(seen(lead({ title: "Acme Group", status: { field: "stage", ...WON, choices: [] } })));
    fx.heard?.({ app: REC.app, keys: [REC.key] });
    await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
    expect(el().querySelector(".card-text")?.textContent).toBe("Acme Group");
    // Someone who may only look has a status and nothing to press for it.
    expect(el().querySelector(".card-record")?.textContent).toContain("Won");
    expect(button("change the status")).toBeUndefined();
    // The room still holds only which record it is.
    expect(JSON.stringify(room.ids().map((id) => room.value(id)))).not.toContain("Acme");
  });
  it("changes its status from the card", async () => {
    await open([CARD]);
    fx.look.mockResolvedValue(seen(lead({ status: { field: "stage", ...WON, choices: [NEW, WON] } })));
    await act(async () => button("change the status")?.click());
    await act(async () => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]")].find((m) => m.textContent?.includes("Won"))?.click());
    await settle();
    expect(fx.set).toHaveBeenCalledWith({ app: REC.app, key: REC.key, fields: { stage: "Won" }, expect: { stage: "New" } });
    expect(el().textContent).toContain("Now Won");
    expect(button("Undo: Now Won")).toBeTruthy();
  });
  it("shows neither its name nor what it says to a person its app does not show it to", async () => {
    fx.look.mockResolvedValue([{ app: REC.app, key: REC.key, is: "closed" }]);
    await open([CARD]);
    expect(el().querySelector(".card-text")?.textContent).toBe("A record in Leads");
    expect(el().querySelector(".card-record-under")?.textContent).toBe("Not shared with you now");
    expect(button("Open")).toBeUndefined();
    expect(document.body.innerHTML).not.toContain("Acme");
  });
  it("says that a record is gone, that its app is off, and that the team is out of reach", async () => {
    for (const [is, words] of [["gone", "No longer in Leads"], ["noApp", "Leads is off or not installed"], ["away", "Can't be read now"]] as const) {
      fx.look.mockResolvedValue([{ app: REC.app, key: REC.key, is }]);
      await open([CARD]);
      expect(el().querySelector(".card-record-under")?.textContent).toBe(words);
      await act(() => render(null, root));
    }
  });
  it("keeps words somebody wrote, with the record's name under them", async () => {
    await open([card("r", { text: "Ask them about March", record: REC })]);
    expect(el().querySelector(".card-text")?.textContent).toBe("Ask them about March");
    expect(el().querySelector(".card-record-title")?.textContent).toBe("Acme Ltd");
  });
  it("is asked about in no personal session", async () => {
    fx.kind = "personal";
    await open([CARD]);
    expect(fx.look).not.toHaveBeenCalled();
  });
  it("is brought in from Records, by its name, onto a card that does not hold it", async () => {
    await open();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true, cancelable: true })); });
    await settle();
    const sheet = () => document.querySelector<HTMLElement>(".creative-bring-in") as HTMLElement;
    await act(async () => [...sheet().querySelectorAll<HTMLElement>("[role=radio], [role=tab], button")].find((b) => b.textContent === "Records")?.click());
    await settle();
    expect(sheet().textContent).toContain("Each person sees only what the record's own app shows them.");
    expect(sheet().querySelector(".bring-list")?.textContent).toContain("Acme Ltd");
    await act(async () => sheet().querySelector<HTMLInputElement>(".bring-list input")?.click());
    await act(async () => button("Add 1 card", sheet())?.click());
    await settle();
    const [made] = room.ids().map((id) => room.value(id) as Card);
    expect(made).toMatchObject({ text: "A record in Leads", record: REC });
    expect(root.querySelector(".card-text")?.textContent).toBe("Acme Ltd");
  });
});
