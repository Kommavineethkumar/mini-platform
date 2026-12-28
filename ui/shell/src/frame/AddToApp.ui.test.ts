// @vitest-environment happy-dom
// "Add to an app" in the shell against a small stand-in for the Portal and for one app of the person's own: what is offered to whom, where
// a new record goes and what the person is told of it, and what is refused. The rooms are kept per app, with who wrote each entry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { MadeField } from "@mini/sdk/madeRecords";
import { addSheet, closeAdd, mayAddHere, openAdd, placesHere, wantPlaces, placesNow, wireAdd } from "../state/addOpen";
import { keptByTeam } from "../state/addPlaces";
import { launcherChanges } from "../state/launcherUndo";
import type { SharedTable } from "../state/madeRecords";
import { readAnew } from "../state/sameRead";
import { apps, contexts, eventTaps, status, toasts } from "../state/store";
import { AddToAppDialog } from "./AddToAppDialog";
import { addShared } from "./palette/nowNew";
import { madePaletteCommands, runMadeCommand } from "./madeCommands";
import { runMakePayload } from "./palette/makeRun";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
type Op = { op: string; id: string; value?: unknown; ifSeq?: number };
const APP = "local.equipment", KEY = "equip1", OWN = "local.books";
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, seq: 0, me: "u_asha", down: false, lost: false, closed: [] as string[], barred: [] as string[], tables: [] as unknown[], can: null as string | null, asked: [] as string[] }));
const books = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], says: null as string | null, calls: [] as { action: string; input: Record<string, unknown> }[] }));
vi.mock("../state/madeRecords", async (orig) => ({ ...(await orig<typeof import("../state/madeRecords")>()), sharedTables: async () => portal.tables, recordAt: async () => null }));
vi.mock("../state/usage", async (orig) => ({ ...(await orig<typeof import("../state/usage")>()), recordAction: () => undefined }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    await Promise.resolve();
    portal.asked.push(path);
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    const url = new URL(path, "http://x"), ws = url.pathname.split("/").at(-2) === "ops" ? "" : decodeURIComponent(url.pathname.replace(/\/ops$/, "").split("/").at(-2) ?? "");
    const name = `${ws.split("/").at(-1)}:${url.searchParams.get("app_id")}/${url.pathname.replace(/\/ops$/, "").split("/").at(-1)}`, room = portal.rooms[name] ?? {};
    portal.rooms[name] = room;
    if (portal.closed.some((c) => name.includes(c))) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room), ...(portal.can ? { made: { can: portal.can } } : {}) };
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (portal.barred.some((b) => name.includes(b))) { rejected.push({ i, code: "not_yours" }); return; }
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      if (op.op === "set") room[op.id] = { value: op.value, seq: ++portal.seq, by: portal.me, at: Date.now() }; else { portal.seq++; delete room[op.id]; }
      applied.push({ i, seq: portal.seq });
    });
    if (portal.lost) { portal.lost = false; throw new m.HostError(502, { code: "upstream_error", message: "lost" } as never); }
    return { applied, rejected };
  };
  const times = { createdAt: { type: "integer" }, updatedAt: { type: "integer" } };
  const actions = async () => [
    { id: "books.books.list.v1", appId: "local.books", appName: "Books", title: "List books", sideEffect: "none", input: { type: "object", properties: {} }, output: { "x-record": { one: "Book", many: "Books", title: "title", fields: { title: "text", pages: "number" } }, properties: { items: { items: { properties: times } } } } },
    { id: "books.books.add.v1", appId: "local.books", appName: "Books", title: "Add a book", sideEffect: "local", input: { type: "object", properties: { title: { type: "string" }, pages: { type: "number" } }, required: ["title"] } },
    { id: "books.launcher.undo.v1", appId: "local.books", appName: "Books", title: "Undo", sideEffect: "local", input: { type: "object" } },
  ];
  const invoke = async (r: { action: string; input: Record<string, unknown> }) => {
    books.calls.push(r);
    if (r.action === "books.launcher.undo.v1") { books.rows = books.rows.filter((b) => b.id !== r.input.id); return { status: "ok", output: {} }; }
    if (books.says) return { status: "denied", error: { code: "denied", message: books.says } };
    const item = { ...r.input, id: `b${books.rows.length + 1}` };
    books.rows.push(item);
    return { status: "ok", output: { item, message: `Added ${String(r.input.title)} to Books.`, undo: { action: "books.launcher.undo.v1", input: { table: "books", id: item.id }, title: "Take it out again" } } };
  };
  return { ...m, req, api: { ...m.api, iconUrl: () => "", portal: async () => ({}), actions, invoke } };
});

