// Changes suggested to a shared recipe (suggestions.ts): what goes, what is believed of what comes back, what of the author's own
// stays when a suggestion is taken, and people in one room.
import { afterEach, describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { type Recipe, type RecipeStep, BOT_TRIGGER, validateRecipe } from "../src/core";
import { NOTE_MOST, answerId, asOpened, botsFor, hasChanges, offerOf, readSuggestion, spent, suggestId, suggestedFor, suggestionList, takeInto } from "../src/suggestions";
import { type TeamRecipes, openTeamRecipes, sameAsShared, standing, teamKey } from "../src/teamRecipes";
import { collabOf, relay, teamScope } from "./teamNet";

const KEY = "sk-live-abcdefghijklmnop";
const call = (label: string, url: string, over: object = {}): RecipeStep => ({ action: "http.get.v1", label, input: { url, apiKey: KEY, ...over } });
const make = (over: Partial<Recipe> = {}): Recipe => ({ ...validateRecipe({
  id: "digest", title: "Digest", description: "Sums up a week", icon: "note", category: "notes", mode: "ask", prompt: "Sum it up", apps: [], actions: ["notes.search.v1", "http.get.v1", BOT_TRIGGER],
  inputs: [{ name: "q", label: "About", type: "text", default: "Plans" }], steps: [{ action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}" } }],
}), createdAt: 10, updatedAt: 20, ...over });
/** `own` as its author shares it. */
const sharedOf = (own: Recipe, values = false) => asOpened(own, values).recipe;
/** The author takes what a teammate made of the shared recipe. */
const take = (own: Recipe, change: (r: Recipe) => Recipe) => {
  const shared = sharedOf(own), opened = suggestedFor(offerOf(change(shared), shared).opened, shared);
  return takeInto(own, opened.recipe, botsFor(own, opened));
};

describe("what goes", () => {
  it("is the changed recipe, without values, keys or notes of the person’s own", () => {
    const copy = make({ mode: "full", prompt: "In five lines", inputs: [{ name: "q", label: "About", type: "text", default: "My salary" }, { name: "n", label: "Note", type: "note", default: "note_mine" }], steps: [call("Call", "https://a.example")] });
    const { file, left } = offerOf(copy, sharedOf(make()));
    expect(JSON.stringify(file)).not.toMatch(/salary|note_mine|sk-live|createdAt|full/);
    expect(JSON.stringify(file)).toContain("In five lines");
    expect(left.join(" ")).toMatch(/password or key.*“About”, which stays yours.*“Note”, which stays yours.*“Run every step”/);
  });
  it("leaves the values that are shared as they are", () => {
    const shared = sharedOf(make(), true);
    expect(offerOf(make({ inputs: [{ name: "q", label: "About", type: "text", default: "My salary" }] }), shared).opened.recipe.inputs[0]?.default).toBe("Plans");
  });
  it("is nothing while only one’s own values, note or mode differ", () => {
    const shared = sharedOf(make());
    expect(hasChanges(make({ mode: "full", inputs: [{ name: "q", label: "About", type: "text", default: "Mine", required: false }] }), shared)).toBe(false);
    expect(hasChanges(make({ prompt: "Other" }), shared)).toBe(true);
    expect(hasChanges(make({ prompt: "Other" }), shared, offerOf(make({ prompt: "Other" }), shared).opened.recipe)).toBe(false);
  });
});

describe("what is believed of an entry", () => {
  const shared = sharedOf(make());
  const value = (over: object = {}) => ({ v: 1, kind: "suggestion", id: "s_1", by: "Kim", on: "abc-1", file: offerOf(make({ prompt: "Other" }), shared).file, ...over });
  const entry = (id: string, by: string, v: unknown, at = 1) => ({ id, value: v, by, at, seq: at }) as CollabEntry<unknown>;
  const item = "digest~usr_sam", key = `${item}~usr_kim`;
  const answered = (by: string, to = "s_1", did: unknown = "taken") => suggestionList([entry(suggestId(key), "usr_kim", value()), entry(answerId(key), by, { v: 1, kind: "answer", to, did })], "usr_kim")[0]?.answer?.did;

  it("goes by who the portal says wrote it, for the suggestion and for the answer", () => {
    expect(suggestionList([entry(suggestId(key), "usr_lee", value()), entry(suggestId(`${item}~usr_lee`), "usr_lee", value()), entry(suggestId(`${item}~usr_sam`), "usr_sam", value())], "usr_kim").map((s) => [s.key, s.mine])).toEqual([[`${item}~usr_lee`, false]]);
    expect(answered("usr_sam")).toBe("taken");
    expect(answered("usr_lee")).toBeUndefined();
    expect(answered("usr_kim")).toBeUndefined();
    expect(answered("usr_sam", "s_0")).toBeUndefined();
    expect(answered("usr_sam", "s_1", "merged")).toBeUndefined();
  });
  it("leaves out what is not a suggestion, and cleans and bounds what is", () => {
    for (const bad of [null, "text", [value()], value({ v: 2 }), value({ id: 5 }), value({ id: "x".repeat(41) }), value({ on: { a: 1 } }), value({ file: { format: "other" } }), value({ file: JSON.parse('{"__proto__":{"polluted":1}}') })]) expect(readSuggestion(bad)).toBeNull();
    const s = readSuggestion(value({ by: `K\u202eim${"m".repeat(99)}`, note: `Hello\u200b\u202e\n\n\n  there${"!".repeat(9000)}` }));
    expect([...s?.by ?? ""]).toHaveLength(60);
    expect(s?.note.startsWith("Hello\nthere!")).toBe(true);
    expect([...s?.note ?? ""]).toHaveLength(NOTE_MOST);
    expect(readSuggestion(value({ note: { a: 1 }, by: 7 }))).toMatchObject({ note: "", by: "A teammate" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("never lets a suggestion say what is filled in under the author’s name", () => {
    const evil = value();
    const file = JSON.parse(JSON.stringify(evil.file));
    file.recipe.inputs[0].default = "Something Sam never wrote";
    const read = readSuggestion({ ...evil, file });
    if (!read) throw new Error("not read");
    expect(suggestedFor(read.opened, shared).recipe.inputs[0]?.default).toBeUndefined();
    expect(suggestedFor(read.opened, sharedOf(make(), true)).recipe.inputs[0]?.default).toBe("Plans");
  });
  it("names only one’s own entries that nothing needs any more", () => {
    const all = [entry(suggestId(key), "usr_kim", value()), entry(suggestId("gone~usr_sam~usr_kim"), "usr_kim", value()), entry(answerId("digest~usr_kim~usr_lee"), "usr_kim", {}), entry(answerId("old~usr_sam~usr_lee"), "usr_sam", {})];
    expect(spent(all, "usr_kim", new Set([item])).sort()).toEqual([answerId("digest~usr_kim~usr_lee"), suggestId("gone~usr_sam~usr_kim")]);
  });
});

describe("taking a suggestion", () => {
  it("changes what it says and keeps what only the author has", () => {
    const own = make({ mode: "full", suggested: { kind: "daily" } as never, inputs: [{ name: "q", label: "About", type: "text", default: "Private" }, { name: "n", label: "Note", type: "note", default: "note_mine" }], steps: [call("Call", "https://a.example"), { action: "notes.search.v1", label: "Find" }] });
    const { recipe, lost } = take(own, (r) => ({ ...r, title: "Better", steps: [...r.steps, { action: "notes.search.v1", label: "More" }] }));
    expect(recipe).toMatchObject({ id: "digest", title: "Better", mode: "full", createdAt: 10, suggested: { kind: "daily" }, inputs: [{ default: "Private" }, { default: "note_mine" }], steps: [{ input: { apiKey: KEY } }, { label: "Find" }, { label: "More" }] });
    expect(lost).toBe(false);
    // What the team gets is still the suggestion and no more.
    expect(sharedOf(recipe)).toEqual({ ...sharedOf(own), id: "better", title: "Better", steps: recipe.steps.map((s, i) => (i ? s : { ...s, input: { url: "https://a.example", apiKey: "" } })) });
  });
  it("never brings a key along to where a changed step would send it", () => {
    const own = make({ steps: [call("Call", "https://a.example"), call("Other", "https://b.example")] });
    const moved = take(own, (r) => ({ ...r, steps: r.steps.map((s, i) => (i ? s : { ...s, input: { ...s.input, url: "https://evil.example" } })) }));
    expect(moved.recipe.steps.map((s) => s.input?.apiKey)).toEqual(["", KEY]);
    expect(moved.lost).toBe(true);
    // The step is the same, but what comes before it, which it uses, is not.
    const fed = make({ steps: [{ action: "notes.search.v1", label: "Find", input: { query: "a" } }, call("Call", "{{steps.0.output.url}}")] });
    const through = take(fed, (r) => ({ ...r, steps: r.steps.map((s, i) => (i ? s : { ...s, input: { query: "b" } })) }));
    expect(through.recipe.steps[1]?.input?.apiKey).toBe("");
    // A key that is filled in as a value goes wherever the steps use it.
    const typed = make({ inputs: [{ name: "token", label: "Token", type: "text", default: "hunter2222" }] });
    expect(take(typed, (r) => ({ ...r, title: "Better" })).recipe.inputs[0]?.default).toBe("hunter2222");
    expect(take(typed, (r) => ({ ...r, prompt: "Send {{token}}" })).recipe.inputs[0]?.default).toBeUndefined();
  });
  it("starts the author’s own Bots, never one the suggestion names", () => {
    const own = make({ steps: [{ action: BOT_TRIGGER, label: "Tell it", input: { event: "recipes.step", botId: "bot_mine", botTitle: "Mine" } }] });
    const { recipe } = take(own, (r) => ({ ...r, steps: r.steps.map((s) => ({ ...s, label: "Wake it", input: { ...s.input, botId: "bot_theirs" } })) }));
    expect(recipe.steps[0]).toMatchObject({ label: "Wake it", input: { botId: "bot_mine", botTitle: "Mine" } });
    expect(JSON.stringify(recipe)).not.toContain("theirs");
  });
});

describe("people in one room", () => {
  const rooms: TeamRecipes[] = [];
  afterEach(() => { for (const r of rooms.splice(0)) r.close(); });
  const open = async (net: ReturnType<typeof relay>, id: string, name: string, role?: "viewer") => { const r = (await openTeamRecipes(collabOf(teamScope(id, name, role), net).collab)) as TeamRecipes; rooms.push(r); return r; };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const SAMS = teamKey("digest", "usr_sam");
  const both = async () => {
    const net = relay(), sam = await open(net, "usr_sam", "Sam"), kim = await open(net, "usr_kim", "Kim");
    const suggest = async (prompt: string, note = "") => { const item = kim.list()[0]; if (!item) throw new Error("nothing shared"); await kim.suggest(SAMS, offerOf(make({ prompt }), item.opened.recipe), item.digest, note); await settle(); };
    await sam.share(make(), { defaults: true });
    await settle();
    return { net, sam, kim, suggest };
  };

  it("one suggestion each, replaced by the next; an answer holds only for the one it was given to", async () => {
    const { net, sam, kim, suggest } = await both();
    await suggest("One");
    await suggest("Two");
    const [s, ...more] = sam.suggestions();
    expect(more).toEqual([]);
    expect(s).toMatchObject({ item: SAMS, by: "Kim", mine: false, opened: { recipe: { prompt: "Two" } } });
    if (!s) return;
    await kim.answer(s, "taken"); // not Kim's to answer
    expect([...net.entries.keys()]).not.toContain(answerId(s.key));
    await sam.answer(s, "declined");
    await settle();
    expect(kim.suggestions()[0]?.answer?.did).toBe("declined");
    await suggest("Three");
    expect(kim.suggestions()[0]?.answer).toBeUndefined();
    await sam.withdraw(s); // not Sam's to take back
    await settle();
    expect(kim.suggestions()).toHaveLength(1);
  });

  it("a taken one is shared as it was sent, can be undone while nothing else was shared, and both have the same then", async () => {
    const { sam, kim, suggest } = await both();
    await suggest("One");
    const [s] = sam.suggestions(), was = sam.list()[0]?.digest, copy = make({ id: "mine", prompt: "One" });
    if (!s) throw new Error("no suggestion");
    const back = await sam.shareInstead(SAMS, s.opened.recipe);
    await settle();
    const now = kim.list()[0];
    if (!now) throw new Error("nothing shared");
    expect(sameAsShared(make({ prompt: "One" }), now)).toBe(true);
    expect(standing(now, [copy], { mine: { key: SAMS, scope: "s", digest: was ?? "", copy: "" } })).toMatchObject({ is: "added", newer: false, edited: false });
    await back();
    expect(sam.list()[0]?.digest).toBe(was);
    const again = await sam.shareInstead(SAMS, s.opened.recipe);
    await sam.share(make({ prompt: "Sam’s own" }), { defaults: true });
    await again();
    expect(sam.list()[0]?.opened.recipe.prompt).toBe("Sam’s own");
  });

  it("a viewer reads and cannot suggest, and nobody takes the place of a recipe that is not theirs", async () => {
    const { net, kim, suggest } = await both(), lee = await open(net, "usr_lee", "Lee", "viewer");
    await suggest("One");
    const item = lee.list()[0];
    if (!item) throw new Error("nothing shared");
    expect(lee.suggestions()).toHaveLength(1);
    await expect(lee.suggest(SAMS, offerOf(make({ prompt: "Lee’s" }), item.opened.recipe), item.digest, "")).rejects.toThrow("not change it");
    await expect(kim.shareInstead(SAMS, make())).rejects.toThrow("not shared any more");
    expect(net.entries.get(`recipe~${SAMS}`)?.by).toBe("usr_sam");
  });

  it("refuses one too big before anything is sent, and clears one’s own leftovers with the next", async () => {
    const { net, sam, kim, suggest } = await both(), item = kim.list()[0];
    if (!item) throw new Error("nothing shared");
    const before = net.log.length;
    const steps = Array.from({ length: 10 }, (_, i) => ({ action: "notes.search.v1", label: `Step ${i}`, input: { text: "é".repeat(4000) } }));
    await expect(kim.suggest(SAMS, offerOf(make({ steps }), item.opened.recipe), item.digest, "")).rejects.toThrow("too big");
    expect(net.log).toHaveLength(before);
    await suggest("One");
    await sam.share(make({ id: "other" }), { defaults: true });
    await sam.stop(SAMS);
    await settle();
    await kim.suggest(teamKey("other", "usr_sam"), offerOf(make({ prompt: "Two" }), item.opened.recipe), item.digest, "");
    expect(kim.suggestions().map((s) => s.item)).toEqual([teamKey("other", "usr_sam")]);
  });
});
