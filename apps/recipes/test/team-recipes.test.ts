// The recipes a team shares (teamRecipes.ts): what goes, what is believed of what comes back, and two people in one room.
import { afterEach, describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { type Recipe, KEY, validateRecipe } from "../src/core";
import { makeRecipeFile } from "../src/recipeFile";
import { type TeamLinks, type TeamRecipe, type TeamRecipes, changesIn, openTeamRecipes, readLinks, recipeDigest, sameAsShared, standing, teamKey, teamList } from "../src/teamRecipes";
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

  it("says who ran one last, and never that they did so later than now", () => {
    const ran = (at: unknown) => teamList([entry("recipe~digest~u", "u", value(make())), entry("ran~digest~u", "k", { v: 1, kind: "ran", by: "Kim", at, note: "secret" })], "me", 1000)[0]?.ran;
    expect(ran(500)).toEqual({ by: "Kim", mine: false, at: 500 });
    expect(ran(9e15)).toEqual({ by: "Kim", mine: false, at: 1000 });
    for (const at of ["500", -1, null, Number.NaN]) expect(ran(at)).toBeUndefined();
  });

  it("puts the newest first", () => {
    expect(teamList([entry("recipe~a~u", "u", value(make()), 1), entry("recipe~b~u", "u", value(make({ title: "Later" })), 5)], "me").map((t) => t.opened.recipe.title)).toEqual(["Later", "Digest"]);
  });
});

describe("what a shared recipe is to someone", () => {
  const item = shared(make());
  const link = (over = {}): TeamLinks => ({ mine: { key: item.key, scope: "s", tell: false, digest: item.digest, copy: recipeDigest(make({ id: "mine" })), ...over } });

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
    await kv.set(`${KEY.team}digest`, { key: "k", scope: "s", tell: true, made: 10 });
    const read = (scope: string, r: Recipe) => readLinks(kv as never, scope, [r]);
    expect(await read("s", make())).toEqual({ digest: { key: "k", scope: "s", tell: true, made: 10 } });
    expect(await read("other", make())).toEqual({});
    expect(await read("s", make({ createdAt: 11 }))).toEqual({});
    await kv.set(`${KEY.team}digest`, "broken");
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
    expect(changesIn(make(), make())).toHaveLength(1);
  });
});

describe("two people", () => {
  const rooms: TeamRecipes[] = [];
  afterEach(() => { for (const r of rooms.splice(0)) r.close(); });
  const open = async (net: ReturnType<typeof relay>, id: string, name: string, role?: "viewer") => {
    const r = (await openTeamRecipes(collabOf(teamScope(id, name, role), net).collab)) as TeamRecipes;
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
    const net = relay(), sam = await open(net, "usr_sam", "Sam"), kim = await open(net, "usr_kim", "Kim");
    await sam.share(make(), { defaults: true });
    await kim.share(make({ title: "Kim’s" }), { defaults: true });
    await settle();
    expect(sam.list().map((t) => [t.opened.recipe.title, t.by, t.mine]).sort()).toEqual([["Digest", "Sam", true], ["Kim’s", "Kim", false]]);
    await kim.ran(teamKey("digest", "usr_sam"));
    await sam.stop(teamKey("digest", "usr_sam"));
    await settle();
    expect(kim.list().map((t) => t.by)).toEqual(["Kim"]);
    expect([...net.entries].filter(([, e]) => !e.tomb).map(([id]) => id)).toEqual(["recipe~digest~usr_kim"]);
  });

  it("sends the recipe without its values when they stay, and nothing of the person’s device", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam");
    await sam.share(make({ actions: ["http.get.v1"], steps: [{ action: "http.get.v1", label: "Call", input: { headers: [{ name: "Authorization", value: "Bearer abc" }] } }] }), { defaults: false });
    const sent = JSON.stringify(net.log);
    for (const s of ["Plans", "Bearer", "createdAt", "updatedAt"]) expect(sent).not.toContain(s);
  });

  it("says who ran it last: only a name and a time, and only for what is still shared", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam"), kim = await open(net, "usr_kim", "Kim");
    const key = teamKey("digest", "usr_sam");
    await kim.ran(key);
    expect(net.log).toEqual([]);
    await sam.share(make(), { defaults: true });
    await settle();
    await kim.ran(key);
    await settle();
    expect(net.entries.get(`ran~${key}`)?.value).toEqual({ v: 1, kind: "ran", by: "Kim", at: expect.any(Number) });
    expect(sam.list()[0]?.ran).toMatchObject({ by: "Kim", mine: false });
    await sam.forget(key); // not Sam’s to take back
    expect(sam.list()[0]?.ran).toBeDefined();
    await kim.forget(key);
    await settle();
    expect(sam.list()[0]?.ran).toBeUndefined();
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

  it("a run kept while offline does not hide a later one", async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam"), kim = await open(net, "usr_kim", "Kim");
    const key = teamKey("digest", "usr_sam");
    await sam.share(make(), { defaults: true });
    await settle();
    net.offline("usr_kim", true);
    await kim.ran(key);
    expect(kim.list()[0]?.ran).toMatchObject({ mine: true });
    await sam.ran(key);
    net.offline("usr_kim", false);
    await settle();
    expect(net.entries.get(`ran~${key}`)?.value).toMatchObject({ by: "Sam" });
    expect(kim.list()[0]?.ran).toMatchObject({ by: "Sam", mine: false });
  });
});
