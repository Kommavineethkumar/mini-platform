import { expect, it } from "vitest";
import { type ChangedPage, pageChangedEvent, tellPageChanged } from "./tellPageChanged";

const page: ChangedPage = { id: "w_1", title: "Flights\n to Goa", url: "https://fly.example/goa", setBy: "you" };
const ctx = (o: object = {}) => {
  const sent: { action: string; input: unknown }[] = [];
  return { sent, actor: { kind: "app", appId: "dev.mini.browser" }, cap: async () => ({ actions: [{ id: "recipes.trigger.event.v1" }] }), invoke: async (action: string, input: unknown) => { sent.push({ action, input }); return {}; }, ...o };
};

it("tells which page it was, and nothing of what it says", async () => {
  const c = ctx();
  await tellPageChanged(c, { ...page, text: "MARKER page text", changes: ["MARKER"], summary: "MARKER" } as ChangedPage);
  expect(c.sent).toEqual([{ action: "recipes.trigger.event.v1", input: { event: "browser.page.changed", payload: { watchId: "w_1", title: "Flights to Goa", url: "https://fly.example/goa", setBy: "you" } } }]);
});

it("never tells of a private page, nor of one that is no web page", () => {
  expect(pageChangedEvent({ ...page, private: true })).toBeNull();
  expect(pageChangedEvent({ ...page, url: "file:///etc/passwd" })).toBeNull();
  expect(pageChangedEvent({ ...page, setBy: undefined })).toMatchObject({ setBy: "other" });
});

it("tells nothing for a look that an agent or a recipe asked for, and never fails the look", async () => {
  for (const o of [{ actor: { kind: "agent" } }, { actor: { kind: "app", appId: "dev.mini.recipes" } }, { task: "t_1" }]) {
    const c = ctx(o);
    await tellPageChanged(c, page);
    expect(c.sent).toEqual([]);
  }
  await tellPageChanged(ctx({ invoke: async () => { throw new Error("Recipes is busy"); } }), page);
});
