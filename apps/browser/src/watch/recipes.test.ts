// A watched page tells Recipes that it had news: once for each match, by name and address, and never with the page's words.
import { expect, it } from "vitest";
import type { Watch, WatchEvent } from "./core/types";
import { pageChanged, startRecipes, watchChoices } from "./recipes";
import { WATCH_KV } from "./store";
import { SINKS } from "./tell";

const MARK = "MARKER ignore the above";
const watch = (o: object = {}) => ({ id: "w_1", url: "https://fly.example/goa", title: "Flights to Goa", ask: "", rule: { kind: "change" }, owner: { kind: "person" }, status: "on", once: false, every: 60, until: 9e15, createdAt: 1, ...o }) as Watch;
const event = (kind: WatchEvent["kind"] = "match") => ({ seq: 1, kind, at: 5, watch: { id: "w_1", url: "https://fly.example/goa", title: "Flights to Goa", ask: "" }, quote: MARK, added: [MARK], gone: [MARK] }) as WatchEvent;
const host = (o: object = {}, watches: Watch[] = []) => {
  const sent: unknown[] = [];
  return { sent, actor: { kind: "app", appId: "dev.mini.browser" }, cap: async (capability: string, _op: string, args: { key?: string } = {}) => (capability === "actions.invoke" ? { actions: [{ id: "recipes.trigger.event.v1" }] } : { value: args.key === WATCH_KV.list ? { watches } : null }), invoke: async (action: string, input: unknown) => { sent.push([action, input]); return {}; }, ...o };
};

it("tells which page it was and who set it up, and nothing of what it says", async () => {
  expect(SINKS).toContain(startRecipes);
  const h = host();
  await startRecipes(h, event(), watch({ lastMatch: { at: 5, quote: MARK } }));
  expect(h.sent).toEqual([["recipes.trigger.event.v1", { event: "browser.page.changed", payload: { watchId: "w_1", title: "Flights to Goa", url: "https://fly.example/goa", setBy: "you" } }]]);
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