const f = (name: string, type: MadeField["type"], more: Partial<MadeField> = {}): MadeField => ({ name, words: name.replace(/([A-Z])/g, " $1").toLowerCase(), type, ...more });
const table = (name: string, one: string, fields: MadeField[], more: Partial<SharedTable> = {}): SharedTable => ({ appId: APP, app: "Equipment", team: KEY, table: name, one, many: `${one}s`, title: must(fields[0]).name, list: `equipment.${name}.list.v1`, fields, ...more });
const LOANS = table("loans", "loan", [f("item", "text"), f("borrower", "text"), f("back", "date"), f("deposit", "number"), f("paid", "yesno"), f("piece", "link", { to: "piece" }), f("notes", "long"), f("status", "choice", { options: ["Out", "Back"] })], { required: ["borrower"] });
const PIECES = table("pieces", "piece", [f("name", "text")]);
/** Its name is a record of another app, which only the app's own page can pick. */
const CHECKS = table("checks", "check", [f("what", "text", { fixed: true })]);
const NAMES: Record<string, string> = { u_asha: "Asha", u_priya: "Priya" };
const room = (what: string, ws = "ws") => portal.rooms[`${ws}:${APP}/${KEY}.${what}`] ?? {};
const put = (what: string, id: string, value: unknown, by: string, ws = "ws") => { portal.rooms[`${ws}:${APP}/${KEY}.${what}`] = { ...room(what, ws), [id]: { value, seq: ++portal.seq, by, at: Date.now() } }; };
const shared = (on: boolean, ws = "ws") => put("sharing", "sharing", { on, at: 1, by: { id: "u_asha", name: "Asha" } }, "u_asha", ws);

let root: HTMLElement;
const flush = (ms = 6) => act(async () => { for (let n = 0; n < 5; n++) { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); } });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog], dialog");
const words = () => dialog()?.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name) as HTMLElement | undefined;
const rows = () => [...document.querySelectorAll<HTMLElement>(".mf-list li")].map((r) => r.textContent);
const row = (name: string) => [...document.querySelectorAll<HTMLElement>(".mf-list button")].find((b) => b.textContent?.startsWith(name));
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); }); await flush(); };
const input = (label: string) => must(document.getElementById(must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))).htmlFor)) as HTMLInputElement;
const type = async (label: string, v: string) => { const el = input(label); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const pressToast = async (which: "onAction" | "second" = "onAction") => { const t = must(toasts.value.at(-1)); await act(async () => { if (which === "second") t.second?.run(); else t.onAction?.(); }); await flush(); };
const workspace = (id: string, name: string, role: string) => ({ id: `acc/${id}`, name, role, projects: [] });
const at = async (who: string, o: { role?: string; ws?: string; own?: boolean; only?: string[] } = {}) => {
  await act(async () => { closeAdd(); });
  portal.me = who; readAnew(); toasts.value = []; placesHere.value = null;
  await act(async () => {
    apps.value = [{ id: APP, enabled: true, manifest: { id: APP, name: "Equipment", views: [] } }, { id: OWN, enabled: true, manifest: { id: OWN, name: "Books", views: [] } }].filter((a) => !o.only || o.only.includes(a.id)) as never;
    contexts.value = {
      active: o.own ? { workspace: "home" } : { account: "acc", org: "org", workspace: `acc/${o.ws ?? "ws"}` }, local: [{ id: "home", name: "Home" }],
      accounts: [{ id: "acc", status: "online", user: { id: who, name: NAMES[who] ?? who }, orgs: [{ id: "org", name: "Acme", role: o.role === "guest" ? "guest" : "member", workspaces: [workspace("ws", "Studio", o.role ?? "member"), workspace("shop", "Shop", o.role ?? "member")] }] }],
    } as never;
  });
  await act(async () => { for (const tap of eventTaps) tap({ type: "apps.changed" } as never); });
  await flush();
};
const open = async (how: Parameters<typeof openAdd>[0] = {}) => { await act(async () => { openAdd(how); }); await flush(); };
const loans = (ws?: string) => Object.values(room("t-loans", ws)).map((e) => e.value as Record<string, unknown>);

wireAdd();
beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { rooms: {}, seq: 0, down: false, lost: false, closed: [], barred: [], tables: [LOANS, PIECES, CHECKS], can: null, asked: [] });
  Object.assign(books, { rows: [], says: null, calls: [] });
  localStorage.clear(); launcherChanges.value = []; status.value = "online" as never;
  shared(true); shared(true, "shop");
  await act(async () => { render(h(AddToAppDialog, {}), root); });
});
afterEach(async () => { await act(async () => { closeAdd(); render(null, root); }); root.remove(); });

