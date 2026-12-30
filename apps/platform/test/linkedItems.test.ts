// Links between items of different apps: who may use them, what is kept, and what is said of an item that cannot be shown.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { linkedItems, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { WorkerCtx } from "@mini/sdk/worker";
import { LINKED_GONE, LINKS_APP } from "@mini/types/linkedItem";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Actor = { kind: string; appId?: string };
type Handler = (input: unknown, c: WorkerCtx) => Promise<any>;
const handlers = worker as unknown as Record<string, Handler>;
const PERSON: Actor = { kind: "user" }, AGENT: Actor = { kind: "agent", appId: "dev.mini.agent" };
const BILLS = "dev.mini.bills", NOTES = "dev.mini.notes", SCHEDULE = "dev.mini.schedule";

let kv: Map<string, unknown>, items: Record<string, (LinkedItem & { onlyPerson?: true })[]>, asked: { action: string; input: any }[], silent: Set<string>, races: number;
beforeEach(() => {
  kv = new Map(); asked = []; silent = new Set(); races = 0;
  items = {
    [BILLS]: [{ key: "mine:b1", title: "Rent", kind: "Bill", detail: "Next payment in 3 days" }, { key: "mine:b2", title: "Music", kind: "Bill" }],
    [NOTES]: [{ key: "mine:n1", title: "Rent notes", kind: "Note" }, { key: "t1", title: "Team rent plan", kind: "Note", detail: "Team notes" }],
    [SCHEDULE]: [{ key: "mine:e1", title: "Pay the rent", kind: "Event", onlyPerson: true }],
  };
});
/** What the host does: an assistant stays one in the apps it reaches through this one, and the person's call comes from this app. */
function as(actor: Actor, o: { task?: string; context?: object } = {}): WorkerCtx {
  const task = o.task ?? (actor.kind === "agent" ? "run_1" : undefined);
  const inner: Actor = actor.kind === "agent" || actor.kind === "external" ? actor : { kind: "app", appId: LINKS_APP };
  const catalog = Object.keys(items).map((appId) => ({ appId, appName: appId.split(".")[2]?.replace(/^./, (c) => c.toUpperCase()), id: `${appId.split(".")[2]}.linked.items.v1`, sideEffect: "none", handler: "worker" }));
  return {
    actor, task, context: o.context ?? { workspace: "local:me" }, settings: {}, log: () => {},
    async invoke(action: string, input: any) {
      asked.push({ action, input });
      const app = `dev.mini.${action.split(".")[0]}`;
      if (silent.has(app)) throw Object.assign(new Error("worker stopped"), { code: "worker_error" });
      const who = whoAsksLinked(inner, task);
      return linkedItems(input, (items[app] ?? []).filter((i) => who === "person" || !i.onlyPerson));
    },
    async cap(capability: string, op: string, args: any = {}) {
      if (capability === "actions.invoke") return { actions: catalog };
      if (op === "get") return { value: kv.get(args.key) ?? null };
      if (op === "getMany") return { values: Object.fromEntries(args.keys.filter((k: string) => kv.has(k)).map((k: string) => [k, structuredClone(kv.get(k))])) };
      if (op === "compareExchangeMany") {
        if (races > 0) { races--; return { swapped: false }; }
        for (const [k, c] of Object.entries<any>(args.checks)) if (c.present !== kv.has(k) || (c.present && JSON.stringify(c.value) !== JSON.stringify(kv.get(k)))) return { swapped: false };
        for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v));
        return { swapped: true };
      }
      throw new Error(`unexpected ${capability}/${op}`);
    },
  } as unknown as WorkerCtx;
}
const run = (id: string, input: unknown, c = as(PERSON)) => (handlers[id] as Handler)(input, c);
const link = (input: unknown, c?: WorkerCtx) => run("platform.items.link.v1", input, c);
const linked = (input: unknown, c?: WorkerCtx) => run("platform.items.linked.v1", input, c);
const refused = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x) => x); expect(e).toBeTruthy(); return e as Error & { code: string }; };
const RENT = { app: BILLS, id: "b1" };

