// @vitest-environment happy-dom
// App pictures (Labs): Start's "Your apps" shows each app's own first screen, drawn in a sealed frame with its scripts taken out.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { type KvLike, Store } from "../src/core/persist";
import { accentOf } from "../src/core/accent";
import { pictureDoc, pictureOf, picturesOn } from "../src/core/pictures";
import { App, type Host } from "../src/ui/App";
import { StartScreen } from "../src/ui/StartScreen";

const SHOP = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=https://example.com"><base href="https://example.com/"><link rel="stylesheet" href="https://example.com/a.css"><style>:root { --accent: #E4572E; }</style><script>alert(1)</script></head><body onload="go()"><h1 onclick='x()'>Shop</h1><iframe src="https://example.com"></iframe><embed src="x.swf"><script src="https://example.com/x.js"></script><button onmouseover=steal()>Buy</button></body></html>`;

describe("the picture of an app", () => {
  it("is off unless the switch is on", () => {
    expect(picturesOn(undefined)).toBe(false);
    expect(picturesOn({ labsAppPictures: 1 })).toBe(false);
    expect(picturesOn({ labsAppPictures: true })).toBe(true);
  });

  it("takes out scripts, frames, embeds, event attributes and anything that would go to the network", () => {
    const doc = pictureDoc(SHOP);
    for (const gone of ["<script", "alert(1)", "<iframe", "<embed", "onload", "onclick", "onmouseover", "<base", "<link", "refresh"]) {
      expect(doc).not.toContain(gone);
    }
    expect(doc).toContain("<h1>Shop</h1>");
    expect(doc).toContain("<button>Buy</button>");
  });

  it("puts the content policy first in the head, or first of all when there is no head", () => {
    expect(pictureDoc(SHOP)).toMatch(/<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'/);
    expect(pictureDoc("<h1>Hi</h1>").startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
  });

  it("is drawn in Mini's look, as the preview is, with the app's own styles after it", () => {
    const doc = pictureDoc(SHOP);
    expect(doc.match(/<style data-mini-app-kit/g)).toHaveLength(1);
    expect(doc).toContain("var(--card)");
    expect(doc.indexOf("<style data-mini-app-kit")).toBeLessThan(doc.indexOf("--accent: #E4572E"));
    // A screen the preview already drew brings its look with it.
    expect(pictureDoc(doc).match(/<style data-mini-app-kit/g)).toHaveLength(1);
  });

  it("reads the app's own accent colour when it names a plain one", () => {
    expect(accentOf(SHOP)).toBe("#e4572e");
    expect(accentOf(":root { --accent: var(--brand); }")).toBeUndefined();
    expect(accentOf(":root{--accent:#abc}")).toBe("#abc");
  });

  it("has nothing to draw without html", () => {
    expect(pictureOf(undefined)).toBeUndefined();
    expect(pictureOf("  ")).toBeUndefined();
    expect(pictureOf(SHOP)?.accent).toBe("#e4572e");
  });
});

describe("Your apps with pictures", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const apps = [{ id: "a", name: "Shop", blueprint: "focus", updatedAt: Date.now() }, { id: "b", name: "Notes", blueprint: "focus", updatedAt: Date.now() }];

  it("shows a sealed picture for an app that has one, and the letter for the rest", async () => {
    const pic = pictureOf(SHOP);
    if (!pic) throw new Error("no picture");
    await act(async () => { render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, apps, pictures: { a: pic } }), root); });
    const cards = [...root.querySelectorAll(".bd-app")];
    const frame = cards[0]?.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("");
    expect(frame?.getAttribute("tabindex")).toBe("-1");
    expect(frame?.closest("[aria-hidden]")).not.toBeNull();
    expect(frame?.getAttribute("srcdoc")).not.toContain("<script");
    expect(cards[0]?.getAttribute("style")).toContain("--app-accent");
    expect(cards[1]?.querySelector("iframe")).toBeNull();
    // Open is still the one way in, by keyboard or screen reader.
    expect(cards[0]?.querySelector(".bd-app-open")?.textContent).toContain("Shop");
  });

  it("shows no pictures with the switch off", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, apps }), root); });
    expect(root.querySelector("iframe")).toBeNull();
    expect(root.querySelector(".has-pics")).toBeNull();
  });

  it("in the App: reads each kept app once and draws it", async () => {
    const memory = new Map<string, unknown>();
    const kv: KvLike = { get: async (k) => memory.get(k), set: async (k, v) => { memory.set(k, v); } };
    const store = new Store(kv);
    const header: AppHeader = { name: "Shop", description: "Sell.", icon: "check", permissions: [] };
    const app = await commit(undefined, { html: SHOP, header, ask: "A shop", status: "done", at: 1 });
    await store.save({ ...withApp(draftOf("focus"), app), projectId: "p1", name: "Shop" });
    const model: HostModel = { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
    const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
    const host = (on: boolean): Host => ({
      store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model, smoke, settings: () => ({ labsAppPictures: on }),
    });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(true) }), root); });
    for (let i = 0; i < 50 && !root.querySelector(".bd-app iframe"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const frame = root.querySelector(".bd-app iframe");
    expect(frame?.getAttribute("srcdoc")).toContain("<h1>Shop</h1>");
    render(null, root);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(false) }), root); });
    for (let i = 0; i < 50 && !root.querySelector(".bd-app"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(root.querySelector(".bd-app")).not.toBeNull();
    expect(root.querySelector(".bd-app iframe")).toBeNull();
  });
});