describe("what the app says of its fields", () => {
  const ITEMS = table("items", "item", [f("name", "text"), f("code", "text", { unique: true }), f("rating", "number"), f("stage", "choice", { options: ["New", "Checked"] }), f("total", "number", { fixed: true }), f("a", "text"), f("b", "text"), f("c", "text"), f("copies", "number")], { required: ["name"], says: { rating: { checks: [{ op: ">=", to: { number: 1 } }, { op: "<=", to: { number: 5 } }], start: 3 }, stage: { start: "Checked" }, copies: { start: 2 } } });
  const items = () => Object.values(room("t-items")).map((e) => e.value as Record<string, unknown>);
  it("shows a limit and holds to it, starts a record as the app does, and does not ask for what the app works out", async () => {
    portal.tables = [ITEMS]; await at("u_asha"); await open({ app: APP, table: "items", name: "Lamp" });
    expect(words()).toContain("Rating, 1 to 5"); expect(words()).not.toContain("Total");
    await type("Rating", "9"); await click(button("Add to Equipment"));
    expect(words()).toContain("The rating must be from 1 to 5."); expect(items()).toEqual([]);
    await type("Rating", "4"); await click(button("Add to Equipment"));
    expect(items()).toMatchObject([{ name: "Lamp", rating: 4, stage: "Checked", copies: 2 }]);
    await open({ app: APP, table: "items", name: "Vase" });
    expect(input("Rating").value).toBe("3"); await type("Rating", ""); await click(button("Add to Equipment"));
    expect(items().find((i) => i.name === "Vase")).toMatchObject({ rating: null, copies: 2 });
  });
  it("adds no second record with a value that no two may have, and keeps what was typed", async () => {
    portal.tables = [ITEMS]; put("t-items", "x", { name: "Desk", code: "AB-1" }, "u_priya"); await at("u_asha"); await open({ app: APP, table: "items", name: "Lamp" });
    await type("Code", "ab-1"); await click(button("Add to Equipment"));
    expect(words()).toContain("There is already an item with the code “ab-1”: Desk."); expect(items()).toHaveLength(1);
    await type("Code", "ab-2"); await click(button("Add to Equipment"));
    expect(items()).toHaveLength(2);
  });
});

describe("where something can be added", () => {
  it("lists the lists a member may add to, with the app and who sees it, and none that only the app can fill", async () => {
    await at("u_asha"); await open();
    expect(rows()).toEqual(["Add a bookIn Books, only you see it", "Add a loanIn Equipment, shared with Studio", "Add a pieceIn Equipment, shared with Studio"]);
  });
  it.each([["a viewer", { role: "viewer" }, null], ["a guest", { role: "guest" }, null], ["somebody who may only look in the app", {}, "view"], ["somebody who may comment", {}, "comment"]] as const)("offers %s only what is their own", async (_who, o, can) => {
    portal.can = can; await at("u_priya", o); await open();
    expect(rows()).toEqual(["Add a bookIn Books, only you see it"]);
  });
  it("offers somebody who may add, and nobody an app that is closed to them", async () => {
    portal.can = "add"; await at("u_priya"); await open();
    expect(rows()).toHaveLength(3);
    portal.closed = [`${KEY}.sharing`]; await at("u_priya"); await open();
    expect(rows()).toEqual(["Add a bookIn Books, only you see it"]);
    expect(words()).not.toContain("Equipment");
  });
  it("says that a list is the person's own where the app does not share it, and in a personal workspace", async () => {
    shared(false); await at("u_asha"); await open();
    expect(rows()).toContain("Add a loanIn Equipment, only you see it");
    await at("u_asha", { own: true }); portal.asked = []; await open();
    expect(rows()).toContain("Add a loanIn Equipment, only you see it");
    expect(portal.asked).toEqual([]);
  });
  it("says so when the team cannot be reached, and reads again", async () => {
    portal.down = true; await at("u_asha"); await open();
    expect(words()).toContain("Some apps could not be reached");
    portal.down = false; await click(button("Try again"));
    expect(rows()).toHaveLength(3);
    expect(words()).not.toContain("could not be reached");
  });
  it("says when there is nowhere, and offers no way in then", async () => {
    portal.can = "view"; await at("u_priya", { only: [APP] }); await act(wantPlaces); await open();
    expect(words()).toContain("Nowhere to add yet");
    expect(mayAddHere.value).toBe(false);
    expect(madePaletteCommands().map((c) => c.title)).toEqual(["Made in Studio"]);
  });
  it("hears that a team shares or stops sharing", async () => {
    await at("u_asha"); await open(); shared(false); readAnew();
    await act(async () => { for (const tap of eventTaps) tap({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { app: APP, id: `${APP}/${KEY}.sharing` } } as never); }); await flush();
    expect(rows()).toContain("Add a loanIn Equipment, only you see it");
  });
});