describe("linking a bill to its note and its event", () => {
  it("links them by the ids their own apps gave, and each leads to the other", async () => {
    const r = await link({ item: RENT, to: [{ app: "Notes", id: "n1" }, { app: "schedule", id: "e1" }] });
    expect(r.message).toBe("Linked “Rent” to “Rent notes” and “Pay the rent”.");
    expect(r.already).toBe(0);
    const from = await linked(RENT);
    expect(from.item).toMatchObject({ title: "Rent", kind: "Bill", appName: "Bills", link: "mini://open?app=dev.mini.bills&item=mine%3Ab1" });
    expect(from.linked.map((x: any) => [x.title, x.kind, x.there])).toEqual([["Rent notes", "Note", true], ["Pay the rent", "Event", true]]);
    // Followed by the link it was given, the other way.
    const back = await linked({ link: from.linked[0].link });
    expect(back.linked.map((x: { title: string; key: string; there: boolean }) => x.title)).toEqual(["Rent"]);
  });
  it("keeps apps, keys and a time, and no name", async () => {
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    expect(JSON.stringify([...kv])).not.toMatch(/Rent/);
    expect((kv.get("linked-items") as any).pairs).toEqual([[expect.any(String), BILLS, "mine:b1", NOTES, "mine:n1", expect.any(Number)]]);
  });
  it("a link that cannot be read stays with the others, and links that cannot be read are left alone", async () => {
    const odd = { from: [BILLS, "mine:b2"], to: [NOTES, "mine:n1"] }, newer = { v: 2, links: [odd] };
    kv.set("linked-items", { v: 1, pairs: [odd] });
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    expect((kv.get("linked-items") as { pairs: unknown[] }).pairs).toEqual([expect.arrayContaining([BILLS, "mine:b1"]), odd]);
    kv.set("linked-items", newer);
    await expect(link({ item: RENT, to: [{ app: NOTES, id: "n1" }] })).rejects.toThrow("could not be read. Nothing was changed");
    expect(kv.get("linked-items")).toEqual(newer);
  });
  it("links twice without a second link, whichever end it starts from", async () => {
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    const again = await link({ item: { app: NOTES, id: "n1" }, to: [RENT, RENT] });
    expect(again).toMatchObject({ already: 1, message: "“Rent notes” was linked to “Rent” already." });
    expect(again.undo).toBeUndefined();
    expect((await linked(RENT)).linked).toHaveLength(1);
  });
  it("takes a link away, and its undo puts it back", async () => {
    const made = await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    const gone = await run(made.undo.action, made.undo.input);
    expect(gone.removed).toBe(1);
    expect((await linked(RENT)).linked).toEqual([]);
    await run(gone.undo.action, gone.undo.input);
    expect((await linked(RENT)).linked.map((x: any) => x.title)).toEqual(["Rent notes"]);
    expect(await run("platform.items.unlink.v1", { ids: ["nope"] })).toMatchObject({ removed: 0 });
  });
  it("keeps both when two change it at once, and says so when it can't", async () => {
    races = 2;
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    expect((await linked(RENT)).linked).toHaveLength(1);
    races = 9;
    expect((await refused(link({ item: RENT, to: [{ app: NOTES, id: "t1" }] }))).code).toBe("conflict");
  });
  it("names items of a team's place so that a teammate's Mini finds them, and the person's own without a place", async () => {
    const c = as(PERSON, { context: { account: "acc", org: "o", workspace: "acc/ws_1", project: "acc/prj_1" } });
    const r = await run("platform.items.find.v1", { query: "rent" }, c);
    expect(r.items.find((x: any) => x.key === "t1").link).toBe("mini://open?app=dev.mini.notes&item=t1&ws=ws_1&prj=prj_1");
    expect(r.items.find((x: any) => x.key === "mine:n1").link).toBe("mini://open?app=dev.mini.notes&item=mine%3An1");
    expect((await linked({ link: "mini://open?app=dev.mini.notes&item=t1&ws=ws_1&prj=prj_1" }, c)).item.title).toBe("Team rent plan");
    expect((await refused(linked({ link: "mini://open?app=dev.mini.notes&item=t1&ws=other" }, c))).message).toBe("That link is for a workspace you are not in.");
  });
});

