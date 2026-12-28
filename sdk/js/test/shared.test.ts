// Shared items (`mini.shared`, CONTRACT § 5 "Shared items").
import { describe, expect, it, vi } from "vitest";
import { DID_MAX, SHARED_KEY_MAX, SHARED_TITLE_MAX, parseSharedInfo, parseSharedItem, parseSharedKey, parseShownItem, sharedKeyOf } from "@mini/types/sharedItem";
import { PICK_TITLE_MAX, parsePickedItem, pickTitle } from "@mini/types/sharedPick";
import { readyMini, tick } from "./harness";

const shows = (fromApp: { type?: string; item?: unknown }[]) => fromApp.filter((m) => m.type === "shared.show").map((m) => m.item);

describe("the checks (shared with the shell)", () => {
  it("takes a key as one clean string, or not at all", () => {
    expect(parseSharedKey("boards/launch.md")).toBe("boards/launch.md");
    for (const bad of ["", " a", "a ", "a\nb", "a\u0000", "a\u2028b", "x".repeat(SHARED_KEY_MAX + 1), 4, null, undefined, {}]) expect(parseSharedKey(bad)).toBeNull();
  });
  it("makes a title one line of plain text, cuts it, and drops other fields", () => {
    expect(parseSharedItem({ key: "b1", title: "  Launch\n plan\u202e ", params: { path: "/etc" } })).toEqual({ key: "b1", title: "Launch plan" });
    // The other marks that turn or hide text, and the blank letters that make a title of nothing.
    expect(parseSharedItem({ key: "b1", title: "La\u061cun\u00adch\u180e" })?.title).toBe("Launch");
    expect(parseSharedItem({ key: "b1", title: "\u3164\u115f\u1160\uffa0\u2800" })).toBeNull();
    expect(parseSharedItem({ key: "b1", title: "é".repeat(400) })?.title).toHaveLength(SHARED_TITLE_MAX);
    for (const bad of [null, "b1", { key: "b1" }, { key: "b1", title: " \n " }, { title: "x" }]) expect(parseSharedItem(bad)).toBeNull();
  });
  it("lets the app say it has its own discussion, with an exact false, and never takes that from a teammate's item", () => {
    const item = { key: "b1", title: "Launch" };
    expect(parseShownItem({ ...item, discussion: false, params: 1 })).toEqual({ ...item, discussion: false });
    for (const discussion of [true, undefined, null, 0, "false"]) expect(parseShownItem({ ...item, discussion })).toEqual(item);
    expect(parseShownItem({ key: "b1", discussion: false })).toBeNull();
    expect(parseSharedItem({ ...item, discussion: false })).toEqual(item);
  });
  it("reads the key only from params that hold nothing else", () => {
    expect(sharedKeyOf({ sharedItem: "b1" })).toBe("b1");
    for (const bad of [{ sharedItem: "b1", path: "/x" }, { sharedItem: 1 }, { path: "/x" }, ["b1"], "b1", null]) expect(sharedKeyOf(bad)).toBeNull();
  });
  it("reads anything wrong in an answer as none", () => {
    expect(parseSharedInfo({ available: true, comments: 3, unread: 9, resolved: true })).toEqual({ available: true, comments: 3, unread: 3, resolved: true });
    expect(parseSharedInfo({ available: "yes", comments: -1, unread: 1.5 })).toEqual({ available: false, comments: 0, unread: 0, resolved: false });
    expect(parseSharedInfo({ available: true, here: 2 }).here).toBe(2);
    for (const here of [0, -1, 1.5, "2", ["Priya"], undefined]) expect(parseSharedInfo({ available: true, here })).not.toHaveProperty("here");
  });
});

