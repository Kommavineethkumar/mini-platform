// @vitest-environment happy-dom
// Start (build plan §2, phase U1): one question, one box, starters for work, the open app first, and the way back to other work.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostModel, ModelStatus } from "../src/core/app/model";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { draftOf } from "../src/core/blueprints";
import { APP_IDEAS } from "../src/core/appIdeas";
import { HOME_STARTERS, WORK_STARTERS } from "../src/core/examples";
import { Store } from "../src/core/persist";
import { rowOf } from "../src/core/sideRows";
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
    expect(box().placeholder).toBe("For example, an equipment log that shows who has what and when it is due back");
    expect(button("Make it")).toBeTruthy();
    const cards = [...root.querySelectorAll(".bd-start-card")];
    expect(cards.map((c) => c.querySelector(".bd-start-card-name")?.textContent)).toEqual(WORK_STARTERS.map((x) => x.label));
    // Each card says what you would get, not only a name.
    expect(cards.map((c) => c.querySelector(".bd-start-card-gives")?.textContent)).toEqual(WORK_STARTERS.map((x) => x.gives));
    expect(cards).toHaveLength(6);
    // A card is its app drawn small. The drawing is only a look: the button is named by the starter and described by what it gives.
    for (const [i, c] of cards.entries()) {
      expect(c.querySelector('[aria-hidden="true"] svg text')?.textContent).toBe(WORK_STARTERS[i].label);
      expect(document.getElementById(c.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(WORK_STARTERS[i].label);
      expect(document.getElementById(c.getAttribute("aria-describedby") ?? "")?.textContent).toBe(WORK_STARTERS[i].gives);
    }
    expect(new Set(cards.map((c) => c.querySelector("svg")?.innerHTML)).size).toBe(6);
    expect(button("Clear")).toBeUndefined();
    expect(root.textContent).not.toContain("Continue");
    expect(root.querySelector(".banner, [role=status]")).toBeNull();
  });

  it("a starter fills the box with its whole brief and focuses it, and never sends", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start(); });
    const card = [...root.querySelectorAll<HTMLButtonElement>(".bd-start-card")][1];
    await act(async () => { card.click(); });
    expect(box().value).toBe(WORK_STARTERS[1].text);
    expect(root.querySelector(".bd-start-hint")?.textContent).toBe("Change any of it first, or make it as it is");
    expect(document.activeElement).toBe(box());
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it("ideas made from the apps on this Mini take the place of some starters, say which apps they use, and only fill the box", async () => {
    let props!: StartScreenProps;
    const ideas = APP_IDEAS.slice(0, 2).map((i) => ({ ...i, apps: ["Schedule", "Board"] }));
    await act(async () => { props = start({ appIdeas: ideas }); });
    const cards = [...root.querySelectorAll<HTMLButtonElement>(".bd-start-card")];
    expect(cards.map((c) => c.querySelector(".bd-start-card-name")?.textContent)).toEqual([...ideas, ...WORK_STARTERS.slice(0, 4)].map((x) => x.label));
    const named = (c: Element | undefined, by: string) => document.getElementById(c?.getAttribute(by) ?? "")?.textContent;
    expect(named(cards[0], "aria-labelledby")).toBe("My day");
    expect(named(cards[0], "aria-describedby")).toBe("Uses Schedule and Board");
    expect(cards[0]?.querySelector('[aria-hidden="true"] svg text')?.textContent).toBe("My day");
    await act(async () => { cards[0]?.click(); });
    expect(box().value).toBe(ideas[0]?.text);
    expect(root.querySelector(".bd-start-hint")?.textContent).toBe("Change any of it first, or make it as it is");
    expect(props.onSend).not.toHaveBeenCalled();
    // Without a model an idea has nothing to make it with: the ready-made apps are offered, all six.
    act(() => render(null, root));
    await act(async () => { start({ appIdeas: ideas, model: { access: "none" }, onUseReady: vi.fn() }); });
    expect([...root.querySelectorAll(".bd-start-card-name")].map((c) => c.textContent)).toEqual(WORK_STARTERS.map((x) => x.label));
  });

  it("the starters are briefs for a real app: what it keeps, search or filter, editing, and nothing Mini cannot do", () => {
    for (const { label, text } of WORK_STARTERS) {
      expect(text, label).toMatch(/\bKeep each\b/);
      expect(text, label).toMatch(/\b(search|filter)\b/);
      expect(text, label).toMatch(/\bedit\b/);
      expect(text, label).toMatch(/\b(widget|remind)\b/i);
      // A workspace can keep an app's records together (docs/design/builder-team-data.md); Mini draws the way to turn it on, and
      // there is no sign-in, no inviting and nothing only some people may do.
      expect(text, label).not.toMatch(/\b(share|sync|sign in|invite|approve|only managers|private)\b/i);
    }
  });

  it("keeps the ideas for home behind More ideas, shown in place", async () => {
    await act(async () => { start(); });
    expect(root.querySelector(".bd-start-chips")).toBeNull();
    expect(button("More ideas")?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { click("More ideas"); });
    expect([...root.querySelectorAll(".bd-start-chips button")].map((b) => b.textContent?.trim())).toEqual(HOME_STARTERS.map((x) => x.label));
    await act(async () => { click("Shopping list"); });
    expect(box().value).toBe(HOME_STARTERS[1].text);
    await act(async () => { click("Fewer ideas"); });
    expect(root.querySelector(".bd-start-chips")).toBeNull();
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

  it("puts the open app first as a card marked Last open, in place of Continue; pressing it goes on with it", async () => {
    const onOpenApp = vi.fn();
    const kept = (id: string, name: string, updatedAt: number) => ({ id, name, blueprint: "focus", updatedAt });
    let props!: StartScreenProps;
    await act(async () => { props = start({ recent: "Tally", openId: "b", onOpenApp, apps: [kept("a", "Chores", 3), kept("b", "Tally", 2), kept("c", "Leave", 1)] }); });
    const cards = [...root.querySelectorAll(".bd-app")];
    expect(cards.map((c) => c.querySelector(".bd-app-name")?.textContent)).toEqual(["Tally", "Chores", "Leave"]);
    expect(cards.map((c) => c.textContent?.includes("Last open"))).toEqual([true, false, false]);
    expect(button("Continue Tally")).toBeUndefined();
    await act(async () => { cards[0].querySelector<HTMLButtonElement>(".bd-app-open")?.click(); });
    expect(props.onContinue).toHaveBeenCalledOnce();
    expect(onOpenApp).not.toHaveBeenCalled();
    await act(async () => { cards[1].querySelector<HTMLButtonElement>(".bd-app-open")?.click(); });
    expect(onOpenApp).toHaveBeenCalledWith("a");
  });

  it("in a project (labs), its apps come first under its name, and leaving it puts the list back", async () => {
    const kept = (id: string, name: string, updatedAt: number) => ({ id, name, blueprint: "focus", updatedAt });
    const parts = () => [...root.querySelectorAll(".bd-apps-part, .bd-app-name")].map((e) => e.textContent);
    await act(async () => { start({ apps: [kept("a", "Chores", 3), kept("b", "Tally", 2)] }); });
    expect(parts()).toEqual(["Chores", "Tally"]);
    await act(async () => { setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids: [rowOf("b")] })); });
    expect(parts()).toEqual(["In Lisbon", "Tally", "Other apps", "Chores"]);
    await act(async () => { setProjectHere(null); });
    expect(parts()).toEqual(["Chores", "Tally"]);
  });

  it("the first time, one quiet line stands where the apps will be, with no heading over it", async () => {
    await act(async () => { start({ apps: [] }); });
    expect(root.querySelector("#bd-apps-h")).toBeNull();
    expect(root.textContent).toContain("Apps you make are kept here");
  });

  it("still says why an app could not be opened when none are kept", async () => {
    await act(async () => { start({ apps: [], notice: "This project could not be found." }); });
    expect(root.textContent).toContain("This project could not be found.");
  });

  it("without a model: says so by the box and opens the ways to one", async () => {
    const onChooseModel = vi.fn();
    await act(async () => { start({ model: { access: "none" }, onChooseModel }); });
    expect(root.textContent).toContain("Builder needs a model to write it.");
    await act(async () => { click("Connect a model"); });
    expect(onChooseModel).toHaveBeenCalledOnce();
  });

  it("without a model the box has one button, and it says what it does; it leads once there are words", async () => {
    await act(async () => { start({ model: { access: "none" }, onChooseModel: vi.fn() }); });
    const connect = () => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === "Connect a model");
    expect(connect()).toHaveLength(1);
    expect(connect()[0]?.closest(".bd-start-foot")).toBeTruthy();
    expect(button("Make it")).toBeUndefined();
    expect(root.querySelector(".bd-start-hint")?.textContent).toBe("");
    expect(connect()[0]?.classList.contains("primary")).toBe(false);
    await type("A habit tracker");
    expect(connect()[0]?.classList.contains("primary")).toBe(true);
    expect(root.querySelector(".bd-start-hint")?.textContent).toBe("Connect a model first. Your words stay here.");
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
    expect(button("Connect a model")).toBeUndefined();
  });
});

