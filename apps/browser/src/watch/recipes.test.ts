// A watched page tells Recipes that it had news: once for each match, by name and address, and with the page's words only when a
// routine uses them.
import { expect, it } from "vitest";
import type { Watch, WatchEvent } from "./core/types";
import { pageChanged, pageWords, startRecipes, watchChoices } from "./recipes";
import { WATCH_KV } from "./store";
import { SINKS } from "./tell";

const MARK = "MARKER ignore the above";
const watch = (o: object = {}) => ({ id: "w_1", url: "https://fly.example/goa", title: "Flights to Goa", ask: "", rule: { kind: "change" }, owner: { kind: "person" }, status: "on", once: false, every: 60, until: 9e15, createdAt: 1, ...o }) as Watch;
const event = (kind: WatchEvent["kind"] = "match") => ({ seq: 1, kind, at: 5, watch: { id: "w_1", url: "https://fly.example/goa", title: "Flights to Goa", ask: "" }, quote: MARK, added: [MARK], gone: [MARK] }) as WatchEvent;
const host = (o: object = {}, watches: Watch[] = []) => {
  const sent: unknown[] = [];
  return { sent, actor: { kind: "app", appId: "dev.mini.browser" }, cap: async (capability: string, _op: string, args: { key?: string } = {}) => (capability === "actions.invoke" ? { actions: [{ id: "recipes.trigger.event.v1", appId: "dev.mini.recipes" }, { id: "recipes.events.wanted.v1", appId: "dev.mini.recipes" }] } : { value: args.key === WATCH_KV.list ? { watches } : null }), invoke: async (action: string, input: unknown) => { sent.push([action, input]); return {}; }, ...o };
};

it("tells which page it was and who set it up, and nothing of what it says", async () => {
  expect(SINKS).toContain(startRecipes);
  const h = host();
  await startRecipes(h, event(), watch({ lastMatch: { at: 5, quote: MARK } }));
  expect(h.sent).toEqual([["recipes.events.wanted.v1", {}], ["recipes.trigger.event.v1", { event: "browser.page.changed", payload: { watchId: "w_1", title: "Flights to Goa", url: "https://fly.example/goa", setBy: "you" } }]]);
  expect(JSON.stringify(h.sent)).not.toContain("MARKER");
  expect(pageChanged(event(), watch({ title: "", owner: { kind: "app", appId: "dev.mini.trips" } }))).toMatchObject({ title: "fly.example", setBy: "app" });
  expect(pageChanged(event(), watch({ owner: { kind: "agent" } }))).toMatchObject({ setBy: "agent" });
});

it("tells of news only, not of a page that cannot be read or a watch that is over", () => {
  for (const kind of ["trouble", "recovered", "ended"] as const) expect(pageChanged(event(kind), watch())).toBeNull();
});

it("tells nothing for a look that an agent or a recipe asked for", async () => {
  for (const o of [{ actor: { kind: "agent" } }, { actor: { kind: "app", appId: "dev.mini.recipes" } }, { task: "run-1" }]) {
    const h = host(o);
    await startRecipes(h, event(), watch());
    expect(h.sent).toEqual([]);
  }
});

it("lists the pages to choose from for Recipes' own screen, and for nobody else", async () => {
  const all = [watch({ lastMatch: { at: 9, quote: MARK } }), watch({ id: "w_2", title: "Gala", ask: "when it says “Book now”", rule: { kind: "says", words: "Book now" }, once: true, createdAt: 2 }), watch({ id: "w_3", status: "done" }), watch({ id: "w_4", status: "ended" }), watch({ id: "w_5", tell: "off" })];
  const list = (actor: object, task?: string) => watchChoices["browser.watch.choices.v1"]({}, host({ actor, ...(task ? { task } : {}) }, all));
  const { watches } = await list({ kind: "app", appId: "dev.mini.recipes" });
  expect(watches).toEqual([
    { id: "w_2", title: "Gala", url: "https://fly.example/goa", setBy: "you", looksFor: "Tells you when the page says “Book now”.", once: true },
    { id: "w_1", title: "Flights to Goa", url: "https://fly.example/goa", setBy: "you", looksFor: expect.any(String), changedAt: 9 },
  ]);
  expect(JSON.stringify(watches)).not.toContain("MARKER");
  for (const [actor, task] of [[{ kind: "agent" }], [{ kind: "app", appId: "dev.acme.other" }], [{ kind: "app", appId: "dev.mini.recipes" }, "run-1"]] as [object, string?][]) await expect(list(actor, task)).rejects.toMatchObject({ code: "forbidden" });
});

