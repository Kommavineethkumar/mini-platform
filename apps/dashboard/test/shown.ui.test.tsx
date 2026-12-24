// @vitest-environment happy-dom
// Adding a widget shows where it landed, and the catalog says which widgets are on the dashboard already.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Store } from "../src/store";
import { catalogOpen } from "../src/ui/App";
import { modal } from "../src/ui/ctx";
import type { Instance } from "../src/core/types";
import { decl, labHost, mountLab, press, button } from "./labKit";

const root = document.createElement("div");
document.body.append(root);
const DECLS = [decl("dev.mini.notes", "pinned", { title: "Pinned notes" })];
const ITEMS: Instance[] = [
  { id: "g", ref: { t: "builtin", id: "greeting" }, size: "xl" }, { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "xl" },
  { id: "a", ref: { t: "builtin", id: "activity" }, size: "xl" }, { id: "l", ref: { t: "builtin", id: "links" }, size: "m" },
];
let store: Store | undefined;
const scrolls: ScrollToOptions[] = [];
const real = HTMLElement.prototype.scrollTo;
beforeEach(() => { scrolls.length = 0; HTMLElement.prototype.scrollTo = (o?: ScrollToOptions | number) => { if (typeof o === "object") scrolls.push(o); }; });
afterEach(() => { HTMLElement.prototype.scrollTo = real; render(null, root); store?.dispose(); store = undefined; modal.value = null; catalogOpen.value = true; localStorage.clear(); });

async function mount(edit = true): Promise<Store> {
  const m = await mountLab(root, { host: labHost(DECLS), items: ITEMS });
  store = m.store;
  const pane = root.querySelector<HTMLElement>(".scroll");
  if (pane) Object.defineProperty(pane, "clientHeight", { value: 500, configurable: true });
  if (edit) { await act(async () => { m.store.editing.value = true; }); await vi.waitFor(() => { if (!button(/^Add Clock/)) throw new Error("no catalog yet"); }); }
  return m.store;
}
const shown = () => root.querySelector<HTMLElement>(".w[data-shown]");

describe("a widget just added", () => {
  it("is scrolled to and marked, one of the Dashboard's own and an app's alike", async () => {
    const s = await mount();
    await press("Add Clock and date");
    expect(shown()?.dataset.kind).toBe("clock");
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0]?.top).toBeGreaterThan(500);
    await press("Add Pinned notes");
    expect(root.querySelectorAll(".w[data-shown]")).toHaveLength(2);
    expect(scrolls).toHaveLength(2);
    expect(s.showId).toBeNull();
  });

  it("does not move the page when it is added from a suggestion outside editing", async () => {
    const s = await mount(false);
    await act(async () => { s.place({ app: "dev.mini.notes", widget: "pinned", size: "m" }); });
    expect(shown()).toBeNull();
    expect(scrolls).toHaveLength(0);
  });

  it("shows a widget that Undo put back", async () => {
    const s = await mount();
    await press("Remove Quick links");
    await act(async () => { s.undo(); });
    expect(shown()?.dataset.id).toBe("l");
  });
});

describe("the catalog", () => {
  it("says which widgets are on the dashboard already and shows them there; the rest say nothing", async () => {
    await mount();
    const card = (key: string) => root.querySelector<HTMLElement>(`.cat-card[data-entry="${key}"]`);
    expect(card("b:links")?.textContent).toContain("On your dashboard");
    expect(card("b:links")?.getAttribute("aria-label")).toContain("on your dashboard");
    expect(card("b:clock")?.textContent).not.toContain("On your dashboard");
    expect(card("a:dev.mini.notes:pinned")?.textContent).not.toContain("On your dashboard");
    await press("Show Quick links on your dashboard");
    expect(shown()?.dataset.id).toBe("l");
    await press("Remove Quick links");
    expect(card("b:links")?.textContent).not.toContain("On your dashboard");
    await press("Add Pinned notes");
    expect(card("a:dev.mini.notes:pinned")?.textContent).toContain("On your dashboard");
  });
});
