// @vitest-environment happy-dom
// First look in the frame (Builder's labsFirstLook): with the switch off nothing shows; on, the focused pane of an app whose manifest
// has an `intro` gets one card under its header that holds occlusion, names itself for screen readers, steps through its notes with
// Next, and goes with Got it or Escape, keeping what was shown as seen on this device so it does not come back for that version. A new
// version, a view-only note on its view, a sidebar panel and Builder's switch arriving by event are covered too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FirstLook, firstLookOn, firstLookSeen, resetFirstLookForTest, wireFirstLook } from "./FirstLook";
import { apps, eventTaps, focusedId, layout } from "../state/store";
import { installOcclusion, occlusionReasons } from "../state/occlusion";
import { BUILDER_LAB_APP } from "../state/labs";
import { api } from "../api/client";
import { SEEN_KEY } from "../state/firstLook";
import type { ShellLayout } from "../state/layout";
import { BUILTIN_PACKS, themePackPref } from "../state/themePack";
import { must } from "../testSupport";

const N = "dev.acme.notes";
const INTRO = {
  badge: "New",
  notes: [
    { title: "Notes has a pane", body: "Open it beside your mail." },
    { title: "Tags", body: "Tag a note from the list.", view: "list" },
    { title: "Share", body: "Send a note to a teammate." },
  ],
};
const app = (version = "1.0.0", intro: unknown = INTRO) => ({
  id: N, version, enabled: true,
  manifest: { name: "Notes", version, views: [{ id: "main", title: "Notes", slots: ["pane"] }, { id: "list", title: "List", slots: ["pane"] }], entry: {}, actions: [], intro },
}) as never;
const one = (viewId = "main", slot: "pane" | "sidebar-panel" = "pane"): ShellLayout => ({ mode: 1, items: [{ id: "a", appId: N, viewId, slot }] });

const card = () => document.querySelector<HTMLElement>(".flk");
const title = () => document.querySelector(".flk-title")?.textContent;
const button = () => document.querySelector<HTMLButtonElement>(".flk-btn");
const press = () => act(() => { button()!.click(); });
const esc = () => act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const stored = () => JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}");

let root: HTMLElement;
let pane: HTMLElement;
/** Where the mocked pane's `.pbody` starts (null: the pane has no body box on screen). */
let bodyTop: number | null = null;
let opener: HTMLButtonElement;
const mount = () => act(() => render(h(FirstLook, {}), root));

