// @vitest-environment happy-dom
// Flows LIB-10, LIB-24 and LIB-27 in the Library. An app on probation shows "Updated, trying it out" with the time left; Roll back
// (labs.librollback) asks first and puts the earlier version back. Each card names its source, and every source that offers it.
// While a source is offline the sources list says where each stands, and a saved app shows as Offline in place of Install.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry } from "@mini/types";
import { api, HostError, type ShellApp } from "../../api/client";
import { CatalogGrid } from "../library";
import { ProbationNotes } from "../library/ProbationNotes";
import { CatalogSources } from "../library/CatalogSources";
import { sourceRows, type WithSaved } from "../library/savedCatalog";
import { labLibRollBack } from "../../state/labs";
import { probation, resetProbationForTest } from "../../state/probation";
import { toasts } from "../../state/store";

const NOW = Date.UTC(2026, 11, 10, 12);
const buddy = { id: "dev.buddy", version: "1.0.0", scope: { kind: "user" }, sha256: "s1", installedAt: NOW - 6 * 3_600_000, enabled: true, required: false,
  source: "local", dir: "/x", manifest: { name: "Terminal Buddy", publisher: { name: "Mini" }, views: [] } } as unknown as ShellApp;
const entry = (packageId: string, name: string, source: string, o: Partial<WithSaved<CatalogEntry>> = {}) => ({ packageId, name, source, version: "1.0.0", publisher: "Halcyon",
  description: `${name} does one thing`, category: "productivity", scopeKind: source === "local" ? "public" : "org", availability: "available", installed: false, updateAvailable: false, ...o }) as WithSaved<CatalogEntry>;

