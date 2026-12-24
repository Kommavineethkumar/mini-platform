import { describe, expect, it } from "vitest";
import { checkLauncherScreen, checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { Item } from "../src/items";
import worker from "../src/worker";

/** A stand-in for Mini: your manifest's permissions and an empty `storage.kv`. `run` calls an action as Mini would. */
function setup() {
  const host = createTestHost({ manifest });
  const run = <T = { items: Item[]; total: number }>(action: string, input: unknown = {}) => host.run<T>(worker, `__NS__.${action}.v1`, input);
  const add = async (title: string, note = "") => (await run<{ item: Item }>("add", { title, note })).item;
  return { host, run, add };
}

describe("the list", () => {
  it("adds, finds, changes and ticks off", async () => {
    const { run, add } = setup();
    const milk = await add("  Milk ", "two bottles");
    await add("Bread");
    expect(milk.title).toBe("Milk");
    expect((await run("list", { query: "TWO milk" })).items.map((i) => i.title)).toEqual(["Milk"]);
    await run("update", { id: milk.id, done: true });
    const { items, total } = await run("list");
    expect(total).toBe(2);
    expect(items.map((i) => [i.title, i.done])).toEqual([["Bread", false], ["Milk", true]]);
  });

  it("puts back exactly what was deleted", async () => {
    const { run, add } = setup();
    const { id } = await add("Milk", "two bottles");
    const { item } = await run<{ item: Item }>("remove", { id });
    expect((await run("list")).total).toBe(0);
    await run("restore", { item });
    expect((await run("list")).items).toEqual([item]);
  });

  it("says in plain words what is wrong", async () => {
    const { run, add } = setup();
    const { id } = await add("Milk");
    await expect(run("add", { title: " " })).rejects.toThrow("Give the item a title.");
    await expect(run("update", { id, title: "x".repeat(201) })).rejects.toThrow("up to 200 characters");
    await expect(run("remove", { id: "gone" })).rejects.toThrow("not in the list any more");
    await expect(run("restore", { item: { id: "../x", title: "x" } })).rejects.toThrow("not an item");
  });

  it("leaves out stored data it cannot read", async () => {
    const { host, run, add } = setup();
    await add("Milk");
    host.kv.set("item:broken", { nope: true });
    expect((await run("list")).total).toBe(1);
  });
});

describe("what Mini draws", () => {
  it("answers a widget and a launcher screen Mini can draw, empty and full", async () => {
    const { run, add } = setup();
    expect(checkWidgetData(await run("widget"))).toBeNull();
    expect(checkLauncherScreen(await run("find"))).toBeNull();
    for (let i = 0; i < 12; i++) await add(`Item ${i}`, "a note\nwith two lines");
    expect(checkWidgetData(await run("widget"))).toBeNull();
    expect((await run("widget")).items).toHaveLength(8);
    expect(checkLauncherScreen(await run("find"))).toBeNull();
  });
  it("has a preview for the Widget Gallery", () => {
    expect(checkWidgetData(manifest.widgets[0].preview)).toBeNull();
  });
});
