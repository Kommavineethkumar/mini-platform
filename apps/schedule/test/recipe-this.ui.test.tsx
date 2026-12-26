// @vitest-environment happy-dom
// "Run a recipe on this…" in an event: offered while Recipes is here, hands over the id and the title alone, and for an event
// only the person can see nothing leaves until they let Chat read those.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askAgain } from "@mini/kit";
import { mini } from "@mini/sdk";
import { WHY_NOT, useRecipeThis } from "../src/useRecipeThis";

let root: HTMLElement, settings: Record<string, unknown> = {}, actions: string[] = [];
const openView = vi.fn();
let oldUi: PropertyDescriptor | undefined;
beforeEach(() => {
  openView.mockClear(); settings = {}; actions = ["recipes.run.v1"];
  vi.spyOn(mini, "cap").mockImplementation((async () => ({ actions: actions.map((id) => ({ id })) })) as never);
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings as never);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { openView } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { askAgain(mini); await act(() => render(null, root)); root.remove(); if (oldUi) Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });
/** The button as the More menu has it, and what is said once it was pressed. */
function RecipeThis(event: { id: string; title: string; onlyMe: boolean }) {
  const { here, refused, press } = useRecipeThis(event);
  return here ? <><button type="button" onClick={press}>Run a recipe on this…</button>{refused && <p>{WHY_NOT}</p>}</> : null;
}
const show = async (onlyMe: boolean) => {
  await act(() => render(<RecipeThis id="me:e1@2026-12-24" title=" Design review " onlyMe={onlyMe} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const press = () => act(() => { root.querySelector("button")?.click(); });

it("opens Recipes with the event's id and title, and nothing else of it", async () => {
  await show(false);
  await press();
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", params: { forThing: { kind: "event", id: "me:e1@2026-12-24", title: "Design review" } } });
});
it("keeps an event only the person can see here, and says what to turn on", async () => {
  await show(true);
  await press();
  expect(openView).not.toHaveBeenCalled();
  expect(root.textContent).toContain(WHY_NOT);
  settings = { chatReadsPrivate: true };
  await press();
  expect(openView).not.toHaveBeenCalled(); // a yes to Chat is not one to recipes
  settings = { recipesReadPrivate: true };
  await press();
  expect(openView).toHaveBeenCalledTimes(1);
  expect(root.textContent).not.toContain(WHY_NOT);
});
it("is not there without Recipes", async () => {
  actions = ["notes.create.v1"];
  await show(false);
  expect(root.innerHTML).toBe("");
});
