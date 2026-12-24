// @vitest-environment happy-dom
// The Library says each thing once and in plain words: Installed keeps coloured pills and the Status column for what needs a
// look, Updates offers a check when there is nothing new, the catalogue waits in the shape of its cards, and exact ids sit
// under Technical details.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { LibraryPage } from "../library";
import type { RichEntry } from "../library/logic";
import { AppSettings, optionLabel } from "../library/AppSettings";
import { countLine } from "../library/catalogSort";
import { forWhom } from "../library/installSteps";
import { apps } from "../../state";
import { api } from "../../api/client";

const entry = (name: string, o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);
const installed = (name: string, o: Partial<InstalledApp> = {}): InstalledApp => ({ id: `dev.test.${name.toLowerCase()}`, source: "local", enabled: true, scope: { kind: "user" },
  version: "1.0.0", sha256: "a".repeat(64), installedAt: 1, dir: "/fixture", required: false,
  manifest: { schema: "mini.app/v1", id: `dev.test.${name.toLowerCase()}`, version: "1.0.0", entry: { ui: "index.html" }, name, publisher: { id: "fixture", name: "Test" },
    views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] }, ...o } as unknown as InstalledApp);

let root: HTMLElement;
let previous: typeof apps.value;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.append(root);
  localStorage.clear(); previous = apps.peek();
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = previous; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const show = async (tab: string) => {
  await act(async () => render(h(LibraryPage, { params: { tab }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const heads = () => [...root.querySelectorAll("th")].map((t) => t.textContent);

describe("Library › Installed", () => {
  it("has no Status or Installed for column while every row would say the same", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
    apps.value = [installed("Notes"), installed("Timer", { enabled: false })] as never;
    await show("installed");
    expect(heads()).toEqual(["App", "Enabled", "Open or remove"]);
  });

  it("shows the column as soon as one app has a status", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
    apps.value = [installed("Notes"), installed("Timer", { required: true })] as never;
    await show("installed");
    expect(heads()).toEqual(["App", "Status", "Enabled", "Open or remove"]);
    expect(root.querySelector("tbody")?.textContent).toContain("Required");
  });

  it("says who an app is installed for once the apps differ, without a pill", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
    apps.value = [installed("Notes"), installed("Timer", { scope: { kind: "workspace", id: "w" } })] as never;
    await show("installed");
    expect(heads()).toEqual(["App", "Installed for", "Enabled", "Open or remove"]);
    const notes = must([...root.querySelectorAll("tbody tr")].find((r) => r.textContent?.includes("Notes")));
    expect(notes.textContent).toContain(" · 1.0.0");
    expect(notes.querySelector(".pill")).toBeNull();
  });
});

describe("Library › Updates with nothing new", () => {
  it("offers Check for updates, which asks the catalogue again", async () => {
    const read = vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry("Notes")], uncheckedUpdates: [] } as never);
    await show("updates");
    const check = must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Check for updates"));
    const before = read.mock.calls.length;
    await act(async () => { check.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(read.mock.calls.length).toBe(before + 1);
  });

  it("names two apps and counts the rest on the Apps tab's line", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: ["Canvas", "Notes", "Timer"].map((n) => entry(n, { installed: true, updateAvailable: true, version: "2.0.0" })), uncheckedUpdates: [] } as never);
    await show("apps");
    expect(root.textContent).toContain("3 updates ready: Canvas, Notes and 1 more");
  });
});

describe("the first load", () => {
  it("waits in the shape of the cards, and says so to a screen reader", async () => {
    vi.spyOn(api, "catalogWithStatus").mockReturnValue(new Promise(() => {}) as never);
    await show("apps");
    const wait = must(root.querySelector(".lib-grid-wait"));
    expect(wait.getAttribute("aria-hidden")).toBe("true");
    expect(wait.closest('[role="status"]')?.textContent).toBe("Loading…");
    expect(root.querySelector(".lib-open")).toBeNull();
  });
});

describe("the details sheet", () => {
  it("keeps the App ID under Technical details, closed", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [entry("Notes"), entry("Timer")], uncheckedUpdates: [] } as never);
    await show("apps");
    act(() => { must(root.querySelector<HTMLButtonElement>(".lib-open")).click(); });
    const id = must(document.body.querySelector(".lib-id-t"));
    expect(id.closest("details")?.open).toBe(false);
    expect(id.closest("details")?.querySelector("summary")?.textContent).toBe("Technical details");
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Available toEveryone");
  });
});

describe("small words", () => {
  it("shows a setting's plain choices as words, and leaves codes and names as written", () => {
    expect(["recent", "most-used", "2 seconds", "GPT-4o", "en-US", "a"].map(optionLabel)).toEqual(["Recent", "Most used", "2 seconds", "GPT-4o", "en-US", "a"]);
  });
  it("counts themes on the Themes shelf, not apps", () => {
    expect(countLine(1, 27, true, true)).toBe("1 theme");
    expect(countLine(3, 27, true, true)).toBe("3 themes");
  });
  it("says who an install is for inside a sentence", () => {
    expect(forWhom("Just me")).toBe("just you");
    expect(forWhom("Acme")).toBe("Acme");
  });
});

describe("an installed app's page", () => {
  it("leads with Open, on or off and its own settings, and keeps Uninstall for the end", async () => {
    const app = installed("Notes", { manifest: { ...installed("Notes").manifest, settings: [{ key: "sort", type: "boolean", title: "Newest first" }] } } as never);
    vi.spyOn(api, "app").mockResolvedValue({ ...app, grants: [], settings: {} } as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    await act(async () => render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {} }), root));
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Notes"));
    const sections = [...root.querySelectorAll<HTMLElement>("[data-app-section]")].map((e) => e.dataset.appSection);
    expect(sections.slice(0, 3)).toEqual(["on", "settings", "granted"]);
    expect(sections.at(-1)).toBe("remove");
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent)).toEqual(["Open"]);
    const last = must(root.querySelector('[data-app-section="remove"]'));
    expect([...last.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Uninstall"]);
  });
});