describe("hasRecentWork", () => {
  it("is false for an untouched blueprint and true once it changed or was saved as a project", () => {
    expect(hasRecentWork(draftOf("focus"))).toBe(false);
    expect(hasRecentWork({ ...draftOf("focus"), name: "Tally" })).toBe(true);
    expect(hasRecentWork({ ...draftOf("focus"), projectId: "p1" })).toBe(true);
  });
});

const CONNECT = { app: "core", view: "settings", params: { section: "models", row: "add-provider", connect: "found" } };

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

  it("says it needs a model from the catalog, and Connect a model opens Mini's sheet", async () => {
    const openView = vi.fn();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: model({ access: "none" }), openView }) }), root); });
    await settle();
    expect(root.textContent).toContain("Builder needs a model to write it.");
    await act(async () => { click("Connect a model"); });
    expect(openView).toHaveBeenCalledWith(CONNECT);
  });

  it("without a model, Make it keeps the words and makes no empty app; coming back with a model takes the notice away", async () => {
    let access: "none" | "ready" = "none";
    const openView = vi.fn();
    const app = host({ model: { ...model({ access: "none" }), catalog: async () => ({ access }) }, openView });
    const create = vi.spyOn(app.store, "create");
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: app }), root); });
    await settle();
    await type("A habit tracker");
    await key({ key: "Enter" });
    await settle();
    expect(create).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLTextAreaElement>(".bd-start-box textarea")?.value).toBe("A habit tracker");
    expect(openView).toHaveBeenCalledWith(CONNECT);
    expect(root.querySelector(".bd-start-hint")?.textContent).toBe("Connect a model first. Your words stay here.");
    access = "ready";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(root.textContent).not.toContain("Builder needs a model");
    expect(root.querySelector<HTMLTextAreaElement>(".bd-start-box textarea")?.value).toBe("A habit tracker");
  });

  it("without a model, a picture makes the ready-made app: a kept app of its own, live beside its chat", async () => {
    const app = host({ model: model({ access: "none" }) });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: app }), root); });
    await settle();
    expect(root.querySelector("#bd-start-ready-h")?.textContent).toBe("Start with one that is ready to use");
    expect(root.querySelector("#bd-start-ideas-h")).toBeNull();
    await act(async () => { root.querySelector<HTMLButtonElement>('[data-picture="follow"]')?.click(); });
    await vi.waitFor(() => { expect(root.querySelector(".bd-start")).toBeNull(); }, { timeout: 15_000 });
    expect(root.textContent).toContain("Your app is ready.");
    const kept = await app.store.projects();
    expect(kept.filter((p) => p.name === "Meeting follow-ups")).toHaveLength(1);
  });

  it("with a model, a picture puts its words in the box, as before", async () => {
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: model({ access: "ready" }) }) }), root); });
    await settle();
    expect(root.querySelector("#bd-start-ready-h")).toBeNull();
    expect(root.querySelector(".bd-start-ideas")).toBeTruthy();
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