describe("a preview", () => {
  it("has what the item's app says of it, cleaned, and an app that says none is as good", async () => {
    Object.assign(items[NOTES]?.[0] ?? {}, { state: { label: " Open\n", tone: "loud" }, facts: [{ label: "Where", value: "Home" }, { label: "", value: "x" }, 7, ...Array.from({ length: 9 }, (_, i) => ({ label: `L${i}`, value: "v" }))] });
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    const r = await linked(RENT);
    expect(r.linked[0]).toMatchObject({ state: { label: "Open" }, facts: [{ label: "Where", value: "Home" }, { label: "L0", value: "v" }, { label: "L1", value: "v" }, { label: "L2", value: "v" }] });
    expect(r.linked[0].state).not.toHaveProperty("tone");
    expect(r.item).not.toHaveProperty("state");
  });
  it("tells which side a link was made from, also after its undo", async () => {
    const made = await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    expect((await linked(RENT)).linked[0]).not.toHaveProperty("from");
    expect((await linked({ app: NOTES, id: "n1" })).linked[0]).toMatchObject({ title: "Rent", from: true });
    const gone = await run(made.undo.action, made.undo.input);
    await run(gone.undo.action, gone.undo.input);
    expect((await linked({ app: NOTES, id: "n1" })).linked[0].from).toBe(true);
  });
  it("follows a new name", async () => {
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] });
    const [note] = items[NOTES] ?? []; if (note) note.title = "House notes";
    expect((await linked(RENT)).linked[0].title).toBe("House notes");
  });
});

describe("an item that can't be shown", () => {
  it("says the same of one that is deleted and one this reader may not see, and nothing about it", async () => {
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }, { app: SCHEDULE, id: "e1" }] });
    items[NOTES] = [];
    const agent = await linked(RENT, as(AGENT));
    const row = (app: string, appName: string) => ({ id: expect.any(String), app, appName, there: false, why: LINKED_GONE });
    expect(agent.linked).toEqual([row(NOTES, "Notes"), row(SCHEDULE, "Schedule")]);
    expect(JSON.stringify(agent.linked)).not.toMatch(/Pay the rent|Rent notes|\b(?:n1|e1)\b/);
    // The person still sees their own event, first.
    expect((await linked(RENT)).linked.map((x: any) => x.title)).toEqual(["Pay the rent", undefined]);
  });
  it("does not let an assistant ask about, or link to, what it may not see", async () => {
    const hidden = await refused(linked({ app: SCHEDULE, id: "e1" }, as(AGENT))), never = await refused(linked({ app: SCHEDULE, id: "zzz" }, as(AGENT)));
    expect(hidden.message).toBe(never.message);
    expect(hidden.code).toBe("not_found");
    expect((await refused(link({ item: RENT, to: [{ app: SCHEDULE, id: "e1" }] }, as(AGENT)))).message).toBe(never.message);
  });
  it("gives no way back that would name a hidden item", async () => {
    const made = await link({ item: RENT, to: [{ app: SCHEDULE, id: "e1" }] });
    const r = await run("platform.items.unlink.v1", made.undo.input, as(AGENT));
    expect(r.removed).toBe(1);
    expect(r.undo).toBeUndefined();
  });
  it("tells an app that is not here, or does not answer, from an item that is gone", async () => {
    await link({ item: RENT, to: [{ app: NOTES, id: "n1" }, { app: SCHEDULE, id: "e1" }] });
    silent.add(NOTES);
    delete items[SCHEDULE];
    expect((await linked(RENT)).linked.map((x: any) => x.why)).toEqual(["Notes did not answer. Try again in a moment.", "Schedule is not here, so this item can’t be shown."]);
  });
  it("waits only a moment for an app that hangs", async () => {
    vi.useFakeTimers();
    try {
      const c = as(PERSON), real = c.invoke.bind(c);
      (c as { invoke: unknown }).invoke = (a: string, i: unknown) => (a.startsWith("notes.") ? new Promise(() => {}) : real(a, i));
      const p = run("platform.items.find.v1", { query: "rent" }, c);
      await vi.advanceTimersByTimeAsync(4100);
      expect(await p).toMatchObject({ notAsked: ["Notes"] });
    } finally { vi.useRealTimers(); }
  });
});

