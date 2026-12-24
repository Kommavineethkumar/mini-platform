// @vitest-environment happy-dom
// The no-code view (Labs `labsNoCode`, docs/design/builder-no-code.md): one switch brings the ways to change an app by hand.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { NO_CODE_BRINGS, noCodeOn, withNoCode } from "../src/core/noCode";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import manifest from "../manifest.json";

describe("withNoCode", () => {
  it("brings every way to change an app by hand, and what goes with them", () => {
    const on = withNoCode({ labsNoCode: true, labsLook: false, labsTrail: false, theme: "x" });
    for (const key of ["labsPointAt", "labsWords", "labsLook", "labsCompare", "labsIdeas", "labsLineUp", "labsAskAbout", "labsAppPictures"]) expect(on[key as keyof typeof on], key).toBe(true);
    expect(on).toMatchObject({ labsNoCode: true, labsTrail: false, theme: "x" });
  });

  it("leaves the settings alone while it is off, so each switch works by itself", () => {
    const alone = { labsWords: true, labsNoCode: false };
    expect(withNoCode(alone)).toBe(alone);
    expect(withNoCode(undefined)).toBeUndefined();
    expect(withNoCode(null)).toBeNull();
    expect(noCodeOn({ labsNoCode: "true" })).toBe(false);
  });

  it("names only settings Builder has, and none of them is on by default", () => {
    const has = new Map(manifest.settings.map((s) => [s.key, s.default]));
    for (const key of NO_CODE_BRINGS) expect(has.get(key), key).toBe(false);
  });
});

describe("Builder with the no-code view on", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

  const page = (title: string) => `<!doctype html><html lang="en"><head><title>Tally</title></head><body><h1>${title}</h1></body></html>`;
  const names = () => [...root.querySelectorAll(".bd-stage-bar button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const selected = (name: string) => button(name)?.getAttribute("aria-selected") === "true";
  async function until(check: () => boolean) {
    for (let i = 0; i < 100 && !check(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(check()).toBe(true);
  }
  let settings: (s: Record<string, unknown>) => void;
  async function open(labs: Record<string, unknown>) {
    let app = await commit(undefined, { html: page("One"), header: { name: "Tally", description: "Count.", icon: "check", permissions: [] }, ask: "A tally", status: "done", at: 1 });
    app = await commit(app, { html: page("Two"), ask: "Call it two", status: "done", at: 2 });
    const host: Host = {
      store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
      settings: () => labs, onSettings: (f) => { settings = f; },
    };
    await act(async () => { render(h(App, { initial: { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] }, host }), root); });
    const resume = root.querySelector<HTMLButtonElement>(".bd-start-continue");
    if (resume) await act(async () => { resume.click(); });
    await until(() => names().length > 0);
  }

  it("has Try it, Edit and Compare on the bar, and Esc leaves Edit", async () => {
    await open({ labsNoCode: true, labsPointAt: false });
    expect(names().slice(0, 2)).toEqual(["Try it", "Edit"]);
    expect(names()).toContain("Compare");
    await act(async () => { button("Edit")?.click(); });
    expect(button("Select a part")?.getAttribute("aria-pressed")).toBe("true");
    expect(names()).not.toContain("Compare");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(selected("Try it")).toBe(true);
    expect(button("Select a part")).toBeUndefined();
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