/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); resetProbationForTest(); labLibRollBack.value = false; });
afterEach(() => { act(() => render(null, root)); root.remove(); resetProbationForTest(); labLibRollBack.value = false; vi.restoreAllMocks(); });
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("probation (LIB-10)", () => {
  const mount = (toast = vi.fn(), onChanged = vi.fn()) => { act(() => render(h(ProbationNotes, { apps: [buddy], onChanged, toast, now: NOW }), root)); return { toast, onChanged }; };

  it("says nothing for an app that is not on probation", () => {
    mount();
    expect(root.textContent).toBe("");
  });

  it("says the new version is being tried out and for how long, with no Roll back while the lab is off", () => {
    probation.value = [{ appId: "dev.buddy", version: "1.0.0", scope: { kind: "user" }, at: NOW - 6 * 3_600_000 }];
    mount();
    const note = root.querySelector("[data-probation='dev.buddy']");
    expect(note?.textContent).toContain("Updated, trying it out.");
    expect(note?.textContent).toContain("Terminal Buddy 1.0.0 is new. Mini is trying it out for 18 more hours");
    expect(button("Roll back")).toBeUndefined();
  });

  it("with the lab on, asks first, then puts the earlier version back and says so", async () => {
    labLibRollBack.value = true;
    probation.value = [{ appId: "dev.buddy", version: "1.0.0", at: NOW }];
    const asked = vi.spyOn(api, "rollBackApp").mockResolvedValue({ rolledBack: true, from: "1.0.0", version: "0.9.2" });
    const { toast, onChanged } = mount();
    await act(async () => { must(button("Roll back")).click(); });
    expect(asked).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Roll back Terminal Buddy?");
    expect(document.body.textContent).toContain("will say you rolled it back");
    expect(document.body.textContent).not.toContain("failing to start");
    const started = vi.spyOn(api, "started");
    const confirm = must([...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Roll back").pop());
    await act(async () => { confirm.click(); await Promise.resolve(); });
    expect(asked).toHaveBeenCalledWith(buddy);
    expect(started).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Terminal Buddy is back on 0.9.2.");
    expect(onChanged).toHaveBeenCalled();
    expect(root.querySelector("[data-probation]")).toBeNull();
  });

  it("dismisses a pending rollback when the lab turns off and requires a fresh confirmation after re-enabling", async () => {
    labLibRollBack.value = true;
    probation.value = [{ appId: "dev.buddy", version: "1.0.0", at: NOW }];
    const asked = vi.spyOn(api, "rollBackApp");
    mount();
    await act(async () => { must(button("Roll back")).click(); });
    expect(document.body.textContent).toContain("Roll back Terminal Buddy?");
    act(() => { labLibRollBack.value = false; });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(button("Roll back")).toBeUndefined();
    expect(root.textContent).toContain("Updated, trying it out.");

    act(() => { labLibRollBack.value = true; });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    const trigger = must(button("Roll back"));
    await act(async () => { trigger.focus(); trigger.click(); });
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(asked).not.toHaveBeenCalled();
  });

  it("does not submit the focused confirmation if the lab turns off before the next render", async () => {
    labLibRollBack.value = true;
    const rows = [{ appId: "dev.buddy", version: "1.0.0", at: NOW }];
    probation.value = rows;
    const asked = vi.spyOn(api, "rollBackApp").mockResolvedValue({ rolledBack: true, from: "1.0.0", version: "0.9.2" });
    const { toast, onChanged } = mount();
    await act(async () => { must(button("Roll back")).click(); });
    const confirm = must([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent?.trim() === "Roll back"));
    expect(document.activeElement).toBe(confirm);
    await act(async () => { labLibRollBack.value = false; confirm.click(); });
    expect(asked).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(probation.value).toEqual(rows);
  });

  const pressRollBack = async () => {
    await act(async () => { must(button("Roll back")).click(); });
    const confirm = must([...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Roll back").pop());
    await act(async () => { confirm.click(); await new Promise((r) => setTimeout(r, 0)); });
  };

  it("on an older Mini, says plainly that it needs a newer one, and reports nothing else", async () => {
    labLibRollBack.value = true;
    probation.value = [{ appId: "dev.buddy", version: "1.0.0" }];
    vi.spyOn(api, "rollBackApp").mockRejectedValue(new HostError(404, { code: "not_found", message: "No such endpoint." }));
    const started = vi.spyOn(api, "started");
    const { toast } = mount();
    await pressRollBack();
    expect(toast).toHaveBeenCalledWith("Rolling back needs a newer Mini. Terminal Buddy was not changed. Update Mini, then try again.", undefined, "error");
    expect(started).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Updated, trying it out.");
  });

  it("says why the host refused, and reads the probation list again", async () => {
    labLibRollBack.value = true;
    probation.value = [{ appId: "dev.buddy", version: "1.0.0" }];
    vi.spyOn(api, "rollBackApp").mockRejectedValue(new HostError(409, { code: "conflict", message: "Mini no longer keeps a version of Terminal Buddy to go back to.", detail: { reason: "no_probation" } }));
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [], probation: [] });
    const { toast } = mount();
    await pressRollBack();
    expect(toast).not.toHaveBeenCalled();
    expect(toasts.value.at(-1)?.text).toBe("Terminal Buddy was not rolled back: Mini no longer keeps a version of Terminal Buddy to go back to.");
    expect(root.querySelector("[data-probation]")).toBeNull();
  });
});

describe("several apps updated at once", () => {
  const app = (id: string, name: string) => ({ ...buddy, id, manifest: { ...buddy.manifest, name } }) as ShellApp;
  const some = [app("dev.trips", "Trips"), app("dev.bills", "Bills"), app("dev.chores", "Chores")];
  const mount = () => act(() => render(h(ProbationNotes, { apps: [...some, buddy], onChanged: vi.fn(), toast: vi.fn(), now: NOW }), root));
  beforeEach(() => { probation.value = some.map((a, i) => ({ appId: a.id, version: "1.0.0", at: NOW - i * 3_600_000 })); });

  it("share one line, and it opens to name each with the time that is left", async () => {
    mount();
    expect(root.querySelectorAll(".mini-banner")).toHaveLength(1);
    expect(root.textContent).toContain("3 apps were updated today. The version before is kept for a day, in case one fails to start.");
    expect(root.querySelector("[data-probation]")).toBeNull();
    const show = must(button("Show them"));
    expect(show.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { show.click(); });
    expect([...root.querySelectorAll("[data-probation]")].map((x) => x.textContent)).toEqual(["Bills 1.0.0 · 23 hours left", "Chores 1.0.0 · 22 hours left", "Trips 1.0.0 · 24 hours left"]);
    await act(async () => { must(button("Hide them")).click(); });
    expect(root.querySelector("[data-probation]")).toBeNull();
  });

  it("each can still be rolled back, and the last one left has its own note again", async () => {
    labLibRollBack.value = true;
    vi.spyOn(api, "rollBackApp").mockResolvedValue({ rolledBack: true, from: "1.0.0", version: "0.9.0" });
    mount();
    for (const name of ["Bills", "Chores"]) {
      if (button("Show them")) await act(async () => { must(button("Show them")).click(); });
      await act(async () => { must(root.querySelector<HTMLButtonElement>(`[aria-label="Roll back ${name}"]`)).click(); });
      expect(document.body.textContent).toContain(`Roll back ${name}?`);
      await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].pop()).click(); await Promise.resolve(); });
    }
    expect(root.textContent).toContain("Updated, trying it out.Trips 1.0.0 is new.");
  });

  it("says the last day when one was updated yesterday, or nobody knows when", () => {
    probation.value = some.map((a, i) => ({ appId: a.id, version: "1.0.0", ...(i ? { at: NOW - 20 * 3_600_000 } : {}) }));
    mount();
    expect(root.textContent).toContain("3 apps were updated in the last day.");
  });
});

