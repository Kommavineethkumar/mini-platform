// @vitest-environment happy-dom
// The way back from an article, and the bars over and under it (src/ui/motion.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { all, button, key, must, press, row, start, stop } from "./ui.setup";

let played: string[] = [];
const animate = HTMLElement.prototype.animate, rect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) { played.push(`${this.className}${JSON.stringify(frames).includes("translate(0px, ") ? " slides" : ""}`); return { cancel() {}, finish() {}, effect: null, onfinish: null, oncancel: null } as unknown as Animation; };
  // Everything stands 20 px under what comes before it in the document.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const y = [...document.querySelectorAll("*")].indexOf(this) * 20;
    return { x: 0, y, left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20 } as DOMRect;
  };
  document.documentElement.removeAttribute("data-motion"); document.documentElement.removeAttribute("data-motion-off");
});
afterEach(() => { stop(); for (const copy of all("[data-exit]")) copy.remove(); HTMLElement.prototype.animate = animate; HTMLElement.prototype.getBoundingClientRect = rect; });
const LIMPET = "post:tidepoolnotes:limpet";
const copies = (sel: string) => all(`${sel}[data-exit]`);
const off = () => { document.documentElement.setAttribute("data-motion", "reduced"); document.documentElement.setAttribute("data-motion-off", ""); };

describe("back from an article that lies over the list", () => {
  it("brings the list up again, with the keyboard on the row it was opened from", async () => {
    await start();
    await press(row(LIMPET));
    played = [];
    await press("Back");
    expect(played).toContain("page");
    expect((document.activeElement as HTMLElement).dataset.row).toBe(LIMPET);
    expect(all(".pane:not([data-exit])")).toHaveLength(0);
  });
  it("moves nothing beside the list, or with motion off", async () => {
    await start({ width: 1200 });
    await press(row(LIMPET));
    played = [];
    await key("Escape", must(document.querySelector(".pane")));
    await key("Escape");
    expect(played).not.toContain("page");
    stop();
    off();
    await start();
    await press(row(LIMPET));
    await press("Back");
    expect(played).toEqual([]);
    expect(copies(".pane")).toHaveLength(0);
  });
});

describe("Find over the text", () => {
  const high = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  beforeEach(() => { Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return (this as HTMLElement).classList.contains("find") ? 42 : 0; } }); });
  afterEach(() => { if (high) Object.defineProperty(HTMLElement.prototype, "offsetHeight", high); else Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight"); });
  const find = async () => { await press("More for this article"); await press(must(all("[role=menuitem]").find((m) => m.textContent?.includes("Find in this article")))); };

  it("leaves the lines being read where they are, opening and closing", async () => {
    await start();
    await press(row(LIMPET));
    const text = must(document.querySelector<HTMLElement>(".pane .scroll"));
    text.scrollTop = 300;
    await find();
    expect(text.scrollTop).toBe(342);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Find in this article");
    await press("Close find");
    expect(text.scrollTop).toBe(300);
    expect(all(".find:not([data-exit])")).toHaveLength(0);
    // What stays for the length of the fade takes no press and is not read out.
    expect(copies(".find").every((c) => c.hasAttribute("inert") && c.getAttribute("aria-hidden") === "true")).toBe(true);
    expect(copies(".find")).toHaveLength(1);
  });
  it("leaves no picture with motion off", async () => {
    off();
    await start();
    await press(row(LIMPET));
    await find();
    await press("Close find");
    expect(copies(".find")).toHaveLength(0);
    expect(button("Back")).toBeTruthy();
  });
});