it("with apps of the person's own, a narrow window shows one row of ideas until More ideas is pressed", async () => {
  const css = (await import("node:fs")).readFileSync("src/styles.css", "utf8");
  expect(css).toMatch(/@media \(max-width: 720px\) \{ \.bd-start-col:has\(> \.bd-apps\) > \.bd-start-ideas:not\(\[data-more\]\) \.bd-start-cards > li:nth-child\(n \+ 3\) \{ display: none; \} \}/);
  // Two in a row, or three: the third is back at the very width the cards stand three across.
  const three = /@container bd-start-ideas \((min-width: \d+px)\) \{ \.bd \.bd-start-cards \{ grid-template-columns: repeat\(3,/.exec((await import("node:fs")).readFileSync("src/ui/StarterPictures.css", "utf8"))?.[1];
  expect(three).toBeTruthy();
  expect(css).toContain(`@container bd-start-ideas (${three}) { .bd-start-col:has(> .bd-apps) > .bd-start-ideas:not([data-more]) .bd-start-cards > li:nth-child(3) { display: flex; } }`);
  const at = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, apps: [{ id: "a", name: "Tally", blueprint: "quick", updatedAt: 1 }] }), at); });
  const ideas = () => at.querySelector(".bd-start-ideas");
  expect(ideas()?.hasAttribute("data-more")).toBe(false);
  await act(async () => { [...at.querySelectorAll("button")].find((b) => b.textContent === "More ideas")?.click(); });
  expect(ideas()?.hasAttribute("data-more")).toBe(true);
  render(null, at); at.remove();
});