describe("adding to a list the workspace keeps", () => {
  const fill = async () => { await at("u_priya"); await open({ app: APP, table: "loans", name: "Projector" }); };
  it("says the app and the workspace, writes the record as the person, and leaves the app closed", async () => {
    await fill();
    expect(words()).toContain("Goes to Equipment in Studio. Everyone who can see the loans there sees it, with your name.");
    expect(input("Item").value).toBe("Projector");
    expect(document.activeElement).toBe(input("Borrower"));
    await type("Borrower", "Sam"); await click(button("Add to Equipment"));
    expect(loans()).toEqual([expect.objectContaining({ item: "Projector", borrower: "Sam", back: null, status: "Out", addedBy: "Priya", addedById: "u_priya" })]);
    expect(loans("shop")).toEqual([]);
    expect(dialog()).toBeNull();
    expect(toasts.value.at(-1)).toMatchObject({ text: "Added “Projector” to Equipment in Studio.", action: "Undo" });
    expect(books.calls).toEqual([]);
  });
  it("goes to the workspace in front, and closes when another one comes to the front", async () => {
    await at("u_priya", { ws: "shop" }); await open({ app: APP, table: "pieces" });
    expect(words()).toContain("in Shop"); await type("Name", "Tripod"); await click(button("Add to Equipment"));
    expect(Object.values(room("t-pieces", "shop"))).toHaveLength(1); expect(room("t-pieces")).toEqual({});
    await open(); expect(dialog()).toBeTruthy();
    await at("u_priya", { ws: "ws" }); expect(addSheet.value).toBeNull();
  });
  it("adds it with Return from a line of text, and only once while the key is held", async () => {
    await fill(); await type("Borrower", "Sam");
    const press = (repeat: boolean) => act(async () => { input("Borrower").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat })); });
    await press(true); await flush(); expect(loans()).toEqual([]);
    await press(false); await flush(); expect(loans()).toHaveLength(1);
  });
  it("says which moment a time in it is, for a teammate whose clock is elsewhere", async () => {
    portal.tables = [{ ...LOANS, fields: LOANS.fields.map((x) => (x.name === "back" ? { ...x, type: "datetime" } : x)) }];
    await fill(); await type("Borrower", "Sam"); if (button("More to fill in")) await click(button("More to fill in"));
    await type("Back", "2026-03-31T10:00"); await click(button("Add to Equipment"));
    expect(loans()[0]).toMatchObject({ back: "2026-03-31T10:00", "~at:back": expect.stringMatching(/^2026-03-31T10:00[+-]\d\d:\d\d$/) });
  });
  it("asks for what every record needs, and for the rest only when it is wanted", async () => {
    await at("u_priya"); await open({ app: APP, table: "loans" });
    expect(words()).not.toContain("Status"); await click(button("Add to Equipment"));
    expect(loans()).toEqual([]); expect(document.activeElement).toBe(input("Item"));
    await click(button("More to fill in")); expect(words()).toContain("Status"); expect(words()).toContain("Notes");
    expect(button("More to fill in")).toBeUndefined();
  });
  it("adds one record when the answer was lost, and keeps what was typed while the team is away", async () => {
    await fill(); await type("Borrower", "Sam"); portal.down = true; await click(button("Add to Equipment"));
    expect(words()).toContain("nothing was added yet"); expect(input("Borrower").value).toBe("Sam");
    portal.down = false; portal.lost = true; await click(button("Try again")); expect(words()).toContain("could not reach your team");
    await click(button("Try again"));
    expect(loans()).toHaveLength(1); expect(dialog()).toBeNull();
  });
  it("says why when the Portal refuses it, and when the app stopped sharing meanwhile", async () => {
    await fill(); await type("Borrower", "Sam"); portal.barred = ["t-loans"]; await click(button("Add to Equipment"));
    expect(words()).toContain("In Equipment, you can't add loans. Whoever manages the app says who can.");
    portal.barred = []; shared(false); readAnew(); await click(button("Add to Equipment"));
    expect(words()).toContain("does not share its loans any more"); expect(loans()).toEqual([]);
  });
  it("tells somebody who may not add so, when they come from the app's own row", async () => {
    portal.can = "view"; await at("u_priya"); await open({ app: APP, table: "loans" });
    expect(words()).toContain("You can't add to this list in Studio"); expect(button("Add to Equipment")).toBeUndefined();
    await click(button("See where you can add")); expect(rows()).toEqual(["Add a bookIn Books, only you see it"]);
  });
  it("picks a linked record by its name", async () => {
    put("t-pieces", "p1", { name: "Tripod" }, "u_asha"); await fill();
    await flush(20);
    const pick = input("Piece") as unknown as HTMLSelectElement;
    expect(pick.textContent).toContain("Tripod");
  });
});

