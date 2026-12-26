// @vitest-environment happy-dom
// "Look" (src/ui/page/): how an article is set, changed while it is on screen, kept, and put back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { all, button, host, key, must, press, row, settle, start, stop } from "./ui.setup";

type Kv = { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
const kv = () => host.now.mini.kv as Kv, pane = () => must(document.querySelector<HTMLElement>(".pane"), "the article");
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Look"]');
const pick = async (group: string, name: string) => press(must(all(`[role="radiogroup"][aria-label="${group}"] [role="radio"]`).find((r) => (r.getAttribute("aria-label") ?? r.textContent) === name), name));
const read = async (o: Parameters<typeof start>[0] = {}) => { await start({ width: 900, ...o }); await press(row("post:tidepoolnotes:limpet")); await settle(); };
beforeEach(() => { vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
afterEach(() => { stop(); vi.restoreAllMocks(); });

it("changes the open article at once, and keeps it for the next one and the next visit", async () => {
  await read();
  expect([pane().className, pane().dataset.face, pane().dataset.paper]).toEqual(["pane", "book", undefined]);
  await press("Look");
  await pick("Typeface", "Easy to read"); await pick("Room between lines", "Open"); await pick("Width of the text", "Wide"); await pick("Colour of the page", "Sepia");
  await press("Larger text"); await press("Larger text");
  expect(pane().dataset).toMatchObject({ face: "clear", lines: "open", width: "wide", paper: "sepia", text: "2" });
  expect(pane().className).toBe("pane mini light");
  expect(panel()?.textContent).toContain("125%");
  expect(await kv().get("view:page")).toEqual({ face: "clear", lines: "open", width: "wide", paper: "sepia" });
  expect(await kv().get("view:textsize")).toBe(2);
  await pick("Colour of the page", "Dark");
  expect(pane().className).toBe("pane mini dark");
  stop();
  await read({ host: (f) => { void (f.mini.kv as Kv).set("view:page", { face: "plain", paper: "dark" }); void (f.mini.kv as Kv).set("view:textsize", 1); } });
  expect(pane().dataset).toMatchObject({ face: "plain", lines: "usual", paper: "dark", text: "1" });
});

it("goes back to the usual look in one press", async () => {
  await read({ host: (f) => { void (f.mini.kv as Kv).set("view:page", { face: "plain", paper: "dark" }); } });
  await press("Look"); await press("Back to the usual look");
  expect(pane().dataset).toMatchObject({ face: "book", lines: "usual", width: "usual", text: "0" });
  expect(pane().dataset.paper).toBeUndefined();
  expect(button("Back to the usual look").hasAttribute("disabled")).toBe(true);
  expect(panel()).not.toBeNull();
});

it("works from the keyboard: T opens it, the arrows choose, Escape goes back to its button and the article stays", async () => {
  await read();
  await key("t"); await settle(40);
  expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement?.textContent).toBe("Book");
  await key("ArrowRight"); await settle(40);
  expect(pane().dataset.face).toBe("plain");
  await key("Escape"); await settle(40);
  expect(panel()).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Look");
  expect(pane()).toBeTruthy();
  await key("+");
  expect(pane().dataset.text).toBe("1");
});

it("leaves out the width where the window is no wider than the text, and has no text size in More any more", async () => {
  await read({ width: 380 });
  await press("Look");
  expect(all('[role="radiogroup"]').map((g) => g.getAttribute("aria-label"))).toEqual(["Typeface", "Room between lines", "Colour of the page"]);
  await key("Escape"); await settle(20);
  await press("More for this article");
  expect(all('[role="menuitem"]').some((m) => /text$/i.test(m.textContent ?? ""))).toBe(false);
});
