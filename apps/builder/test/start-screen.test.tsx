// @vitest-environment happy-dom
// Start (build plan §2, phase U1): one question, one box, three examples, and the way back to the last draft.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostModel, ModelStatus } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import { STARTERS } from "../src/core/examples";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { StartScreen, type StartScreenProps, hasRecentWork } from "../src/ui/StartScreen";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const box = () => {
  const area = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');
  if (!area) throw new Error("No describe box");
  return area;
};
const button = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
/** Clicks the named button, failing the test plainly when it is missing. */
const click = (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No "${name}" button`);
  b.click();
};
const type = async (value: string) => {
  await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); });
};
const key = async (init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => { box().dispatchEvent(e); });
  return e;
};

function start(over: Partial<StartScreenProps> = {}) {
  const props: StartScreenProps = { model: { access: "ready", model: "Qwen" }, onSend: vi.fn(), onContinue: vi.fn(), ...over };
  render(h(StartScreen, props), root);
  return props;
}

describe("StartScreen", () => {
  it("asks one question, with the box, its send button and the starters", async () => {
    await act(async () => { start(); });
    expect(root.querySelector("h1")?.textContent).toBe("What do you want to make?");
    expect(box().placeholder).toBe("For example, a habit tracker with streaks and a weekly view");
    expect(button("Make it")).toBeTruthy();
    const chips = [...root.querySelectorAll(".bd-start-chips button")].map((b) => b.textContent?.trim());
    expect(chips).toEqual(STARTERS.map((x) => x.label));
    expect(STARTERS.length).toBeGreaterThanOrEqual(5);
    expect(root.textContent).not.toContain("Continue");
    expect(root.querySelector(".banner, [role=status]")).toBeNull();
  });

  it("a chip fills the box and focuses it, and never sends", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start(); });
    const chip = [...root.querySelectorAll<HTMLButtonElement>(".bd-start-chips button")][1];
    await act(async () => { chip.click(); });
    expect(box().value).toBe(STARTERS[1].text);
    expect(document.activeElement).toBe(box());
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it("Enter sends the trimmed text; Shift+Enter does not send and keeps the newline", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start(); });
    await type("A tally\n  ");
    const shift = await key({ key: "Enter", shiftKey: true });
    expect(shift.defaultPrevented).toBe(false);
    expect(props.onSend).not.toHaveBeenCalled();
    expect(box().value).toBe("A tally\n  ");
    const enter = await key({ key: "Enter" });
    expect(enter.defaultPrevented).toBe(true);
    expect(props.onSend).toHaveBeenCalledWith("A tally");
  });

  it("does not send an empty box, and Make it sends like Enter", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start(); });
    await key({ key: "Enter" });
    expect(button("Make it")?.disabled).toBe(true);
    expect(props.onSend).not.toHaveBeenCalled();
    await type("A habit tracker");
    await act(async () => { click("Make it"); });
    expect(props.onSend).toHaveBeenCalledWith("A habit tracker");
  });

  it("offers Continue <name> for a recent draft", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start({ recent: "Tally" }); });
    await act(async () => { click("Continue Tally"); });
    expect(props.onContinue).toHaveBeenCalledOnce();
  });

  it("without a model: says so and opens Settings › Models", async () => {
    const onChooseModel = vi.fn();
    await act(async () => { start({ model: { access: "none" }, onChooseModel }); });
    expect(root.textContent).toContain("Builder needs a model to write apps.");
    await act(async () => { click("Choose a model"); });
    expect(onChooseModel).toHaveBeenCalledOnce();
  });

  it("when the model is refused: says so with the host's words and opens permissions", async () => {
    const onOpenPermissions = vi.fn();
    await act(async () => { start({ model: { access: "denied", message: "Your organisation allows only its own models." }, onOpenPermissions }); });
    expect(root.textContent).toContain("Builder isn't allowed to use a model yet.");
    expect(root.textContent).toContain("Your organisation allows only its own models.");
    await act(async () => { click("Open permissions"); });
    expect(onOpenPermissions).toHaveBeenCalledOnce();
  });

  it("outside Mini the banners have no action", async () => {
    await act(async () => { start({ model: { access: "none" } }); });
    expect(button("Choose a model")).toBeUndefined();
  });
});

describe("hasRecentWork", () => {
  it("is false for an untouched blueprint and true once it changed or was saved as a project", () => {
    expect(hasRecentWork(draftOf("focus"))).toBe(false);
    expect(hasRecentWork({ ...draftOf("focus"), name: "Tally" })).toBe(true);
    expect(hasRecentWork({ ...draftOf("focus"), projectId: "p1" })).toBe(true);
  });
});

describe("App with Start", () => {
  const model = (status: ModelStatus): HostModel => ({
    complete: async function* () { yield { type: "done" as const }; },
    catalog: async () => status,
  });
  const host = (over: Partial<Host> = {}): Host => ({
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over,
  });
  const studio = () => root.querySelector(".bd-side");
  // The catalog answers after the first frame.
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  it("opens on Start inside Mini, and the studio as before outside it", async () => {
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: model({ access: "ready" }) }) }), root); });
    expect(root.querySelector("h1")?.textContent).toBe("What do you want to make?");
    expect(studio()).toBeNull();
    render(null, root);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host() }), root); });
    expect(root.querySelector(".bd-start")).toBeNull();
    expect(studio()).toBeTruthy();
  });

  it("a deep link skips Start", async () => {
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: model({ access: "ready" }) }), forceOpen: "ship" }), root); });
    expect(root.querySelector(".bd-start")).toBeNull();
  });

  it("Continue <name> opens the draft", async () => {
    const initial = { ...draftOf("focus"), name: "Tally", projectId: "p1" };
    await act(async () => { render(h(App, { initial, host: host({ model: model({ access: "ready" }) }) }), root); });
    await act(async () => { click("Continue Tally"); });
    expect(root.querySelector(".bd-start")).toBeNull();
    expect(root.querySelector(".bd-org")?.textContent).toContain("Tally");
  });

  it("shows the model banner from the catalog, and Choose a model opens Settings › Models", async () => {
    const openView = vi.fn();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: model({ access: "none" }), openView }) }), root); });
    await settle();
    expect(root.textContent).toContain("Builder needs a model to write apps.");
    await act(async () => { click("Choose a model"); });
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "models" } });
  });

  it("Open permissions opens Builder's page in the Library", async () => {
    const openView = vi.fn();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: model({ access: "denied", message: "No grant." }), openView }) }), root); });
    await settle();
    await act(async () => { click("Open permissions"); });
    expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "library", params: expect.objectContaining({ appId: "dev.mini.builder" }) }));
  });

  it("a sent ask opens the working screen with the ask in the chat (the engine run is in working.test.tsx)", async () => {
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: model({ access: "ready" }) }) }), root); });
    await type("A habit tracker");
    await key({ key: "Enter" });
    expect(root.querySelector(".bd-start")).toBeNull();
    expect(root.querySelector(".bd-working")).toBeTruthy();
    expect(root.querySelector('[role="log"]')?.textContent).toContain("A habit tracker");
  });
});
