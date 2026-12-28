// @vitest-environment happy-dom
// The no-code view (Labs `labsNoCode`, docs/design/builder-no-code.md): one switch brings the ways to change an app by hand.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { NO_CODE_BRINGS, noCodeOn, withNoCode } from "../src/core/noCode";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import manifest from "../manifest.json";

describe("withNoCode", () => {
  it("brings every way to change an app by hand, and what goes with them", () => {
    const on = withNoCode({ labsNoCode: true, labsLook: null, labsTrail: false, theme: "x" });
    for (const key of ["labsPointAt", "labsWords", "labsLook", "labsCompare", "labsIdeas", "labsLineUp", "labsAskAbout"]) expect(on[key as keyof typeof on], key).toBe(true);
    expect(on).toMatchObject({ labsNoCode: true, labsTrail: false, theme: "x" });
  });

  it("keeps what a person chose for one tool, on or off", () => {
    expect(withNoCode({ labsNoCode: true, labsLook: false, labsWords: true })).toMatchObject({ labsLook: false, labsWords: true, labsPointAt: true, labsCompare: true });
    expect(withNoCode({ labsNoCode: false, labsLook: true, labsWords: null })).toEqual({ labsNoCode: false, labsLook: true, labsWords: null });
  });

  it("leaves the settings alone while it is off, so each switch works by itself", () => {
    const alone = { labsWords: true, labsNoCode: false };
    expect(withNoCode(alone)).toBe(alone);
    expect(withNoCode(undefined)).toBeUndefined();
    expect(withNoCode(null)).toBeNull();
    expect(noCodeOn({ labsNoCode: "true" })).toBe(false);
  });

  it("names only settings Builder has, and none of them has a default, so no choice yet is not off", () => {
    const has = new Map(manifest.settings.map((s) => [s.key, "default" in s]));
    for (const key of NO_CODE_BRINGS) expect(has.get(key), key).toBe(false);
  });
});