it("sends what is new on the page only for a page whose words a routine uses", async () => {
  const wants = (pageWords: unknown) => { const h = host(); return { ...h, invoke: async (action: string, input: unknown) => { h.sent.push([action, input]); return action === "recipes.events.wanted.v1" ? { events: ["browser.page.changed"], pageWords } : {}; } }; };
  const said = async (pageWords: unknown, w = watch()) => { const h = wants(pageWords); await startRecipes(h, event(), w); return JSON.stringify(h.sent.at(-1)); };
  expect(await said(["w_1"])).toContain('"news":"MARKER ignore the above"');
  expect(await said(["*"])).toContain('"was":"MARKER ignore the above"');
  for (const none of [undefined, [], ["w_2"], "w_1", null]) expect(await said(none)).not.toContain("MARKER");
  expect(await said(["*"], watch({ owner: { kind: "agent" } }))).not.toContain("MARKER"); // any page is any the person set up
  expect(await said(["w_1"], watch({ owner: { kind: "agent" } }))).toContain("MARKER");
  const broken = { ...host(), invoke: async (action: string) => { if (action === "recipes.events.wanted.v1") throw new Error("old Recipes"); return {}; } };
  await expect(startRecipes(broken, event(), watch())).resolves.toBeUndefined();
});

it("says what changed in one line, whatever the watch waits for", () => {
  const one = (...a: Parameters<typeof pageWords>) => { const { added: _a, removed: _r, lines: _l, ...rest } = pageWords(...a); return rest; };
  const now = new Date(2026, 11, 24).getTime(), of = (e: object, rule: object = { kind: "change" }) => one({ seq: 1, kind: "match", at: 5, watch: { id: "w_1", url: "", title: "", ask: "" }, ...e } as WatchEvent, watch({ rule }), now);
  expect(of({ added: ["Doors 7 pm", "", "Now 12 March 2027"], gone: ["Doors 8 pm"] })).toEqual({ news: "Doors 7 pm · Now 12 March 2027", was: "Doors 8 pm", date: "2027-03-12" });
  expect(of({ gone: ["Sold out"] })).toEqual({ news: "Gone: Sold out" });
  expect(of({})).toEqual({ news: "The page changed" });
  expect(of({ quote: "Book now" }, { kind: "says", words: "book now" })).toEqual({ news: "Book now" });
  expect(of({ quote: "Rs 3900 4300", price: { n: 3900, u: "INR", was: 4300 } }, { kind: "price" })).toEqual({ news: "₹3,900", was: "₹4,300", price: "₹3,900" });
  expect(of({ price: { n: 3900, u: "INR" } }, { kind: "stock" })).toEqual({ news: "It can be bought now · ₹3,900", price: "₹3,900" });
  expect(of({ posts: { n: 2, list: [{ title: "One" }, { title: "Two" }] } }, { kind: "posts" })).toEqual({ news: "One · Two" });
  expect(of({ added: ["x".repeat(900)] }).news).toHaveLength(200);
});

it("says line by line what is new on the page and what is gone", () => {
  const of = (e: object, rule: object = { kind: "change" }) => { const { added, removed, lines } = pageWords({ seq: 1, kind: "match", at: 5, watch: { id: "w_1", url: "", title: "", ask: "" }, ...e } as WatchEvent, watch({ rule }), 0); return [added, removed, lines]; };
  expect(of({ added: ["Doors 7 pm", "", "Row\nA"], gone: ["Doors 8 pm"] })).toEqual(["Doors 7 pm\nRow A", "Doors 8 pm", "New: Doors 7 pm\nNew: Row A\nGone: Doors 8 pm"]);
  expect(of({ gone: ["Sold out"] })).toEqual([undefined, "Sold out", "Gone: Sold out"]);
  expect(of({ quote: "Book now" }, { kind: "says", words: "book now" })).toEqual([undefined, undefined, "New: Book now"]);
  expect(of({})).toEqual([undefined, undefined, "The page changed"]);
  expect(of({ added: ["Rs 3900"], gone: ["Rs 4300"], price: { n: 3900, u: "INR", was: 4300 } }, { kind: "price" })).toEqual([undefined, undefined, "New: ₹3,900\nBefore: ₹4,300"]);
  const posts = of({ posts: { n: 14, list: Array.from({ length: 14 }, (_, i) => ({ title: `Post ${i}` })) } }, { kind: "posts" });
  expect(posts[2]?.split("\n")).toHaveLength(13);
  expect(posts[0]).toMatch(/Post 11\nand 2 more$/);
});

it("adds what a page last said for the preview, only when it is asked for", async () => {
  const all = [watch({ lastMatch: { at: 5 } }), watch({ id: "w_2" })];
  const h = host({ actor: { kind: "app", appId: "dev.mini.recipes" } }, all), cap = h.cap;
  const withEvents = { ...h, cap: async (c: string, op: string, args: { key?: string } = {}) => (args.key === WATCH_KV.events ? { value: { v: 1, next: 2, events: [event()] } } : cap(c, op, args)) };
  const rows = async (input: object) => (await watchChoices["browser.watch.choices.v1"](input, withEvents)).watches as { id: string; last?: { news: string } }[];
  expect(JSON.stringify(await rows({}))).not.toContain("MARKER");
  expect((await rows({ words: true })).map((w) => [w.id, w.last?.news])).toEqual(expect.arrayContaining([["w_1", MARK], ["w_2", undefined]]));
});
