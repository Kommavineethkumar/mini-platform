// @vitest-environment happy-dom
// Every ready-made app run as the smoke run runs it (core/app/smoke.ts): its own script in a window, first with its examples, then
// with nothing kept. The buttons are pressed and the fields filled; nothing may go wrong, and nothing is saved for the widget or the
// reminders before the person adds something.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { FRESH_SEED, readSmokePass, smokeDoc, type SmokePass } from "../src/core/app/smoke";
import { widgetData } from "../src/core/app/surfaces";
import { composeApp } from "../src/core/ready/compose";
import { HOME } from "../src/core/ready/home";
import { WORK } from "../src/core/ready/work";

const scripts = (doc: string) => [...doc.matchAll(/<script\b(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

async function run(html: string, seed: Record<string, string>): Promise<SmokePass> {
  const win = new Window({ url: "http://localhost:7561/" });
  const sent: unknown[] = [];
  Object.defineProperty(win.HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 40 });
  Object.defineProperty(win, "parent", { configurable: true, value: { postMessage: (message: unknown) => sent.push(message) } });
  const doc = smokeDoc(html, seed, "chan", { settleMs: 0, stepMs: 0 });
  win.document.write(doc.replace(/<script\b(?![^>]*application\/json)[^>]*>[\s\S]*?<\/script>/g, ""));
  const w = win as unknown as Record<string, unknown>;
  // happy-dom has no Option constructor; every browser does.
  // biome-ignore lint/complexity/useArrowFunction: the page calls it with new, which an arrow function does not allow
  const Option = function (words: string, value: string) { const el = win.document.createElement("option"); el.textContent = words; el.setAttribute("value", value); return el; };
  // A page's own names (document, Option, scrollTo) are the window's; its code runs as the page runs it.
  for (const code of scripts(doc)) {
    // The page's own script, run in the test's window
    new Function("window", "document", "localStorage", "navigator", "Option", "scrollTo", "getComputedStyle", "__mb", `${code}`)(win, win.document, undefined, win.navigator, Option, () => {}, win.getComputedStyle.bind(win), w.__mb);
    await Promise.resolve();
  }
  win.dispatchEvent(new win.Event("load"));
  for (let i = 0; i < 400; i++) {
    const got = sent.map((m) => (m as { payload?: unknown }).payload ?? m).map((m) => { try { return readSmokePass(typeof m === "string" ? JSON.parse(m) : m); } catch { return null; } }).find(Boolean);
    if (got) { await win.happyDOM.abort(); return got; }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("The smoke run did not report.");
}

describe.each([...WORK, ...HOME].map((s) => [s.id, composeApp(s).html, s] as const))("%s in the smoke run", (_id, html, spec) => {
  // It presses every control the app has, which takes a while on a busy machine.
  it("starts with its examples, and nothing breaks when everything is pressed", { timeout: 40_000 }, async () => {
    const pass = await run(html, {});
    expect(pass.syntax).toBeUndefined();
    expect(pass.errors).toEqual([]);
    expect(pass.pressed.length).toBeGreaterThan(3);
    expect(pass.launch).toEqual({ reminders: 0, widget: false });
    // What a widget would show afterwards is one Mini can draw.
    if (pass.saved["app:widget"]) expect(widgetData(pass.saved["app:widget"], spec.name).kind).not.toBe("empty");
  });
  it("opens on its empty screens when nothing is kept", async () => {
    const pass = await run(html, { ...FRESH_SEED });
    expect(pass.errors).toEqual([]);
  });
});
