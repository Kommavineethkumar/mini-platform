// The extension-shaped hole (Labs): the dashed piece and its panel. The panel reads the listing through the runner it is handed, says
// in one sentence what the extension does, and "Use this" opens the part of Mini that does the job; a Labs idea that is off is never
// turned on from here (Settings › Labs opens instead), and a coupon finder gets nothing, said plainly.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listingOf, matchListing } from "../core/extHole";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS, labsExtHole: true });
const tabs = signal<{ tabs: unknown[] }>({ tabs: [] });
const quietToast = vi.fn();
const openView = vi.fn();
const saveSettings = vi.fn();
vi.mock("../state", () => ({ settings, tabs }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../mini", () => ({ mini: { ui: { openView }, settings: { set: saveSettings } } }));

const { HolePanel, HolePiece, holeLabel } = await import("./ExtHole");
const { holeFor, holes, resetExtHoleForTests } = await import("../extHole");

const URL_A = "https://chromewebstore.google.com/detail/x/cjpalhdlnbpafiamejdnhcphjbkeiagm";
const tab = { id: "t1", url: URL_A, title: "Listing - Chrome Web Store", agent: false, control: "person" as const };
const answer = (ogTitle: string, ogDescription: string) => async () => ({ url: URL_A, title: `${ogTitle} - Chrome Web Store`, ogTitle, ogDescription, categories: [] });

let root: HTMLDivElement;
const onMenu = vi.fn();
const onBookmarks = vi.fn();
const onDone = vi.fn();
const panel = async (run: (s: string) => Promise<unknown>) => {
  await act(async () => { render(h(HolePanel, { tab, run, onMenu, onBookmarks, onDone }), root); await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const text = () => root.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} button in: ${text()}`); await act(async () => { b.click(); }); };

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  settings.value = { ...DEFAULT_SETTINGS, labsExtHole: true };
  tabs.value = { tabs: [tab] };
  resetExtHoleForTests();
  for (const f of [quietToast, openView, saveSettings, onMenu, onBookmarks, onDone]) f.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("the piece", () => {
  it("is a dashed hole until it is filled, and says so", async () => {
    const open = vi.fn();
    await act(() => render(h(HolePiece, { hole: undefined, active: false, onOpen: open }), root));
    const b = must(root.querySelector<HTMLButtonElement>("[data-testid=ext-hole]"));
    expect(b.classList.contains("filled")).toBe(false);
    expect(b.getAttribute("aria-label")).toBe(holeLabel(undefined));
    expect(b.textContent).toBe("Extension");
    await act(async () => { b.click(); });
    expect(open).toHaveBeenCalledWith(b);
    await act(() => render(h(HolePiece, { hole: { link: { store: "chrome", key: "k", slug: "" }, state: "ready", filled: "Vault", seq: 1 }, active: true, onOpen: open }), root));
    const f = must(root.querySelector<HTMLButtonElement>("[data-testid=ext-hole]"));
    expect(f.classList.contains("filled")).toBe(true);
    expect(f.textContent).toBe("Vault");
    expect(f.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("the panel", () => {
  it("says it is reading, then one sentence and the built-in that does the job", async () => {
    let done!: (v: unknown) => void;
    await act(async () => { render(h(HolePanel, { tab, run: () => new Promise((r) => { done = r; }), onMenu, onBookmarks, onDone }), root); });
    expect(text()).toContain("Reading the listing on this page");
    await act(async () => { done({ url: URL_A, ogTitle: "Bitwarden Password Manager", ogDescription: "Secures all your passwords.", categories: [] }); await new Promise((r) => setTimeout(r, 0)); });
    expect(root.querySelector("[data-testid=ext-hole-one]")?.textContent).toBe("Bitwarden Password Manager keeps your passwords and fills them in when you sign in.");
    expect(text()).toContain("read from its Chrome Web Store listing");
    expect(text()).toContain("Mini already does this: Vault");
    expect(text()).toContain("nothing on this page installs here");
  });

  it("distinguishes a name-only extension match from a listing it actually read", async () => {
    const title = "Fixture Tab Manager";
    const listingUrl = "https://chromewebstore.google.com/detail/inert-tab-manager-fixture/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const localTab = { ...tab, id: "fixture-provenance", url: listingUrl, title: `${title} - Chrome Web Store` };
    const { readListing } = await import("../core/extHole");
    const link = must(listingOf(listingUrl));
    const guess = readListing(null, link, localTab.title);
    const verified = readListing({ url: listingUrl, ogTitle: title, ogDescription: "Keeps several open tabs tidy.", categories: [] }, link);
    expect(guess).toMatchObject({ name: title, description: "", fromPage: false });
    expect(verified).toMatchObject({ name: title, fromPage: true });
    expect(matchListing(guess).kind?.id).toBe("tabs");
    expect(matchListing(verified).kind?.id).toBe("tabs");

    const run = vi.fn(async (_script: string): Promise<unknown> => { throw new Error("No listing evaluation in this fixture."); });
    const action = vi.fn((): never => { throw new Error("No extension-hole action in this fixture."); });
    // This is only a projection of ready fixture data; the effect does not start any read.
    const isCurrent = () => false;
    const present = async (listing: typeof guess, seq: number) => {
      const ready = { link, state: "ready" as const, listing, match: matchListing(listing), seq };
      await act(() => {
        tabs.value = { tabs: [localTab] };
        holes.value = { [localTab.id]: ready };
        render(h(HolePanel, { tab: localTab, run, isCurrent, onMenu: action, onBookmarks: action, onDone: action }), root);
      });
      expect(holes.peek()[localTab.id]).toBe(ready);
      expect(root.querySelector("[data-testid=ext-hole-one]")).not.toBeNull();
      const offers = [...root.querySelectorAll<HTMLElement>("[data-testid=ext-hole-offer]")].map(row => ({
        title: row.querySelector(".xh-alt-t")?.textContent,
        controls: [...row.querySelectorAll("button")].map(button => button.textContent?.trim()),
      }));
      return { copy: must(root.querySelector("[data-testid=ext-hole-panel]")).textContent ?? "", offers };
    };

    const fallback = await present(guess, 101);
    const accepted = await present(verified, 102);
    expect(accepted.copy).toContain("read from its Chrome Web Store listing");
    expect(accepted.copy).toContain("Fixture Tab Manager groups, saves or puts to sleep the tabs you have open.");
    expect(accepted.offers).toEqual([{ title: "Mini already does this: Snooze", controls: ["Use this"] }]);
    expect(fallback.offers).toEqual(accepted.offers);
    expect(run).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(quietToast).not.toHaveBeenCalled();
    expect({
      tellsYouTheListingWasNotRead: /could(?:n[’']t| not) (?:be )?read|unable to read|listing (?:(?:was |has been )?not|wasn[’']t) read|listing (?:is|was) unreadable/i.test(fallback.copy),
      claimsItReadThePage: /read from its|it read only this page/i.test(fallback.copy),
    }).toEqual({ tellsYouTheListingWasNotRead: true, claimsItReadThePage: false });
  });

  it("Use this opens the app that does the job, and the piece wears its name", async () => {
    await panel(answer("Bitwarden Password Manager", "Secures all your passwords."));
    await press("Use this");
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.vault", view: "main", slot: "pane" });
    expect(holeFor(tab)?.filled).toBe("Vault");
    expect(onDone).toHaveBeenCalled();
  });

  it("does not open an alternative from a listing the tab has left", async () => {
    await panel(answer("Bitwarden Password Manager", "Secures all your passwords."));
    const stale = must(button("Use this"));
    await act(() => {
      tabs.value = { tabs: [{ ...tab, url: "https://different.fixture.invalid/new-page" }] };
      stale.click();
    });
    expect(openView).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(holeFor(tab)?.filled).toBeUndefined();
  });

  it("a Labs idea that is off: says so and opens Settings › Labs, never turning it on", async () => {
    await panel(answer("uBlock Origin", "Finally, an efficient blocker."));
    expect(text()).toContain("X-ray is a Labs idea, and it is off");
    await press("Open Settings › Labs");
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "lab-xray" } });
    expect(saveSettings).not.toHaveBeenCalled();
    expect(settings.value.labsXray).toBe(false);
    expect(holeFor(tab)?.filled).toBeUndefined();
  });

  it("a Labs idea that is on: Use this opens its place in the Browser", async () => {
    settings.value = { ...settings.value, labsXray: true };
    await panel(answer("uBlock Origin", "Finally, an efficient blocker."));
    expect(text()).not.toContain("is a Labs idea, and it is off");
    await press("Use this");
    expect(onMenu).toHaveBeenCalledWith("site");
    expect(openView).not.toHaveBeenCalled();
  });

  it("does not keep an active fill on display while the chosen Lab is off", async () => {
    const localTab = { ...tab, id: "synthetic-summary", title: "Fixture Page Summariser",
      url: "https://chromewebstore.google.com/detail/inert-summary-fixture/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
    const listing = { store: "chrome" as const, name: localTab.title, description: "Summarises an article.",
      categories: [], fromPage: false };
    const seeded = {
      link: must(listingOf(localTab.url)), state: "ready" as const, listing, match: matchListing(listing),
      filled: "Rewritten for you", seq: 41,
    };
    const run = vi.fn(async () => { throw new Error("No listing evaluation in this fixture"); });
    const openPiece = vi.fn();
    function Display() {
      return h("div", {}, h(HolePiece, { hole: holeFor(localTab), active: true, onOpen: openPiece }),
        h(HolePanel, { tab: localTab, run, onMenu, onBookmarks, onDone }));
    }
    const piece = () => must(root.querySelector<HTMLButtonElement>("[data-testid=ext-hole]"));
    const offer = (name: string) => must([...root.querySelectorAll<HTMLElement>("[data-testid=ext-hole-offer]")]
      .find(row => row.querySelector(".xh-alt-t")?.textContent?.includes(name)));
    await act(async () => {
      settings.value = { ...settings.value, labsRewrite: true };
      tabs.value = { tabs: [localTab] };
      holes.value = { [localTab.id]: seeded };
      render(h(Display, {}), root);
    });
    expect(piece().classList.contains("filled")).toBe(true);
    expect(piece().textContent).toBe("Rewritten for you");
    expect(offer("Rewritten for you").textContent).toContain("Rewritten for you fills the hole");
    const recipe = offer("Summarise this page");
    const recipeText = recipe.textContent;
    expect(recipe.querySelector("button")?.textContent).toBe("Use this");

    await act(() => { settings.value = { ...settings.value, labsRewrite: false }; });
    const lab = offer("Rewritten for you");
    expect(lab.querySelector(".xh-off")?.textContent).toContain("it is off");
    const off = { piece: piece().textContent, filled: piece().classList.contains("filled"), texts: lab.textContent,
      buttons: [...lab.querySelectorAll("button")].map(btn => btn.textContent) };
    expect(offer("Summarise this page")).toBe(recipe);
    expect(recipe.textContent).toBe(recipeText);
    expect(holes.peek()[localTab.id]).toBe(seeded);
    await act(() => { settings.value = { ...settings.value, labsRewrite: true }; });
    expect(piece().classList.contains("filled")).toBe(true);
    expect(piece().textContent).toBe("Rewritten for you");
    expect(offer("Rewritten for you").textContent).toContain("Rewritten for you fills the hole");
    expect(offer("Summarise this page")).toBe(recipe);
    expect(recipe.textContent).toBe(recipeText);
    expect(holes.peek()[localTab.id]).toBe(seeded);

    expect(run).not.toHaveBeenCalled();
    expect(openPiece).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
    expect(onMenu).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onBookmarks).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(off.buttons).toContain("Open Settings › Labs");
    expect(off.buttons).toContain("Take it out");
    expect(off.texts).not.toContain("Rewritten for you fills the hole");
    expect(off.piece).toBe("Extension");
    expect(off.filled).toBe(false);
  });

  it("a recipe is opened in Recipes to look at, not run", async () => {
    await panel(answer("Pocket", "Save articles to read later."));
    await press("Use this");
    expect(onBookmarks).toHaveBeenCalled();
    await panel(answer("Pocket", "Save articles to read later."));
    const second = must([...root.querySelectorAll<HTMLButtonElement>("[data-testid=ext-hole-offer] button")].at(-1));
    expect(second.textContent).toBe("Use this");
    await act(async () => { second.click(); });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { recipeId: "read-later-digest" } });
  });

  it("a tab manager opens More, where Snooze is, and the filled piece can be taken out", async () => {
    await panel(answer("OneTab", "Reduce tab clutter."));
    await press("Use this");
    expect(onMenu).toHaveBeenCalledWith("more");
    expect(quietToast).toHaveBeenCalledWith("Snooze this tab is in More.");
    expect(text()).toContain("Snooze fills the hole");
    await press("Take it out");
    expect(holeFor(tab)?.filled).toBeUndefined();
  });

  it("a coupon finder is matched to nothing, and says why, with nothing to press", async () => {
    await panel(answer("Coupon Hawk", "Tries coupon codes on checkout pages."));
    expect(root.querySelector("[data-testid=ext-hole-none]")?.textContent).toContain("Nothing fills this hole");
    expect(text()).toContain("nothing in Mini changes prices, tries codes at checkout or pays for you");
    expect(button("Use this")).toBeUndefined();
    expect(root.querySelectorAll("[data-testid=ext-hole-offer]")).toHaveLength(0);
  });

  it("nothing matched: says so plainly, quoting the listing's own words", async () => {
    await panel(answer("Weather Now", "Shows the forecast in a new tab. Free."));
    expect(text()).toContain("Weather Now, in its listing's words: “Shows the forecast in a new tab.”");
    expect(text()).toContain("No built-in for this yet");
    expect(button("Use this")).toBeUndefined();
  });

  it("a translator has no built-in yet, and says so", async () => {
    await panel(answer("Google Translate", "View translations easily."));
    expect(text()).toContain("Mini has no translator built in yet");
  });
});
