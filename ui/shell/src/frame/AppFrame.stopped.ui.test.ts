// @vitest-environment happy-dom
// Pre-mended (STA-11 after start, "This app stopped"): a page an error left blank gets the three-part card (what happened,
// what is safe, the one thing to do), Reload is its one button and only reloads the frame, the app's own message waits
// behind Details, and a stop after a reload says "again". The quiet notice over a page that still works says what is safe.
// With the lab off the old words stay.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import { layout, winW } from "../state/store";
import { labPremended, resetLabsForTest } from "../state/labs";
import { must } from "../testSupport";
import { AGAIN_WITHIN_MS, faultNote, stoppedAgain, stoppedCard } from "./appStopped";

const appId = "dev.mini.notes";
const item = { id: "s1", appId, viewId: "main", slot: "pane" as const };
const app = { id: appId, version: "1.2.0", enabled: true, manifest: { name: "Notes", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as never;
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [item] }; winW.value = 1600;
  labPremended.value = true;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const hello = async (doc: string) => {
  const frame = must(frameById(item.id));
  await act(async () => { await frame.handler({ type: "hello", doc } as never); });
  return frame;
};
const open = async () => { await act(async () => { render(h(AppFrame, { item, app }), root); }); return hello("d1"); };
const send = (frame: NonNullable<ReturnType<typeof frameById>>, blank: boolean, message = "x is undefined") => act(async () => { await frame.handler({ type: "app.error", kind: "error", blank, message } as never); });
const facts = () => [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")].map((f) => [f.querySelector("dt")?.textContent, f.querySelector("dd")?.textContent]);
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>('[data-testid="frame-stopped"] button')].map((b) => b.textContent?.trim());
const reload = () => { const b = [...root.querySelectorAll<HTMLButtonElement>('[data-testid="frame-stopped"] button')].find((x) => x.textContent?.trim() === "Reload"); if (!b) throw new Error("no Reload"); return b; };

it("a page left blank gets the three-part card with Reload, and the app's own words only in Details", async () => {
  const frame = await open();
  await send(frame, true, "render failed");
  const card = root.querySelector('[data-testid="frame-stopped"] .mini-error-card');
  expect(card?.getAttribute("data-stopped")).toBe("once");
  expect(card?.textContent).toContain("Notes stopped");
  expect(facts()).toEqual([
    ["1What happened", "Notes ran into a problem and has nothing left to show."],
    ["2What is safe", "Your other apps keep running, and what Notes already saved is kept."],
    ["3One thing to do", "Reload Notes. Anything it had not saved yet may be lost."],
  ]);
  // The app's message is not a headline; it is behind Details with the version.
  expect(root.querySelector(".mini-fail-facts")?.textContent).not.toContain("render failed");
  expect(buttons()).toContain("Reload");
  expect(buttons().filter((l) => l !== "Details")).toEqual(["Reload"]);
});

it("Reload only reloads the frame, and a second stop after it says again", async () => {
  const frame = await open();
  await send(frame, true);
  const first = root.querySelector("iframe");
  await act(async () => { reload().click(); });
  expect(root.querySelector('[data-testid="frame-stopped"]')).toBeNull();
  expect(root.querySelector("iframe")).not.toBe(first);
  const again = await hello("d2");
  await send(again, true, "still broken");
  const card = root.querySelector('[data-testid="frame-stopped"] .mini-error-card');
  expect(card?.getAttribute("data-stopped")).toBe("again");
  expect(card?.textContent).toContain("Notes stopped again");
  expect(facts()[2]?.[1]).toBe("Reload Notes once more. If it keeps stopping, it may need an update, which its Library page shows. Anything it had not saved yet may be lost.");
  expect(buttons().filter((l) => l !== "Details")).toEqual(["Reload"]);
});

it("the quiet notice over a working page says what is safe", async () => {
  const frame = await open();
  await send(frame, false);
  const note = root.querySelector(".frame-fault");
  expect(note?.textContent).toContain("Notes ran into a problem");
  expect(note?.textContent).toContain("It is still open, and what it already saved is kept. Reload it if something looks wrong.");
  expect(root.querySelector('[data-testid="frame-stopped"]')).toBeNull();
});

it("dismissing the quiet notice does not hide a later stop that leaves the page blank", async () => {
  labPremended.value = true;
  const frame = await open();
  await send(frame, false);
  const dismiss = root.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
  if (!dismiss) throw new Error("no Dismiss");
  await act(async () => { dismiss.click(); });
  await send(frame, false);
  expect(root.querySelector('button[aria-label="Dismiss"]')).toBeNull(); // small notes stay quiet
  await send(frame, true);
  expect(root.querySelector('[data-testid="frame-stopped"]')).not.toBeNull();
  expect(buttons()).toContain("Reload");
});

it("with the lab off the old words stay", async () => {
  labPremended.value = false;
  const frame = await open();
  await send(frame, true, "render failed");
  expect(root.querySelector('[data-testid="frame-stopped"]')).toBeNull();
  expect(root.querySelector(".frame-note")?.textContent).toContain("Notes stopped working");
});

it("words: again only after a reload and within the window; long messages are cut; no em dash", () => {
  expect(stoppedAgain(undefined, 1, 1000)).toBe(false);
  expect(stoppedAgain({ at: 0, attempt: 0 }, 0, 1000)).toBe(false);
  expect(stoppedAgain({ at: 0, attempt: 0 }, 1, 1000)).toBe(true);
  expect(stoppedAgain({ at: 0, attempt: 0 }, 1, AGAIN_WITHIN_MS + 1)).toBe(false);
  const w = stoppedCard("Notes", { message: "x".repeat(1000), version: "1.2.0" });
  expect(w.details?.startsWith("Notes 1.2.0. It said: ")).toBe(true);
  expect((w.details ?? "").length).toBeLessThan(450);
  expect(stoppedCard("Notes").details).toBeUndefined();
  for (const s of [...Object.values(stoppedCard("Notes", { again: true })), ...Object.values(faultNote("Notes"))]) expect(String(s)).not.toMatch(/—/);
});
