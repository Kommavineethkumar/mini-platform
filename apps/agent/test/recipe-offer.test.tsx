// @vitest-environment happy-dom
// "Every Friday put my week in one note": the Agent looks in Recipes first, offers what is there filled in, and the chat shows a card that opens it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import { systemPrompt } from "../src/core/prompt";
import { recipeOffers, weekOffer, recipePrompt } from "../src/core/recipeOffer";
import { PROGRESSIVE_TOOL_THRESHOLD } from "../src/core/tools";
import type { ActionInfo, Run, Step } from "../src/core/types";
import { RecipeOffers } from "../src/ui/RecipeOffer";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const FIND = action("recipes.find.v1"), OFFER = action("recipes.offer.v1"), CREATE = action("recipes.routine.create.v1", "local");
const tools = { ask: true, delegate: false };
const params = { recipeId: "weekly-wrap-up", inputs: {}, routine: { schedule: { kind: "days", at: "17:00", days: [5] } } };
const offered = {
  recipeId: "weekly-wrap-up", title: "My week in one note", does: "Puts your week in one note.", when: "Every Friday at 17:00", filled: [{ label: "Folder", value: "Downloads" }], toFill: ["Page"], leftOut: [],
  open: { app: "dev.mini.recipes", view: "main", params }, text: "Nothing is saved or run yet.",
};
const step = (over: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "recipes.offer.v1", title: "Offer a recipe", status: "ok", input: {}, output: offered, ...over }) as Step;

describe("the prompt", () => {
  it("says to look for a recipe first, shortly, and only where both lookups are and a person can answer", () => {
    const said = systemPrompt(opts(), [FIND, OFFER], 0, { tools });
    expect(said).toContain("Ready-made recipes:");
    expect(said).toContain("recipes__find__v1");
    expect(said).toContain("recipes__offer__v1");
    expect(recipePrompt([FIND, OFFER], (x) => x).join("\n").length).toBeLessThan(900);
    for (const none of [systemPrompt(opts(), [FIND], 0, { tools }), systemPrompt(opts(), [FIND, OFFER], 0, { tools: { ask: false, delegate: false } }), systemPrompt(opts(), [FIND, OFFER], 0, { tools, sub: true })]) expect(none).not.toContain("Ready-made recipes:");
  });
});

describe("a run", () => {
  const ask = "Every Friday, put my week in one note";
  const script = [[tool("t1", "recipes__find__v1", { want: "put my week in one note" }), done("tool_use")], [tool("t2", "recipes__offer__v1", { recipeId: "weekly-wrap-up", daily: "17:00", days: [5] }), done("tool_use")], [text("It is ready to switch on."), done()]];
  const invoke = (a: string) => ({ status: "ok" as const, output: a === "recipes.find.v1" ? { recipes: [{ id: "weekly-wrap-up", title: "My week in one note" }] } : offered });

  it("finds and offers with no request to approve, and keeps the offer for the card", async () => {
    const p = new FakePlatform({ actions: [FIND, OFFER, CREATE], script, invoke });
    const r = await runTurn(p, { text: ask, options: opts({ mode: "ask" }) });
    expect(p.invocations.map((x) => x.action)).toEqual(["recipes.find.v1", "recipes.offer.v1"]);
    expect(p.waits).toEqual([]);
    expect(recipeOffers(r.run)).toEqual([expect.objectContaining({ title: "My week in one note", when: "Every Friday at 17:00", params })]);
  });
  it("has the search from the start when there are many tools, the offer once a recipe is found, and none of what saves or runs", async () => {
    const many: ActionInfo[] = Array.from({ length: PROGRESSIVE_TOOL_THRESHOLD + 5 }, (_, i) => action(`notes.a${i}.v1`));
    const p = new FakePlatform({ actions: [...many, FIND, OFFER, CREATE], script, invoke });
    await runTurn(p, { text: ask, options: opts() });
    const [first, second] = p.requests.map((r) => (r.tools ?? []).map((t) => t.name));
    expect(first).toContain("recipes__find__v1");
    expect(first).not.toContain("recipes__offer__v1");
    expect(second).toContain("recipes__offer__v1");
    // How an offer is made comes with the recipe that was found.
    expect(p.requests[0]!.system).not.toContain("press Save there");
    expect(JSON.stringify(p.requests[1]!.messages)).toContain("press Save there");
    expect(p.requests[2]!.system).toBe(p.requests[0]!.system);
    for (const r of p.requests) expect((r.tools ?? []).map((t) => t.name)).not.toContain("recipes__routine__create__v1");
    expect(p.invocations.map((x) => x.action)).toEqual(["recipes.find.v1", "recipes.offer.v1"]);
  });
});

describe("the card", () => {
  const root = document.createElement("div");
  afterEach(() => act(() => render(null, root)));
  it("says what it does, when and what is left, and only opens Recipes", async () => {
    const openView = vi.fn(), invoke = vi.fn();
    await act(() => render(<RecipeOffers run={{ steps: [step()] }} c={{ mini: { ui: { openView }, invoke } } as never} />, root));
    expect([...root.querySelectorAll("dl > div")].map((d) => [...d.children].map((x) => x.textContent))).toEqual([["Starts", "Every Friday at 17:00"], ["Folder", "Downloads"], ["You fill in", "Page"]]);
    expect(root.textContent).toContain("It starts once you press Save there.");
    const button = root.querySelector("button");
    expect([button?.textContent, button?.getAttribute("aria-label")]).toEqual(["Open in Recipes", "Open in Recipes: My week in one note"]);
    await act(() => button?.click());
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", params });
    expect(invoke).not.toHaveBeenCalled();
  });
  it("shows Set up my week when that is the answer, and only opens it there", async () => {
    const setUp = { title: "Set up my week", text: "One sheet", examples: [{ recipeId: "day-sheet", title: "Today on one page", does: "x" }], open: { app: "dev.mini.recipes", view: "main", params: { setUp: true, recipeId: "nope" } } };
    const found = step({ action: "recipes.find.v1", output: { recipes: [], setUp } }), openView = vi.fn(), invoke = vi.fn();
    await act(() => render(<RecipeOffers run={{ steps: [found] }} c={{ mini: { ui: { openView }, invoke } } as never} />, root));
    expect(root.textContent).toContain("Set up my week");
    expect(root.textContent).toContain("Today on one page");
    expect(root.textContent).toContain("Nothing runs until you press Turn on there.");
    await act(() => root.querySelector("button")?.click());
    expect(openView.mock.calls[0]?.[0]).toMatchObject({ app: "dev.mini.recipes", view: "main", params: { setUp: true } });
    expect(openView.mock.calls[0]?.[0].params).not.toHaveProperty("recipeId");
    expect(invoke).not.toHaveBeenCalled();
    for (const s of [step({ action: "recipes.find.v1", status: "error", output: { setUp } }), step({ action: "recipes.find.v1", output: { recipes: [] } }), step({ output: { setUp } })]) expect(weekOffer({ steps: [s] } as Pick<Run, "steps">)).toBeUndefined();
  });
  it("is left out for a step that failed or answers with something else, and shows a second offer of one recipe once", () => {
    const of = (...steps: Step[]) => recipeOffers({ steps } as Pick<Run, "steps">);
    expect(of(step({ status: "error" }), step({ action: "notes.get.v1" }), step({ output: "hello" }), step({ output: { ...offered, open: { params: { recipeId: "other" } } } }))).toEqual([]);
    expect(of(step(), step({ output: { ...offered, when: "Every day at 09:00" } })).map((o) => o.when)).toEqual(["Every day at 09:00"]);
  });
});
