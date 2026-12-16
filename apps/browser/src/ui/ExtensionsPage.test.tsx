// BRW-19, mini://extensions: the v1 answer as a page. It says in one sentence that Mini runs no extensions, points at the
// extension-shaped hole (a Labs idea it never turns on), and lists what in Mini does the job of the common kinds, refused ones last.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<{ tabs: unknown[] }>({ tabs: [] });
const quietToast = vi.fn();
const openView = vi.fn();
vi.mock("../state", () => ({ settings, tabs }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../mini", () => ({ mini: { ui: { openView } } }));

const { ExtensionsPage } = await import("./ExtensionsPage");
const { insteadRows, KINDS } = await import("../core/extHole");
const { internalPage, pageTitle, parseInput } = await import("../core/url");

let root: HTMLDivElement;
const text = () => root.textContent ?? "";
const show = () => act(() => { render(h(ExtensionsPage, {}), root); });

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  settings.value = { ...DEFAULT_SETTINGS };
  openView.mockClear(); quietToast.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("the address", () => {
  it("mini://extensions is one of the Browser's own pages, called Extensions", () => {
    expect(parseInput("mini://extensions")).toEqual({ kind: "internal", url: "mini://extensions", page: "extensions" });
    expect(internalPage("mini://extensions")).toBe("extensions");
    expect(pageTitle({ title: "", url: "mini://extensions" })).toBe("Extensions");
  });
});

describe("insteadRows", () => {
  it("lists every kind once: those Mini helps with first, then nothing yet, then the refused ones", () => {
    const rows = insteadRows();
    expect(rows).toHaveLength(KINDS.length);
    const firstNone = rows.findIndex((r) => r.none);
    expect(firstNone).toBeGreaterThan(0);
    expect(rows.slice(firstNone).every((r) => r.none && !r.offers.length)).toBe(true);
    expect(rows.find((r) => r.label === "Password manager")?.offers).toEqual([{ name: "Vault", via: "builtin" }]);
    expect(rows.slice(-2).map((r) => r.label)).toEqual(["Coupon or cashback finder", "Wallet or payment"]);
    expect(rows.at(-1)?.none).toContain("pays for you");
  });
});

describe("ExtensionsPage", () => {
  it("says Mini runs no extensions, and with the lab off offers Settings › Labs without turning anything on", () => {
    show();
    expect(root.querySelector('[data-testid="extensions-one"]')?.textContent).toBe("Mini doesn't run browser extensions.");
    expect(root.querySelector('[data-testid="extensions-lab"]')?.textContent).toBe("Extensions are off. Turn them on in Settings › Labs.");
    const open = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open Settings › Labs");
    act(() => open?.click());
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "lab-exthole" } });
    expect(settings.value.labsExtHole).not.toBe(true);
  });
  it("with the lab on says where the piece is, and has no Settings button", () => {
    settings.value = { ...DEFAULT_SETTINGS, labsExtHole: true };
    show();
    expect(root.querySelector('[data-testid="extensions-lab"]')?.textContent).toContain("press the dashed Extension piece");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Open Settings › Labs")).toBe(false);
  });
  it("lists what Mini does instead, naming built-ins and Labs ideas, and says plainly when nothing does", () => {
    show();
    const rows = [...root.querySelectorAll('[data-testid="extensions-row"]')].map((r) => r.textContent ?? "");
    expect(rows).toHaveLength(KINDS.length);
    expect(rows.find((r) => r.startsWith("Password manager"))).toContain("Vault · Built in");
    expect(rows.find((r) => r.startsWith("Ad and tracker blocker"))).toContain("X-ray · Labs");
    expect(rows.find((r) => r.startsWith("Translator"))).toContain("no translator built in yet");
    expect(text()).toContain("designed but not built");
  });
});