describe("mini.shared over the bridge", () => {
  it("says what the view shows once per change, and null for none", async () => {
    const { mini, shell } = await readyMini();
    mini.shared.show({ key: "b1", title: "Launch" });
    mini.shared.show({ key: "b1", title: "Launch" });
    mini.shared.show({ key: "b1", title: "Launch plan" });
    mini.shared.show(null);
    mini.shared.show(null);
    await tick(5);
    expect(shows(shell.fromApp)).toEqual([{ key: "b1", title: "Launch" }, { key: "b1", title: "Launch plan" }, null]);
  });

  it("says that the app draws who is there, and when it stops", async () => {
    const { mini, shell } = await readyMini();
    mini.shared.show({ key: "b1", title: "Launch", ownPresence: true });
    mini.shared.show({ key: "b1", title: "Launch", ownPresence: true });
    mini.shared.show({ key: "b1", title: "Launch", ownPresence: "yes" } as never);
    await tick(5);
    expect(shows(shell.fromApp)).toEqual([{ key: "b1", title: "Launch", ownPresence: true }, { key: "b1", title: "Launch" }]);
  });

  it("says again when only the discussion changed", async () => {
    const { mini, shell } = await readyMini();
    const item = { key: "b1", title: "Launch" };
    mini.shared.show({ ...item, discussion: false });
    mini.shared.show({ ...item, discussion: false });
    mini.shared.show(item);
    await tick(5);
    expect(shows(shell.fromApp)).toEqual([{ ...item, discussion: false }, item]);
  });

  it("an item it cannot name is none, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { mini, shell } = await readyMini();
    mini.shared.show({ key: "b1", title: "Launch" });
    mini.shared.show({ key: "x".repeat(200), title: "Too long" });
    await tick(5);
    expect(shows(shell.fromApp)).toEqual([{ key: "b1", title: "Launch" }, null]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("opens another app's item by its key alone", async () => {
    const { mini, shell } = await readyMini();
    const context = { account: "acc", org: "org", workspace: "acc/ws" };
    expect(mini.shared.openItem({ app: "dev.mini.canvas", key: "launch", context })).toBe(true);
    expect(mini.shared.openItem({ app: "dev.mini.canvas", key: "a\nb" })).toBe(false);
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "shared.open")).toEqual([expect.objectContaining({ app: "dev.mini.canvas", key: "launch", context })]);
  });

  it("says that the person changed the item on show, in a few clean words or none, and nothing without an item", async () => {
    const { mini, shell } = await readyMini();
    mini.shared.did("added a task");
    mini.shared.show({ key: "b1", title: "Launch" });
    mini.shared.did("added 3\n tasks.");
    mini.shared.did();
    mini.shared.did("x".repeat(200));
    mini.shared.did(4 as never);
    mini.shared.show(null);
    mini.shared.did("closed it");
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "shared.did").map((m) => m.words)).toEqual(["added 3 tasks", undefined, "x".repeat(DID_MAX), undefined]);
  });

  it("says that the person changed an item it names, whatever is on show, and nothing when that is no item", async () => {
    const { mini, shell } = await readyMini();
    mini.shared.did("took it", { key: "c1", title: " Camera ", scope: "x" } as never);
    mini.shared.show({ key: "b1", title: "Launch" });
    mini.shared.did("brought it back", { key: "c1", title: "Camera" });
    for (const bad of [null, { key: "", title: "Camera" }, { key: "c1" }]) mini.shared.did("took it", bad as never);
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "shared.did").map(({ words, item }) => ({ words, item }))).toEqual([
      { words: "took it", item: { key: "c1", title: "Camera" } }, { words: "brought it back", item: { key: "c1", title: "Camera" } },
    ]);
    expect(shell.fromApp.filter((m) => m.type === "shared.show").map((m) => m.item)).toEqual([{ key: "b1", title: "Launch" }]);
  });

  it("says which item the person took back, by its key alone, and nothing for what is no key", async () => {
    const { mini, shell } = await readyMini();
    mini.shared.show({ key: "b1", title: "Launch" });
    mini.shared.gone("b1");
    for (const bad of ["", "a\nb", "x".repeat(2000), null, { key: "b1" }]) mini.shared.gone(bad as never);
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "shared.gone").map(({ mini: _, type, ...rest }) => ({ type, ...rest }))).toEqual([{ type: "shared.gone", key: "b1" }]);
  });

  it("asks only once Mini said there is a team, and forgets that with the item", async () => {
    const { mini, shell } = await readyMini();
    const heard: number[] = [];
    mini.shared.onInfo((i) => heard.push(i.comments));
    mini.shared.show({ key: "b1", title: "Launch" });
    mini.shared.discuss();
    shell.send({ type: "shared.info", key: "other", available: true, comments: 7, unread: 0, resolved: false });
    shell.send({ type: "shared.info", key: "b1", available: true, comments: 2, unread: 1, resolved: false });
    await tick(5);
    expect(mini.shared.info()).toEqual({ available: true, comments: 2, unread: 1, resolved: false });
    shell.send({ type: "shared.info", key: "b1", available: true, comments: 2, unread: 1, resolved: false, here: 3 });
    await tick(5);
    expect(mini.shared.info().here).toBe(3);
    mini.shared.discuss();
    mini.shared.handOver();
    mini.shared.show({ key: "b2", title: "Budget" });
    mini.shared.discuss();
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "shared.ask").map((m) => m.act)).toEqual(["discuss", "handOver"]);
    expect(heard).toEqual([0, 2, 2, 0]);
    expect(mini.shared.info()).not.toHaveProperty("here");
  });

  it("gives a teammate's key to onOpen and to nobody else", async () => {
    const { mini, shell } = await readyMini();
    const opened: string[] = [], others: unknown[] = [];
    mini.on("params", (p: unknown) => { others.push(p); });
    mini.on("command", (c: unknown) => { others.push(c); });
    mini.shared.onOpen((key) => { opened.push(key); });
    shell.send({ type: "command", name: "view.params", id: "o1", args: { params: { sharedItem: "b1" } } });
    await tick(20);
    expect(opened).toEqual(["b1"]);
    expect(others).toEqual([]);
    expect(shell.fromApp.find((m) => m.type === "commandResult" && m.re === "o1")?.output).toEqual({ received: true, applied: true });
    // Params of the app's own still go where they always did.
    shell.send({ type: "command", name: "view.params", id: "o2", args: { params: { boardId: "b9" } } });
    await tick(20);
    expect(others).toHaveLength(2);
  });

  it("keeps the newest key until the app listens", async () => {
    const { mini, shell } = await readyMini();
    for (const key of ["b1", "b2"]) shell.send({ type: "command", name: "view.params", args: { params: { sharedItem: key } } });
    await tick(5);
    const opened: string[] = [];
    mini.shared.onOpen((key) => { opened.push(key); });
    await tick(5);
    expect(opened).toEqual(["b2"]);
  });
});