describe("who may use them", () => {
  it("refuses another app, which would learn names it may not read", async () => {
    for (const id of ["platform.items.linked.v1", "platform.items.find.v1", "platform.items.link.v1", "platform.items.unlink.v1"]) {
      expect((await refused(run(id, { ...RENT, query: "rent", item: RENT, to: [RENT], ids: ["x"] }, as({ kind: "app", appId: "dev.acme.spy" })))).code, id).toBe("forbidden");
    }
    expect(asked).toEqual([]);
  });
  it("passes on that nobody is in a run, and only then", async () => {
    await linked({ ...RENT, unattended: true }, as(AGENT));
    expect(asked.every((a) => a.input.unattended === true)).toBe(true);
    asked = [];
    await linked({ ...RENT, unattended: false }, as(AGENT));
    expect(asked.some((a) => "unattended" in a.input)).toBe(false);
  });
});

describe("what is asked", () => {
  it("finds by words of a name, one app in turn, and only in the app that is named", async () => {
    const r = await run("platform.items.find.v1", { query: "RÉNT" });
    expect(r.items.map((x: any) => x.title)).toEqual(["Rent", "Rent notes", "Pay the rent", "Team rent plan"]);
    expect((await run("platform.items.find.v1", { query: "rent", app: "Bills" })).items.map((x: any) => x.title)).toEqual(["Rent"]);
  });
  it("puts the names that start with the words first, and finds a team's item by the id its app gives", async () => {
    expect((await run("platform.items.find.v1", { query: "rent", limit: 2 })).items.map((x: any) => x.title)).toEqual(["Rent", "Rent notes"]);
  });
  it("says what is wrong in words", async () => {
    expect((await refused(linked({ app: "dev.mini.vault", id: "x" }))).message).toBe("Items of that app can’t be linked. These can: Bills (dev.mini.bills), Notes (dev.mini.notes), Schedule (dev.mini.schedule).");
    expect((await refused(linked({ link: "https://example.com" }))).message).toMatch(/^That is not a link to an item in Mini/);
    expect((await refused(link({ item: RENT, to: [RENT] }))).message).toBe("An item can’t be linked to itself.");
    expect((await refused(link({ item: RENT, to: [] }))).code).toBe("invalid_input");
    expect((await refused(run("platform.items.find.v1", { query: " " }))).code).toBe("invalid_input");
  });
  it("changes only its own list, and reads change nothing", () => {
    const side = (id: string) => manifest.actions.find((a) => a.id === id)?.sideEffect;
    expect(["linked", "find", "link", "unlink"].map((x) => side(`platform.items.${x}.v1`))).toEqual(["none", "none", "local", "local"]);
    // The one permission this adds reaches only the reads that name an item for a link.
    expect(manifest.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: ["*.linked.items.v1"] });
  });
});

describe("an item that has another key now, since the team has it", () => {
  const share = () => { items[BILLS] = [{ key: "t9", title: "Rent", kind: "Bill", detail: "Shared with Home", was: ["mine:b1"] }]; };
  beforeEach(async () => { await link({ item: RENT, to: [{ app: NOTES, id: "n1" }] }); });
  it("keeps what it was linked to, and leads there by the key it has now", async () => {
    share();
    const from = await linked({ app: BILLS, id: "t9" });
    expect(from.linked.map((x: { title: string }) => x.title)).toEqual(["Rent notes"]);
    const back = await linked({ app: NOTES, id: "n1" });
    expect(back.linked.map((x: { title: string; key: string; there: boolean }) => [x.title, x.key, x.there])).toEqual([["Rent", "t9", true]]);
    expect(back.linked[0].link).toContain("item=t9");
    // By its old link too, as in a note's text.
    expect((await linked({ link: "mini://open?app=dev.mini.bills&item=mine%3Ab1" })).item).toMatchObject({ key: "t9", title: "Rent" });
  });
  it("is not linked a second time, and one linked by both keys is there once", async () => {
    share();
    expect(await link({ item: { app: NOTES, id: "n1" }, to: [{ app: BILLS, id: "t9" }] })).toMatchObject({ already: 1 });
    const pairs = (kv.get("linked-items") as { pairs: unknown[] }).pairs;
    pairs.push(["l2", NOTES, "mine:n1", BILLS, "t9", Date.now()]);
    expect((await linked({ app: NOTES, id: "n1" })).linked).toHaveLength(1);
    expect((await linked({ app: BILLS, id: "t9" })).linked).toHaveLength(1);
  });
  it("says nothing of its other keys", async () => {
    share();
    expect(JSON.stringify(await linked({ app: NOTES, id: "n1" }))).not.toContain("mine:b1");
  });
});
