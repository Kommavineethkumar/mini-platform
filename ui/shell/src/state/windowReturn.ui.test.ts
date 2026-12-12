// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import "@mini/kit"; // installs the kit's own visibilitychange listener, the thing that parks the window

/** Hide or show the window the way the browser reports it. */
function setVisibility(state: "hidden" | "visible"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("the window coming back", () => {
  afterEach(() => { setVisibility("visible"); document.documentElement.removeAttribute("data-frame"); });

  for (const pack of ["classic", "lamp", "spine", "pearl", "dial", "pencil", "poster", "ruler", "island", "wall", "tint", "leaf", "sheet"]) {
    it(`keeps data-frame="${pack}" on <html> through hide then show`, () => {
      const root = document.documentElement;
      root.setAttribute("data-frame", pack);
      setVisibility("hidden");
      expect(root.getAttribute("data-frame")).toBe(pack);
      expect(root.hasAttribute("data-frame-hidden")).toBe(true);
      setVisibility("visible");
      expect(root.getAttribute("data-frame")).toBe(pack);
      expect(root.hasAttribute("data-frame-hidden")).toBe(false);
    });
  }

  it("leaves the other theme attributes alone across a long hidden gap", () => {
    const root = document.documentElement;
    root.setAttribute("data-frame", "lamp"); root.setAttribute("data-theme", "night"); root.setAttribute("data-accent", "x");
    for (let i = 0; i < 6; i++) setVisibility("hidden");
    setVisibility("visible");
    expect([root.getAttribute("data-frame"), root.getAttribute("data-theme"), root.getAttribute("data-accent")]).toEqual(["lamp", "night", "x"]);
    root.removeAttribute("data-theme"); root.removeAttribute("data-accent");
  });
});