describe("choosing one of the team's items", () => {
  const item = { link: "mini://open?app=dev.mini.canvas&item=a&ws=ws", title: "Launch plan", app: "Canvas" };

  it("asks the shell with the app's words, and gives the chosen item and nothing beside it", async () => {
    const { mini, shell } = await readyMini();
    const chosen = mini.shared.pick({ title: "Link a team item" });
    await tick(5);
    const ask = shell.fromApp.find((m) => m.type === "shared.pick");
    expect(ask).toMatchObject({ title: "Link a team item" });
    shell.send({ type: "shared.picked", re: ask?.id, item: { ...item, others: ["Budget"] } });
    expect(await chosen).toEqual(item);
  });

  it("is null when nothing was chosen, and never rejects", async () => {
    const { mini, shell } = await readyMini();
    const chosen = mini.shared.pick();
    await tick(5);
    const ask = shell.fromApp.find((m) => m.type === "shared.pick");
    expect(ask).not.toHaveProperty("title");
    shell.send({ type: "shared.picked", re: ask?.id, item: null });
    expect(await chosen).toBeNull();
  });

  it("reads the words and the answer strictly", () => {
    expect(pickTitle(" Link\n it ")).toBe("Link it");
    expect(pickTitle("x".repeat(200))).toHaveLength(PICK_TITLE_MAX);
    for (const none of [undefined, 4, "", " \n "]) expect(pickTitle(none)).toBeUndefined();
    for (const bad of [null, "x", {}, { ...item, link: "https://a.example" }, { ...item, link: 4 }, { ...item, title: "" }, { ...item, app: undefined }]) expect(parsePickedItem(bad)).toBeNull();
  });
});

describe("records of made apps, for a card", () => {
  const ref = { app: "dev.mini.made-crm", key: "record:leads:r1" };
  const record = {
    ...ref, appName: "Sales", title: "Acme", kind: "Lead", dates: [{ label: "Call", day: "2026-12-30", time: "09:30" }],
    status: { field: "status", value: "New", label: "New", done: false, choices: [{ label: "New", value: "New", done: false }, { label: "Won", value: "Won", done: true }] },
  };

  it("asks how they are, and keeps of the answer only what a card shows", async () => {
    const { mini, shell } = await readyMini(), looked = mini.shared.look([ref]);
    await tick(5);
    const ask = shell.fromApp.find((m) => m.type === "shared.look");
    expect(ask).toMatchObject({ items: [ref] });
    shell.send({ type: "shared.looked", re: ask?.id, looked: [{ ...ref, is: "here", record: { ...record, notes: "Budget is 40" } }, { ...ref, is: "soon" }, { app: "x", key: "y", is: "gone" }] });
    expect(await looked).toEqual([{ ...ref, is: "here", record }]);
  });

  it("asks nothing for none, and says null when Mini refuses", async () => {
    const { mini, shell } = await readyMini();
    expect(await mini.shared.look([])).toEqual([]);
    expect(shell.fromApp.some((m) => m.type === "shared.look")).toBe(false);
    const looked = mini.shared.look([ref]), found = mini.shared.find({ query: "acme" });
    await tick(5);
    shell.send({ type: "shared.looked", re: shell.fromApp.find((m) => m.type === "shared.look")?.id, looked: null });
    shell.send({ type: "shared.found", re: shell.fromApp.find((m) => m.type === "shared.find")?.id, found: null });
    expect([await looked, await found]).toEqual([null, null]);
  });

  it("finds them by words, and hears when one was changed until it stops", async () => {
    const { mini, shell } = await readyMini(), found = mini.shared.find({ query: "ac", limit: 5 }), heard: unknown[] = [], stop = mini.shared.onRecords((c) => { heard.push(c); });
    await tick(5);
    const ask = shell.fromApp.find((m) => m.type === "shared.find");
    expect(ask).toMatchObject({ query: "ac", limit: 5 });
    shell.send({ type: "shared.found", re: ask?.id, found: { records: [record, { ...record, title: "" }], missed: true } });
    expect(await found).toEqual({ records: [record], missed: true });
    shell.send({ type: "shared.changed", app: ref.app, keys: [ref.key, 4] });
    shell.send({ type: "shared.changed" });
    await tick(5);
    stop();
    shell.send({ type: "shared.changed" });
    await tick(5);
    expect(heard).toEqual([{ app: ref.app, keys: [ref.key] }, {}]);
  });
});
