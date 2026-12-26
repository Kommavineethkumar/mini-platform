// @vitest-environment happy-dom
// The theme maker: describe, see the preview, apply to Mini and hear back.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const tok = { ground: "#fff", raised: "#fff", field: "#eee", wash: "#f5f5f5", hair: "#ddd", ink: "#111", muted: "#555", faint: "#999", accent: "#c2410c", "on-accent": "#fff" };
const theme = { name: "Warm paper", radius: 1.5, light: tok, dark: tok };
vi.mock("../src/core/themeMake", () => ({
  makeTheme: vi.fn(async () => ({ ok: true, theme })),
  toPackFile: (t: unknown) => ({ kind: "pack", theme: t }),
  defaultFetchPage: vi.fn(),
  paintedOf: (t: { light: object; dark: object }, mode: "light" | "dark") => ({ ...t[mode], side: "#eee" }),
}));
import { ThemeMaker } from "../src/ui/ThemeMaker";

const model = { complete: vi.fn(), catalog: vi.fn() } as never;
let root: HTMLElement;
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const btn = (t: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === t) as HTMLButtonElement | undefined;

async function made() {
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(h(ThemeMaker, { model }), root); });
  const input = root.querySelector("input") as HTMLInputElement;
  await act(async () => { input.value = "warm paper"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await flush();
}

describe("ThemeMaker", () => {
  it("shows a preview and, outside Mini, says to open Builder inside Mini", async () => {
    await made();
    expect(root.querySelector("[data-testid=theme-preview]")?.textContent).toContain("Warm paper");
    const picture = root.querySelector<HTMLImageElement>("img.tm-preview");
    expect(picture?.alt).toBe("A small Mini window in Warm paper, light");
    expect([...root.querySelectorAll('[role="radiogroup"][aria-label="Preview"] [role="radio"]')].map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(decodeURIComponent(picture?.src ?? "")).toContain('fill="#c2410c"');
    await act(async () => { btn("Apply to Mini")!.click(); });
    expect(root.textContent).toContain("Open Builder inside Mini to apply it.");
  });

  it("draws the preview with the theme's roundness, which is a scale and not pixels", async () => {
    await made();
const corners = () => [...decodeURIComponent(root.querySelector<HTMLImageElement>("img.tm-preview")?.src ?? "").matchAll(/ rx="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(corners()).toContain(13.8); // a card's corner, 23 at a roundness of 1.5, in a window drawn at six tenths
  });

  it("posts the pack to the shell and shows the plain result", async () => {
    await made();
    const post = vi.fn();
    const parent = { postMessage: post } as unknown as Window;
    Object.defineProperty(window, "parent", { value: parent, configurable: true });
    await act(async () => { btn("Apply to Mini")!.click(); });
    expect(post).toHaveBeenCalledWith({ type: "mini.builder.theme", pack: { kind: "pack", theme } }, "*");
    await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { type: "mini.builder.theme.result", ok: true, name: "Warm paper" }, source: parent })); });
    expect(root.textContent).toContain("Applied. You'll find it in Settings › Appearance with your other themes.");
    Object.defineProperty(window, "parent", { value: window, configurable: true });
  });
});
