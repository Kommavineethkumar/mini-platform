// @vitest-environment happy-dom
// The Library's app icon (pages/common/ui.tsx): an app the icon pack draws is shown from the pack, as a stack of layers
// at 28 px or more and as one flat image below that; any other app keeps its own icon in one piece.
import { afterEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { AppIcon } from "./ui";
import { isLineIcon, svgDataUrl } from "./svg";
import { DEFAULT_ICON_PACK, iconPack, packIcon } from "../../state/iconPacks";

const root = document.createElement("div");
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
const mount = async (props: Parameters<typeof AppIcon>[0]) => { render(h(AppIcon, props), root); await settle(); };

afterEach(() => { render(null, root); iconPack.value = DEFAULT_ICON_PACK; });

describe("the Library's app icon", () => {
  it("draws a Jelly app as a stack at 28 px and up, resting on the pack's flat icon", async () => {
    await mount({ appId: "dev.mini.files", name: "Files", size: 40 });
    const stack = root.querySelector(".mini-icon-stack");
    expect(stack).not.toBeNull();
    expect(stack?.querySelector("img.mini-app-icon")?.getAttribute("src")).toBe(packIcon("dev.mini.files", "jelly"));
  });

  it("draws the same app as one flat image below 28 px", async () => {
    await mount({ appId: "dev.mini.files", name: "Files", size: 24 });
    expect(root.querySelector(".mini-icon-stack")).toBeNull();
    expect(root.querySelector("img.mini-app-icon")?.getAttribute("src")).toBe(packIcon("dev.mini.files", "jelly"));
  });

  it("draws an app that is not installed from the pack too, so its icon does not change once it is added", async () => {
    const own = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64"/></svg>';
    await mount({ icon: own, packId: "dev.mini.files", name: "Files", size: 24 });
    expect(root.querySelector("img.mini-app-icon")?.getAttribute("src")).toBe(packIcon("dev.mini.files", "jelly"));
  });

  it("keeps an app's own icon, in one piece, when the pack does not draw it", async () => {
    const own = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64"/></svg>';
    await mount({ icon: own, appId: "com.example.later", name: "Later", size: 40 });
    expect(root.querySelector(".mini-icon-stack")).toBeNull();
    expect(root.querySelector("img.mini-app-icon")?.getAttribute("src")).toBe(svgDataUrl(own));
  });

  it("draws an icon made only of currentColor as a mask in the text's colour, so it is not black on a dark card", async () => {
    const line = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 5L8 2"/></svg>';
    await mount({ icon: line, name: "Dusk", size: 40 });
    expect(root.querySelector("img.mini-app-icon")).toBeNull();
    expect(root.querySelector("span.mini-app-icon")).not.toBeNull();
    expect(isLineIcon(svgDataUrl(line) ?? "")).toBe(true);
    expect(isLineIcon(svgDataUrl(line.replace('fill="none"', 'fill="red"')) ?? "")).toBe(false);
    expect(isLineIcon(svgDataUrl(line.replace('fill="none"', 'fill="#123456"')) ?? "")).toBe(false);
  });

  it("uses no stack under Classic, where every app keeps its own icon", async () => {
    iconPack.value = "classic";
    await mount({ icon: undefined, name: "Files", category: "productivity", size: 40 });
    expect(root.querySelector(".mini-icon-stack")).toBeNull();
  });
});