describe("Builder with the no-code view on", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

  const page = (title: string) => `<!doctype html><html lang="en"><head><title>Tally</title></head><body><h1>${title}</h1></body></html>`;
  // App first: the ways to work are in the header, their tools and how the app is shown in the row under the app.
  const names = () => [...root.querySelectorAll(".bd-stage-bar button, .bd-work-mode button, .bd-under-end button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const selected = (name: string) => button(name)?.getAttribute("aria-selected") === "true";
  async function until(check: () => boolean) {
    for (let i = 0; i < 100 && !check(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(check()).toBe(true);
  }
  let settings: (s: Record<string, unknown>) => void;
  async function open(labs: Record<string, unknown>, ready = "", chatOpen?: Host["chatOpen"]) {
    let app = await commit(undefined, { html: page("One"), header: { name: "Tally", description: "Count.", icon: "check", permissions: [] }, ask: "A tally", status: "done", at: 1 });
    app = await commit(app, { html: page("Two"), ask: "Call it two", status: "done", at: 2 });
    const host: Host = {
      store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
      settings: () => labs, onSettings: (f) => { settings = f; }, ...(chatOpen ? { chatOpen } : {}),
    };
    await act(async () => { render(h(App, { initial: { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] }, host }), root); });
    const resume = root.querySelector<HTMLButtonElement>(".bd-start-continue");
    if (resume) await act(async () => { resume.click(); });
    await until(() => (ready ? root.querySelector(ready) !== null : names().length > 0));
  }

  it("gives the box to ask a row of its own once the window is too narrow for one row, sooner with larger text", async () => {
    const was = window.innerWidth, wide = (px: number) => act(async () => { Object.defineProperty(window, "innerWidth", { value: px, configurable: true }); window.dispatchEvent(new Event("resize")); });
    const tight = () => root.querySelector(".bd-working")?.hasAttribute("data-tight");
    try {
      await wide(1000);
      await open({ labsNoCode: true });
      expect(tight()).toBe(false);
      await wide(760);
      expect(tight()).toBe(true);
      document.documentElement.style.setProperty("--text-scale", "1.25");
      await wide(1001);
      expect(tight()).toBe(true);
    } finally { document.documentElement.style.removeProperty("--text-scale"); await wide(was); }
  });

  it("has Try it and Edit in the header, Compare in the View menu, and Esc leaves Edit", async () => {
    await open({ labsNoCode: true });
    expect(names()).toEqual(["Try it", "Edit", "Test", "View"]);
    await act(async () => { button("View")?.click(); });
    const items = () => [...document.querySelectorAll("[role^=menuitem]")].map((m) => m.textContent?.trim());
    expect(items()).toEqual(expect.arrayContaining(["Full width", "Tablet", "Phone", "With sample data", "Compare versions", "Reload the app"]));
    await act(async () => { button("View")?.click(); });
    await act(async () => { button("Edit")?.click(); });
    expect(button("Select a part")?.getAttribute("aria-pressed")).toBe("true");
    expect(names()).not.toContain("View");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(selected("Try it")).toBe(true);
    expect(button("Select a part")).toBeUndefined();
  });

  it("the button under the app says that it opens the chat, not only a number of versions", async () => {
    await open({ labsNoCode: true });
    expect(button("Chat and versions")?.title).toBe("What you asked for, and the 2 versions it made");
    await act(async () => { button("Chat and versions")?.click(); });
    expect(button("Chat and versions")).toBeUndefined();
    expect(root.querySelector('[aria-label="Chat width"]')).toBeTruthy();
    await act(async () => { button("Hide the chat")?.click(); });
    expect(button("Chat and versions")).toBeTruthy();
  });

  it("opens with the chat as the person left it, kept in Builder's own storage", async () => {
    const set = vi.fn(async () => {});
    await open({ labsNoCode: true }, "", { kept: true, set });
    expect(button("Hide the chat")).toBeTruthy();
    await act(async () => { button("Hide the chat")?.click(); });
    expect(button("Chat and versions")).toBeTruthy();
    expect(set).toHaveBeenLastCalledWith(false);
  });

  it("in a narrow window keeps everything on the row of App and Chat, with a View menu that has no sizes", async () => {
    const was = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 500 });
    try {
      await open({ labsNoCode: true }, ".bd-work-side button");
      const row = () => [...root.querySelectorAll(".bd-work-side button")].map((b) => b.textContent?.trim());
      await until(() => row().includes("View"));
      expect(row()).toEqual(["App", "Chat", "Try it", "Edit", "Test", "View"]);
      expect(root.querySelector(".bd-stage-bar")).toBeNull();
      await act(async () => { button("View")?.click(); });
      const items = [...document.querySelectorAll("[role^=menuitem]")].map((m) => m.textContent?.trim());
      expect(items).toEqual(["With sample data", "Compare versions", "Reload the app"]);
      await act(async () => { button("View")?.click(); });
      await act(async () => { button("Edit")?.click(); });
      expect(row()).toEqual(["App", "Chat", "Try it", "Edit", "Select a part", "Style"]);
    } finally { Object.defineProperty(window, "innerWidth", { configurable: true, value: was }); }
  });

  it("leaves out the one tool a person turned off", async () => {
    await open({ labsNoCode: true, labsLook: false });
    await act(async () => { button("Edit")?.click(); });
    expect(names()).toEqual(expect.arrayContaining(["Try it", "Select a part"]));
    expect(names()).not.toContain("Style");
  });

  it("follows the switch when it changes in Settings, and starts from Try it after Apps", async () => {
    await open({});
    expect(names()).not.toContain("Edit");
    expect(names()).not.toContain("Compare");
    await act(async () => { settings({ labsNoCode: true }); });
    await act(async () => { button("Edit")?.click(); });
    expect(selected("Edit")).toBe(true);
    await act(async () => { button("Apps")?.click(); });
    await act(async () => { root.querySelector<HTMLButtonElement>(".bd-start-continue")?.click(); });
    await until(() => names().length > 0);
    expect(selected("Try it")).toBe(true);
    await act(async () => { settings({ labsNoCode: false }); });
    expect(names()).not.toContain("Edit");
  });
});