beforeEach(() => {
  installOcclusion();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.removeItem(SEEN_KEY);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const box = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;
    if (this.dataset?.pane) return box(300, 40, 900, 700);
    if (this.classList?.contains("pbody") && bodyTop !== null) return box(300, bodyTop, 900, 740 - bodyTop);
    return this.classList?.contains("phead") ? box(300, 40, 900, 36) : box(0, 0, 0, 0);
  });
  pane = document.createElement("section");
  pane.className = "pane";
  pane.dataset.pane = "a";
  const head = document.createElement("div");
  head.className = "phead";
  opener = document.createElement("button");
  opener.textContent = "Notes";
  head.append(opener);
  pane.append(head);
  document.body.append(pane);
  root = document.createElement("div");
  document.body.append(root);
  apps.value = [app()];
  layout.value = one();
  focusedId.value = "a";
});
afterEach(() => {
  act(() => render(null, root));
  root.remove(); pane.remove();
  act(() => { resetFirstLookForTest(); });
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  bodyTop = null; themePackPref.value = null;
  localStorage.removeItem(SEEN_KEY);
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("switch", () => {
  it("off: no card and no hold, even for an app with an intro", () => {
    mount();
    expect(card()).toBeNull();
    expect(occlusionReasons.value).not.toContain("first-look");
  });

  it("asks for Builder's switch only once Builder is installed", async () => {
    const read = vi.spyOn(api, "settings").mockResolvedValue({ labsFirstLook: true });
    wireFirstLook();
    await act(async () => { await Promise.resolve(); });
    expect(read).not.toHaveBeenCalled();
    expect(firstLookOn.value).toBe(false);
    await act(async () => { apps.value = [app(), { id: BUILDER_LAB_APP, version: "1.0.0", enabled: true, manifest: { name: "Builder", version: "1.0.0", views: [], entry: {}, actions: [] } } as never]; await Promise.resolve(); });
    expect(read).toHaveBeenCalledWith(BUILDER_LAB_APP);
    expect(firstLookOn.value).toBe(true);
  });

  it("does not bring the card back when an older read answers after the lab is turned off", async () => {
    let settleRead: ((s: Record<string, unknown>) => void) | undefined;
    const held = new Promise<Record<string, unknown>>((resolve) => { settleRead = resolve; });
    const read = vi.spyOn(api, "settings").mockReturnValueOnce(held);
    apps.value = [app(), { id: BUILDER_LAB_APP, version: "1.0.0", enabled: true, manifest: { name: "Builder", version: "1.0.0", views: [], entry: {}, actions: [] } } as never];
    wireFirstLook();
    mount();
    expect(read).toHaveBeenCalledExactlyOnceWith(BUILDER_LAB_APP);

    const setting = (on: boolean, at: number) => act(() => {
      for (const tap of eventTaps) tap({ type: "app.settings", at, appId: BUILDER_LAB_APP, settings: { labsFirstLook: on } });
    });
    setting(true, 1);
    expect(card()).not.toBeNull();
    setting(false, 2);
    expect(card()).toBeNull();
    expect(occlusionReasons.value).not.toContain("first-look");
    opener.focus();

    await act(async () => {
      must(settleRead, "held settings response")({ labsFirstLook: true });
      await held;
    });
    expect.soft(firstLookOn.value).toBe(false);
    expect.soft(card()).toBeNull();
    expect.soft(occlusionReasons.value).not.toContain("first-look");
    expect.soft(document.activeElement).toBe(opener);
    expect(stored()).toEqual({});

    setting(true, 3);
    expect(firstLookOn.value).toBe(true);
    expect(title()).toBe("Notes has a pane");
    expect(document.activeElement).toBe(button());
  });

  it.each([false, true])("ignores replies after Builder is removed (card already shown: %s)", async (shown) => {
    let settle: ((s: Record<string, unknown>) => void) | undefined;
    const held = new Promise<Record<string, unknown>>((resolve) => { settle = resolve; });
    const read = vi.spyOn(api, "settings").mockReturnValueOnce(held).mockResolvedValue({ labsFirstLook: true });
    const builder = { id: BUILDER_LAB_APP, version: "1.0.0", enabled: true, manifest: { name: "Builder", version: "1.0.0", views: [], entry: {}, actions: [] } } as never;
    apps.value = [app(), builder];
    wireFirstLook();
    mount();
    const enable = () => act(() => {
      for (const tap of eventTaps) tap({ type: "app.settings", at: 1, appId: BUILDER_LAB_APP, settings: { labsFirstLook: true } });
    });
    if (shown) { enable(); expect(card()).not.toBeNull(); }
    act(() => { apps.value = [app()]; });
    expect.soft(card()).toBeNull();
    expect.soft(occlusionReasons.value).not.toContain("first-look");
    opener.focus();
    await act(async () => { must(settle, "held settings")({ labsFirstLook: true }); await held; });
    expect.soft(card()).toBeNull();
    enable();
    expect.soft(card()).toBeNull();
    expect.soft(firstLookOn.value).toBe(false);
    expect.soft(document.activeElement).toBe(opener);
    expect(stored()).toEqual({});
    await act(async () => { apps.value = [app(), builder]; await Promise.resolve(); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(card()).not.toBeNull();
  });

  it("follows Builder's settings event, and ignores another app's", () => {
    apps.value = [app(), { id: BUILDER_LAB_APP } as never];
    wireFirstLook();
    mount();
    act(() => { for (const tap of eventTaps) tap({ type: "app.settings", at: 1, appId: "dev.acme.other", settings: { labsFirstLook: true } }); });
    expect(card()).toBeNull();
    act(() => { for (const tap of eventTaps) tap({ type: "app.settings", at: 2, appId: BUILDER_LAB_APP, settings: { labsFirstLook: true } }); });
    expect(firstLookOn.value).toBe(true);
    expect(card()).not.toBeNull();
    act(() => { for (const tap of eventTaps) tap({ type: "app.settings", at: 3, appId: BUILDER_LAB_APP, settings: { labsFirstLook: false } }); });
    expect(card()).toBeNull();
  });
});

describe("the card", () => {
  beforeEach(() => { firstLookOn.value = true; });

  it("sits under the pane's header, holds occlusion and is labelled by its title and text", () => {
    mount();
    const c = card()!;
    expect(c.hidden).toBe(false);
    expect(c.style.left).toBe("312px");
    expect(c.style.top).toBe(`${40 + 36 + 10}px`);
    expect(occlusionReasons.value).toContain("first-look");
    expect(c.getAttribute("role")).toBe("dialog");
    expect(document.getElementById(c.getAttribute("aria-labelledby")!)?.textContent).toBe("Notes has a pane");
    expect(document.getElementById(c.getAttribute("aria-describedby")!)?.textContent).toBe("Open it beside your mail.");
    expect(document.querySelector(".flk-badge")?.textContent).toBe("New");
    expect(document.activeElement).toBe(button());
  });

  it("steps with Next to Got it, then goes and keeps what it showed as seen", () => {
    mount();
    expect(document.querySelector(".flk-count")?.textContent).toBe("1 of 2");
    expect(button()!.textContent).toBe("Next");
    press();
    expect(title()).toBe("Share");
    expect(document.querySelector(".flk-count")?.textContent).toBe("2 of 2");
    expect(button()!.textContent).toBe("Got it");
    press();
    expect(card()).toBeNull();
    expect(occlusionReasons.value).not.toContain("first-look");
    expect(stored()).toEqual({ [N]: { version: "1.0.0", notes: [0, 2] } });
    act(() => render(null, root));
    mount();
    expect(card()).toBeNull();
  });

  it("says each new note in a status line, staying quiet on the first one the dialog already names", () => {
    mount();
    const status = () => must(must(card(), "card").querySelector('[role="status"]'), "status").textContent;
    expect(status()).toBe("");
    press();
    expect(status()).toBe("Note 2 of 2. Share. Send a note to a teammate.");
  });

  it("has a close button for a series that puts every note of it away, and none on the last note", () => {
    opener.focus();
    mount();
    const close = must(card(), "card").querySelector<HTMLButtonElement>('button[aria-label="Close notes"]');
    expect(close).not.toBeNull();
    act(() => { must(close, "close button").click(); });
    expect(card()).toBeNull();
    expect(firstLookSeen.value[N]).toEqual({ version: "1.0.0", notes: [0, 2] });
    expect(document.activeElement).toBe(opener);
    // A fresh series: on its last note Got it is the only way out, so there is no second close.
    act(() => render(null, root));
    firstLookSeen.value = {};
    mount();
    press();
    expect(must(button(), "button").textContent).toBe("Got it");
    expect(must(card(), "card").querySelector('button[aria-label="Close notes"]')).toBeNull();
  });

  it("goes on Escape, marks the notes seen, and gives focus back", () => {
    opener.focus();
    mount();
    expect(card()).not.toBeNull();
    esc();
    expect(card()).toBeNull();
    expect(firstLookSeen.value[N]).toEqual({ version: "1.0.0", notes: [0, 2] });
    expect(document.activeElement).toBe(opener);
  });

  it("shows a view-only note on its view later, and everything again for a new version", () => {
    mount();
    press(); press();
    act(() => { layout.value = one("list"); });
    expect(title()).toBe("Tags");
    expect(document.querySelector(".flk-count")).toBeNull();
    press();
    expect(card()).toBeNull();
    act(() => { apps.value = [app("1.1.0")]; });
    expect(title()).toBe("Notes has a pane");
  });

  it("shows nothing for a sidebar panel, an app without an intro, or a pane that is not on the page", () => {
    act(() => { layout.value = one("main", "sidebar-panel"); });
    mount();
    expect(card()).toBeNull();
    act(() => { layout.value = one(); apps.value = [app("1.0.0", null)]; });
    expect(card()).toBeNull();
    act(() => { apps.value = [app()]; });
    expect(card()).not.toBeNull();
    pane.remove();
    act(() => { layout.value = { ...one() }; });
    expect(card()!.hidden).toBe(true);
  });

  it("is placed once its pane arrives, when the frame draws the pane after the card", async () => {
    firstLookOn.value = true;
    pane.remove();
    mount();
    expect(card()?.hidden).toBe(true);
    // The pane lands with no layout change to announce it: the frame's own pass, after the card's.
    await act(async () => { document.body.append(pane); await new Promise((r) => setTimeout(r, 0)); });
    expect(card()?.hidden).toBe(false);
    expect(card()?.style.top).toBeTruthy();
    expect(document.activeElement).toBe(button());
  });

  it("says which app is talking, from the manifest's name, as plain text", () => {
    mount();
    expect(document.querySelector(".flk-app")?.textContent).toBe("Notes");
    act(() => { apps.value = [{ ...(app() as object), manifest: { ...(app() as { manifest: object }).manifest, name: "<b>Acme</b> " + "n".repeat(60) } } as never]; });
    const shown = document.querySelector(".flk-app")!;
    expect(shown.querySelector("b")).toBeNull();
    expect([...shown.textContent!].length).toBe(40);
  });

  it("sits under whatever head the frame drew: the room above the pane's body, with no classic header", () => {
    pane.querySelector(".phead")!.remove();
    const body = document.createElement("div");
    body.className = "pbody";
    pane.append(body);
    bodyTop = 40 + 52;
    mount();
    expect(card()!.style.top).toBe(`${40 + 52 + 10}px`);
  });

  it("is placed again when the theme pack's frame changes, and wears Poster's colour pair for its app", () => {
    const body = document.createElement("div");
    body.className = "pbody";
    pane.append(body);
    bodyTop = 40 + 36;
    mount();
    expect(card()!.style.top).toBe(`${40 + 36 + 10}px`);
    expect(card()!.dataset.pair).toBeUndefined();
    const poster = BUILTIN_PACKS.find((p) => p.frame === "poster")!;
    // The frame draws its own head: a taller band that carries the app's colour pair.
    pane.querySelector(".phead")!.remove();
    const band = document.createElement("div");
    band.className = "po-band";
    band.dataset.pair = "3";
    pane.prepend(band);
    bodyTop = 40 + 72;
    act(() => { themePackPref.value = poster.id; });
    expect(card()!.style.top).toBe(`${40 + 72 + 10}px`);
    expect(card()!.dataset.pair).toBe("3");
    // No colour is kept on the card itself: its look is the stylesheet's, through variables.
    expect(card()!.getAttribute("style")).not.toMatch(/color|background|#/);
  });

  it("draws markup in a note as text", () => {
    act(() => { apps.value = [app("1.0.0", { notes: [{ title: "<img src=x onerror=alert(1)>", body: "<a href='https://x.invalid'>go</a>" }] })]; });
    mount();
    expect(title()).toBe("<img src=x onerror=alert(1)>");
    expect(card()!.querySelector("img, a")).toBeNull();
  });
});
