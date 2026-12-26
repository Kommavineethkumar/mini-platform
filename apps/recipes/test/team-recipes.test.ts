// The recipes a team shares (teamRecipes.ts): what goes, what is believed of what comes back, and two people in one room.
import { afterEach, describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { type Recipe, KEY, validateRecipe } from "../src/core";
import { makeRecipeFile } from "../src/recipeFile";
import { offerOf } from "../src/suggestions";
import { type TeamLinks, type TeamRecipe, type TeamRecipes, type TellDid, changesIn, openTeamRecipes, readLinks, recipeDigest, sameAsShared, standing, teamKey, teamList, withNotesOf } from "../src/teamRecipes";
import { collabOf, fakeKv, ownScope, relay, teamScope } from "./teamNet";

const make = (over: Partial<Recipe> = {}): Recipe => ({ ...validateRecipe({
  id: "digest", title: "Digest", description: "Sums up a week", icon: "note", category: "notes", mode: "ask", prompt: "Sum it up", apps: ["dev.mini.notes"], actions: ["notes.search.v1"],
  inputs: [{ name: "q", label: "About", type: "text", default: "Plans" }],
  steps: [{ action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}", limit: 5 } }],
}), createdAt: 10, updatedAt: 20, ...over });
const value = (r: Recipe, by = "Sam") => ({ v: 1, kind: "recipe", by, file: JSON.parse(makeRecipeFile(r, { defaults: true }).text) });
const entry = (id: string, by: string, v: unknown, at = 1): CollabEntry<unknown> => ({ id, value: v, by, at, seq: at }) as CollabEntry<unknown>;
const shared = (r: Recipe, person = "usr_sam") => teamList([entry(`recipe~${r.id}~${person}`, person, value(r))], "usr_kim")[0] as TeamRecipe;

describe("what is believed of an entry", () => {
  it("goes by who the portal says wrote it, never by what the entry says", () => {
    const list = teamList([entry("recipe~digest~usr_sam", "usr_kim", value(make(), "Sam")), entry("recipe~digest~usr_kim", "usr_kim", value(make(), "Sam"))], "usr_kim");
    expect(list.map((t) => [t.key, t.mine])).toEqual([["digest~usr_kim", true]]);
  });

  it("leaves out what is not a recipe, and cleans what is", () => {
    const evil = value(make({ mode: "full" }));
    evil.by = `Sa\u202em${"x".repeat(200)}`;
    evil.file.recipe.title = "Dig\u200best";
    const list = teamList([
      entry("recipe~a~u", "u", null), entry("recipe~b~u", "u", { v: 1, kind: "recipe", by: "x", file: { format: "other" } }), entry("recipe~c~u", "u", { ...value(make()), v: 2 }),
      entry("recipe~d~u", "u", { v: 1, kind: "recipe", by: "x", file: "text" }), entry("note", "u", value(make())), entry("recipe~../x~u", "u", value(make())),
      entry("recipe~digest~u", "u", evil),
    ], "me");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: "digest~u", opened: { recipe: { title: "Digest", mode: "ask" }, askedFull: true, hadHidden: true } });
    expect([...list[0]?.by ?? ""]).toHaveLength(60);
    expect(list[0]?.by).not.toContain("\u202e");
  });

  it("survives what is nested without end, named to confuse, or of another type", () => {
    const deep = JSON.parse(`${"[".repeat(5000)}${"]".repeat(5000)}`);
    const withInput = (input: unknown) => { const v = value(make()); v.file.recipe.steps[0].input = input; return v; };
    const named = withInput(JSON.parse('{"__proto__":{"polluted":true},"constructor":"x","query":"q"}'));
    const list = teamList([
      entry("recipe~a~u", "u", withInput({ x: deep })), entry("recipe~b~u", "u", named), entry("recipe~c~u", "u", [value(make())]), entry("recipe~d~u", "u", { ...value(make()), file: { ...value(make()).file, recipe: { ...value(make()).file.recipe, title: { a: 1 } } } }),
      entry("recipe~e~u", "u", { ...value(make()), by: { name: "x" } }),
    ], "me");
    expect(list.map((t) => t.key).sort()).toEqual(["b~u", "e~u"]);
    expect(list.find((t) => t.key === "e~u")?.by).toBe("A teammate");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("puts the newest first", () => {
    expect(teamList([entry("recipe~a~u", "u", value(make()), 1), entry("recipe~b~u", "u", value(make({ title: "Later" })), 5)], "me").map((t) => t.opened.recipe.title)).toEqual(["Later", "Digest"]);
  });
});

describe("what a shared recipe is to someone", () => {
  const item = shared(make());
  const link = (over = {}): TeamLinks => ({ mine: { key: item.key, scope: "s", digest: item.digest, copy: recipeDigest(make({ id: "mine" })), ...over } });

  it("is theirs only when they shared it", () => {
    expect(standing(item, [make()], {}).is).toBe("other");
    expect(standing({ ...item, mine: true }, [make()], {})).toMatchObject({ is: "yours", changed: false });
    expect(standing({ ...item, mine: true }, [make({ prompt: "Other" })], {})).toMatchObject({ is: "yours", changed: true });
    expect(standing({ ...item, mine: true }, [], {}).is).toBe("other");
  });

  it("is added, and tells a newer version from a copy the person changed", () => {
    const mine = make({ id: "mine" });
    expect(standing(item, [mine], link())).toMatchObject({ is: "added", newer: false, edited: false });
    expect(standing(item, [{ ...mine, prompt: "My own" }], link())).toMatchObject({ is: "added", newer: false, edited: true });
    expect(standing(shared(make({ prompt: "Newer" })), [mine], link())).toMatchObject({ is: "added", newer: true, edited: false });
    expect(standing(item, [], link()).is).toBe("other");
  });

  it("is the same content with or without its values, whenever it was saved", () => {
    expect(sameAsShared(make({ updatedAt: 99 }), item)).toBe(true);
    const bare = teamList([entry("recipe~digest~u", "u", { v: 1, kind: "recipe", by: "x", file: JSON.parse(makeRecipeFile(make(), { defaults: false }).text) })], "u")[0] as TeamRecipe;
    expect(sameAsShared(make(), bare)).toBe(true);
  });

  it("forgets a link kept for another team, or for a recipe made again under the same id", async () => {
    const kv = fakeKv();
    await kv.set(`${KEY.team}digest`, { key: "k", scope: "s", digest: "d", copy: "c", made: 10 });
    const read = (scope: string, r: Recipe) => readLinks(kv as never, scope, [r]);
    expect(await read("s", make())).toEqual({ digest: { key: "k", scope: "s", digest: "d", copy: "c", made: 10 } });
    expect(await read("other", make())).toEqual({});
    expect(await read("s", make({ createdAt: 11 }))).toEqual({});
    await kv.set(`${KEY.team}digest`, "broken");
    expect(await read("s", make())).toEqual({});
    await kv.set(`${KEY.team}digest`, { key: "k", scope: "s", made: 10 });
    expect(await read("s", make())).toEqual({});
  });
});

describe("what a newer version changes", () => {
  it("names each change once, in words", () => {
    const next = make({ prompt: "Sum it up in five lines", steps: [{ action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}", limit: 9 } }, { action: "notes.create.v1", label: "Keep it", input: { text: "x" } }] });
    const said = changesIn(make(), next);
    expect(said.filter((l) => l.includes("Keep it"))).toEqual(["Step “Keep it” is new"]);
    expect(said.some((l) => l.includes("Find notes") && l.includes("9"))).toBe(true);
    expect(said.some((l) => l.startsWith("What the agent is asked"))).toBe(true);
    expect(said).toHaveLength(3);
  });
  it("never says that nothing changed", () => {
    const asks = (ask?: true) => make({ steps: make().steps.map((x) => ({ ...x, ...(ask ? { ask } : {}) })) });
    expect(changesIn(asks(true), asks()).join("\n")).toMatch(/^Step “.+”, its “Ask me first” is gone$/);
    expect(changesIn(asks(), asks(true)).join("\n")).toMatch(/^Step “.+”, its “Ask me first” is new$/);
    expect(changesIn(make(), make())).toHaveLength(1);
  });
  it("says when a step goes through a list now, or runs only sometimes", () => {
    const two = (over: object) => make({ actions: ["notes.search.v1", "notes.create.v1"], steps: [{ action: "notes.search.v1", label: "Find notes" }, { action: "notes.create.v1", label: "Keep it", ...over }] });
    const said = changesIn(two({}), two({ each: "{{steps.0.output.notes}}", when: { value: "{{steps.0.output.count}}", is: "above", than: 3 } }));
    expect(said).toEqual(["Step “Keep it”, when it runs is new"]);
    const fewer = changesIn(two({ when: { value: "{{steps.0.output.count}}", is: "above", than: 3 } }), two({ when: { value: "{{steps.0.output.count}}", is: "above", than: 9 } }));
    expect(fewer).toHaveLength(1);
    expect(fewer[0]).toContain("9");
  });
});

describe("a note chosen for a recipe", () => {
  const noted = (note?: string): Recipe => make({ inputs: [{ name: "from", label: "Note", type: "note", ...(note ? { default: note } : {}) }] });
  it("never goes to the team, and is not a change to share", () => {
    expect(JSON.stringify(value(noted("note_mine")))).not.toContain("note_mine");
    expect(sameAsShared(noted("note_mine"), shared(noted()))).toBe(true);
    expect(makeRecipeFile(noted("note_mine"), { defaults: true, reader: "adds it" }).left).toEqual(["The note chosen for “Note”, which is yours alone. Whoever adds it picks one of theirs."]);
  });
  it("stays chosen in a copy that takes a newer version", () => {
    expect(withNotesOf(noted("note_mine"), noted()).inputs[0]?.default).toBe("note_mine");
    expect(withNotesOf(noted(), noted()).inputs[0]?.default).toBeUndefined();
    expect(withNotesOf(noted("note_mine"), make()).inputs).toEqual(make().inputs);
    for (const type of ["task", "event"] as const) {
      const chosen = (d?: string) => make({ inputs: [{ name: "it", label: "For", type, ...(d ? { default: d } : {}) }] });
      expect(withNotesOf(chosen("mine-1"), chosen()).inputs[0]?.default).toBe("mine-1");
    }
  });
});

describe("two people", () => {
  const rooms: TeamRecipes[] = [];
  afterEach(() => { for (const r of rooms.splice(0)) r.close(); });
  const open = async (net: ReturnType<typeof relay>, id: string, name: string, role?: "viewer", tell?: TellDid, gone?: (key: string) => void) => {
    const r = (await openTeamRecipes(collabOf(teamScope(id, name, role), net).collab, tell, gone)) as TeamRecipes;
    rooms.push(r);
    return r;
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("opens nothing in a personal workspace", async () => {
    const net = relay();
    expect(await openTeamRecipes(collabOf(ownScope(), net).collab)).toBeNull();
    expect(net.members.size).toBe(0);
  });

  it("both share a recipe of the same id, and each stops only their own", async () => {
    const net = relay(), gone: string[] = [], tookBack = (key: string) => { gone.push(key); };
    const sam = await open(net, "usr_sam", "Sam", undefined, undefined, tookBack), kim = await open(net, "usr_kim", "Kim", undefined, undefined, tookBack);
    await sam.share(make(), { defaults: true });
    await kim.share(make({ title: "Kim’s" }), { defaults: true });
    await settle();
    expect(sam.list().map((t) => [t.opened.recipe.title, t.by, t.mine]).sort()).toEqual([["Digest", "Sam", true], ["Kim’s", "Kim", false]]);
    const before = net.log.length;
    await kim.stop(teamKey("digest", "usr_sam")); // not Kim’s to take back
    expect(net.log).toHaveLength(before);
    expect(gone).toEqual([]);
    await sam.stop(teamKey("digest", "usr_sam"));
    await settle();
    expect(gone).toEqual([teamKey("digest", "usr_sam")]);
    expect(kim.list().map((t) => t.by)).toEqual(["Kim"]);
    expect([...net.entries].filter(([, e]) => !e.tomb).map(([id]) => id)).toEqual(["recipe~digest~usr_kim"]);
  });

  it("sends the recipe without its values when they stay, and nothing of the person’s device", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam");
    await sam.share(make({ actions: ["http.get.v1"], steps: [{ action: "http.get.v1", label: "Call", input: { headers: [{ name: "Authorization", value: "Bearer abc" }] } }] }), { defaults: false });
    const sent = JSON.stringify(net.log);
    for (const s of ["Plans", "Bearer", "createdAt", "updatedAt"]) expect(sent).not.toContain(s);
  });

  it("lets a viewer look, and nothing more", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam"), lee = await open(net, "usr_lee", "Lee", "viewer");
    await sam.share(make(), { defaults: true });
    await settle();
    expect(lee.canWrite()).toBe(false);
    expect(lee.list()).toHaveLength(1);
    await expect(lee.share(make(), { defaults: true })).rejects.toThrow("not change it");
  });

  it("refuses a recipe too big to look over before anything is sent", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam");
    const steps = Array.from({ length: 10 }, (_, i) => ({ action: "notes.create.v1", label: `Step ${i}`, input: { text: "é".repeat(4000) } }));
    await expect(sam.share(make({ steps, actions: ["notes.create.v1"] }), { defaults: true })).rejects.toThrow(/too big|more than a teammate/);
    expect(net.log).toEqual([]);
  });

  it("says what to do when the room is full, whatever was to go", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam");
    await sam.share(make(), { defaults: true });
    net.refuse = 413;
    const full = "There is no room for more. Stop sharing a recipe or a result, or ask a teammate to, then try again.";
    await expect(sam.share(make({ id: "two" }), { defaults: true })).rejects.toThrow(full);
    await expect(sam.tellRuns(teamKey("digest", "usr_sam"), "Every Monday")).rejects.toThrow(full);
  });

  it("tells what each of them did by hand, on an item everyone can open, and nothing of what is taken back", async () => {
    const net = relay(), did: string[] = [], tells = (who: string): TellDid => (words, item) => { did.push(`${who} ${words}: ${item.title}`); };
    const sam = await open(net, "usr_sam", "Sam", undefined, tells("Sam")), kim = await open(net, "usr_kim", "Kim", undefined, tells("Kim"));
    const key = teamKey("digest", "usr_sam");
    await sam.share(make(), { defaults: true });
    await settle();
    await kim.suggest(key, offerOf(make({ prompt: "Kim’s words" }), make()), "d", "A private note");
    await settle();
    const [s] = sam.suggestions();
    if (!s) throw new Error("No suggestion");
    const back = await sam.shareInstead(key, make({ prompt: "Kim’s words" }));
    await sam.answer(s, "taken");
    await back();
    await sam.answer(s, null);
    await sam.answer(s, "declined");
    await sam.share(make({ prompt: "Again" }), { defaults: true });
    await sam.tellRuns(key, "Every Monday");
    await kim.withdraw(s);
    expect(did).toEqual(["Sam shared it: Digest", "Kim suggested changes: Digest", "Sam took suggested changes: Digest", "Sam shared a newer version: Digest"]);
    did.length = 0;
    net.offline("usr_kim", true);
    await kim.share(make({ id: "train" }), { defaults: true });
    await kim.suggest(key, offerOf(make({ prompt: "Later" }), make()), "d", "");
    expect(did).toEqual([]);
  });
});