describe("adding to a list of the person's own", () => {
  it("goes through the app's own action, says that only they see it, and has Undo", async () => {
    await at("u_asha"); await open(); await click(row("Add a book"));
    expect(words()).toContain("Goes to Books in Studio. Only you see it.");
    await type("Title", "Emma"); await type("Pages", "480"); await click(button("Add to Books"));
    expect(books.calls).toEqual([{ action: "books.books.add.v1", input: { title: "Emma", pages: 480 } }]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Added Emma to Books.", action: "Undo" });
    await pressToast(); expect(books.rows).toEqual([]);
  });
  it("keeps what was typed when the app says no", async () => {
    books.says = "This app can keep 5 books. Remove some first."; await at("u_asha", { own: true }); await open({ app: OWN, table: "books", name: "Emma" });
    await click(button("Add to Books"));
    expect(words()).toContain("This app can keep 5 books."); expect(input("Title").value).toBe("Emma");
  });
});

describe("the ways in", () => {
  it("the command bar offers it where there is somewhere to add", async () => {
    await at("u_asha"); expect(mayAddHere.value).toBe(true);
    expect(madePaletteCommands().map((c) => c.title)).toEqual(["Made in Studio", "Add to an app…"]);
    await act(async () => { expect(runMadeCommand("made.add")).toBe(true); }); await flush();
    expect(rows()).toHaveLength(3);
  });
  it("offers it to a viewer only while there is a list of their own", async () => {
    await at("u_priya", { role: "viewer", only: [APP] }); expect(mayAddHere.value).toBe(false);
    shared(false); await at("u_priya", { role: "viewer", only: [APP] }); expect(mayAddHere.value).toBe(true);
    await open(); expect(rows()).toEqual(["Add a loanIn Equipment, only you see it", "Add a pieceIn Equipment, only you see it"]);
  });
  it("the app's own row opens it only where the workspace keeps the list", async () => {
    await at("u_asha"); const close = vi.fn(), send = vi.fn();
    expect(await keptByTeam(APP, "loans")).toBe(true); expect(await keptByTeam(OWN, "books")).toBe(false);
    // Only the app can name one of these: the launcher's own form is left to do it.
    expect(await keptByTeam(APP, "checks")).toBe(false);
    expect(await addShared({ appId: OWN, table: "books", name: "", close, send })).toBe(false); expect(close).not.toHaveBeenCalled();
    expect(await addShared({ appId: APP, table: "loans", name: "Projector", close, send })).toBe(true);
    expect(send).toHaveBeenCalledWith({ kind: "make", make: "record", appId: APP, table: "loans", name: "Projector" });
    shared(false); readAnew(); expect(await keptByTeam(APP, "loans")).toBe(false);
  });
  it("what the floating launcher sends opens the form here", async () => {
    await at("u_asha"); await act(async () => { runMakePayload({ make: "record", appId: APP, table: "loans", name: "Projector" }); }); await flush();
    expect(input("Item").value).toBe("Projector");
    await act(async () => { closeAdd(); runMakePayload({ make: "record", appId: APP, table: 4 }); }); await flush();
    expect(addSheet.value).toBeNull();
  });
  it("keeps nothing of one workspace for another", async () => {
    await at("u_asha"); await act(wantPlaces); expect(placesNow()?.places).toHaveLength(3);
    portal.can = "view"; await at("u_asha", { ws: "shop" }); expect(placesNow()?.places ?? []).not.toHaveLength(3);
  });
});