describe("sources on the card (LIB-24) and saved apps (LIB-27)", () => {
  const mountGrid = (entries: WithSaved<CatalogEntry>[], sources?: Map<string, string[]>, onGet = vi.fn()) => {
    act(() => render(h(CatalogGrid, { entries: entries as never, sources, tree: undefined, onOpen: vi.fn(), onGet, onUpdate: vi.fn() }), root));
    return onGet;
  };
  const card = (name: string) => must([...root.querySelectorAll<HTMLElement>(".lib-card")].find((c) => c.querySelector(".lib-open")?.textContent === name), name);

  it("names where each app comes from, and every other source that offers it", () => {
    mountGrid([entry("notes", "Notes", "local"), entry("focus", "Focus", "portal:acc1")], new Map([["notes", ["local", "portal:acc1"]], ["focus", ["portal:acc1"]]]));
    expect([...card("Notes").querySelectorAll(".lib-src")].map((s) => s.textContent)).toEqual(["Built in", "Portal"]);
    expect(card("Notes").querySelector(".lib-src[data-source='portal:acc1']")?.getAttribute("title")).toBe("Also offered by Portal");
    expect([...card("Focus").querySelectorAll(".lib-src")].map((s) => s.textContent)).toEqual(["Portal"]);
  });

  it("shows a saved app as Offline, with no Install", () => {
    mountGrid([entry("focus", "Focus", "portal:acc1", { savedAt: NOW })]);
    expect(card("Focus").textContent).toContain("Offline");
    expect([...card("Focus").querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Install Focus")).toBe(false);
  });
});

describe("the sources list (LIB-27)", () => {
  it("shows nothing while every source answered", () => {
    const rows = sourceRows({ live: [entry("notes", "Notes", "local")], saved: undefined, offline: new Set(), portals: ["portal:acc1"], tree: undefined });
    act(() => render(h(CatalogSources, { rows, onRetry: vi.fn() }), root));
    expect(root.textContent).toBe("");
  });

  it("lists each source while one is offline, with Try again on the offline one", async () => {
    const saved = { "portal:acc1": { at: NOW, entries: [entry("focus", "Focus", "portal:acc1")] } };
    const rows = sourceRows({ live: [entry("notes", "Notes", "local")], saved, offline: new Set(["portal:acc1"]), portals: ["portal:acc1"], tree: undefined });
    const retry = vi.fn();
    act(() => render(h(CatalogSources, { rows, onRetry: retry }), root));
    const items = [...root.querySelectorAll("li")];
    expect(items.map((li) => li.getAttribute("data-state"))).toEqual(["builtin", "saved"]);
    expect(must(items[0]).textContent).toContain("1 built-in app. They still list and install.");
    expect(must(items[1]).textContent).toContain("Offline. Showing what was saved on");
    await act(async () => { must(must(items[1]).querySelector("button")).click(); });
    expect(retry).toHaveBeenCalled();
  });
});
