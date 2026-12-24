// @vitest-environment happy-dom
// Fan out, as a person meets it in Builder. Hidden with its switch off; on, one line per thing gives one tile per line, the
// note says what it made and asks which to keep, keeping saves each as its own project while the open draft stays open, and
// lines another app sends are made at once (or wait, with a word about the switch, while it is off).
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { fanOut } from "../src/core/fanOut";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const host = (over: Partial<Host> = {}): Host => ({ store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over });

async function open(initial: Draft, over: Partial<Host> = {}) {
  await act(async () => { render(h(App, { initial, host: host(over) }), root); });
  await vi.waitFor(() => expect(root.querySelector('[role="radiogroup"]')).toBeTruthy());
  await settle();
}
const button = (label: string, within: ParentNode = document) =>
  [...within.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label || b.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
const press = async (label: string, within: ParentNode = document) => {
  const b = button(label, within);
  if (!b) throw new Error(`no button ${label}`);
  await act(async () => { b.click(); });
  await settle();
};
const type = async (text: string) => {
  const box = root.querySelector("#fo-in") as HTMLTextAreaElement;
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const tiles = () => [...root.querySelectorAll<HTMLElement>(".fo-tile")];
const note = () => root.querySelector('[aria-label="Builder\'s note"]') as HTMLElement;
const on = { settings: () => ({ labsFanOut: true }) };
const LINES = ["Track the books I lend to friends", "A countdown to the team offsite", "Log my runs and show the week"];

describe("Fan out in Builder", () => {
  it("is not offered while the switch is off", async () => {
    await open(draftOf("focus"));
    expect(button("Fan out")).toBeUndefined();
  });

  it("makes one app per line, side by side, and asks which to keep", async () => {
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    await open(draftOf("focus"), { ...on, store });
    await press("Fan out");
    await vi.waitFor(() => expect(root.querySelector("#fo-in")).toBeTruthy());
    await type(`- ${LINES.join("\n- ")}`);
    await press("Make 3 apps");
    const want = fanOut(LINES.map((text) => ({ text })), draftOf("focus"));
    expect(tiles().map((t) => t.querySelector(".fo-head b")?.textContent)).toEqual(want.map((t) => t.draft.name));
    expect(note().textContent).toContain("I made 3 apps, one for each line");
    expect(note().textContent).toContain("Which should I keep?");
    expect(save).not.toHaveBeenCalled();
  });

  it("gives one tile the stage and gives it back with Escape", async () => {
    await open(draftOf("focus"), on);
    await press("Fan out");
    await vi.waitFor(() => expect(root.querySelector("#fo-in")).toBeTruthy());
    await type(LINES.join("\n"));
    await press("Make 3 apps");
    const head = (tiles()[1] as HTMLElement).querySelector(".fo-head") as HTMLButtonElement;
    await act(async () => { head.click(); });
    expect(tiles()[1]?.dataset.big).toBe("true");
    expect(tiles()[0]?.dataset.small).toBe("true");
    await act(async () => { head.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(tiles().some((t) => t.dataset.big)).toBe(false);
    expect(root.querySelector("#fo-in")).toBeTruthy();
  });

  it("keeps the starred one as its own project, and the open draft stays open", async () => {
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    const start = draftOf("focus");
    await open(start, { ...on, store });
    await press("Fan out");
    await vi.waitFor(() => expect(root.querySelector("#fo-in")).toBeTruthy());
    await type(LINES.join("\n"));
    await press("Make 3 apps");
    const second = tiles()[1] as HTMLElement;
    const name = second.querySelector(".fo-head b")?.textContent ?? "";
    await press(`Star ${name}`, second);
    expect(second.dataset.starred).toBe("true");
    await press("Keep the starred one", note());
    await vi.waitFor(() => expect(note().textContent).toContain(`Kept ${name} as a project`));
    const kept = save.mock.calls.map((c) => c[0]).filter((d) => d.name === name);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.projectId).toBeTruthy();
    expect(save.mock.calls.at(-1)?.[0].blueprint).toBe(start.blueprint);
    expect(tiles()[1]?.textContent).toContain("Kept");
    expect(button(`Open ${name}`, note())).toBeTruthy();
  });

  it("makes the lines another app sent at once, naming where they came from", async () => {
    const fanned = { lines: [{ text: LINES[0] ?? "", by: "Ana" }, { text: LINES[1] ?? "", by: "Ben" }], more: 0, from: { title: "Sprint ideas" } };
    await open(draftOf("focus"), { ...on, fanOut: fanned });
    await vi.waitFor(() => expect(tiles()).toHaveLength(2));
    expect(note().textContent).toContain("Sprint ideas sent 2 cards, from Ana and Ben.");
    expect(tiles()[0]?.textContent).toContain("Ana's card");
  });

  it("keeps lines sent while the switch is off, and says where to turn it on", async () => {
    const fanned = { lines: [{ text: LINES[0] ?? "" }], more: 0, from: { title: "Sprint ideas" } };
    await open(draftOf("focus"), { fanOut: fanned });
    expect(root.querySelector("#fo-in")).toBeNull();
    expect(root.textContent).toContain("A line to make, from Sprint ideas");
    expect(root.textContent).toContain("turn on Fan out in Settings › Advanced › Labs");
  });

  it("makes the waiting lines once the switch is turned on", async () => {
    let listener: (s: Record<string, unknown>) => void = () => {};
    const fanned = { lines: [{ text: LINES[0] ?? "" }, { text: LINES[2] ?? "" }], more: 0, from: null };
    await open(draftOf("focus"), { fanOut: fanned, settings: () => ({}), onSettings: (f) => { listener = f; } });
    expect(tiles()).toHaveLength(0);
    await act(async () => listener({ labsFanOut: true }));
    await vi.waitFor(() => expect(tiles()).toHaveLength(2));
  });
});
