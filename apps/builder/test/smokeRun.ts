// A made app run in a window as the smoke run runs it (core/app/smoke.ts), for the tests of apps Builder writes itself.
import { PropertySymbol, Window } from "happy-dom";
import { type FrameMode, readSmokePass, smokeDoc, type SmokePass } from "../src/core/app/smoke";

const scripts = (doc: string) => [...doc.matchAll(/<script\b(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

/** Puts an app in a window and runs its script. `settleMs` is how long it is left alone before the run presses everything. */
async function play(html: string, seed: Record<string, string>, settleMs: number, everyday?: FrameMode) {
  const win = new Window({ url: "http://localhost:7561/" });
  const sent: unknown[] = [];
  Object.defineProperty(win.HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 40 });
  // happy-dom's own throws when what has the keyboard stands in another shadow root. A browser says null there.
  Object.defineProperty(win.ShadowRoot.prototype, "activeElement", { configurable: true, get(this: unknown) {
    let el = (win.document as unknown as Record<symbol, unknown>)[PropertySymbol.activeElement] as { getRootNode(): unknown } | null | undefined;
    while (el) {
      const root = el.getRootNode();
      if (root === this) return el;
      el = (root as { host?: typeof el }).host;
    }
    return null;
  } });
  Object.defineProperty(win, "parent", { configurable: true, value: { postMessage: (message: unknown) => sent.push(message) } });
  const doc = smokeDoc(html, seed, "chan", { settleMs, stepMs: 0 }, undefined, everyday);
  win.document.write(doc.replace(/<script\b(?![^>]*application\/json)[^>]*>[\s\S]*?<\/script>/g, ""));
  const w = win as unknown as Record<string, unknown>;
  // happy-dom has no Option constructor; every browser does.
  // biome-ignore lint/complexity/useArrowFunction: the page calls it with new, which an arrow function does not allow
  const Option = function (words: string, value: string) { const el = win.document.createElement("option"); el.textContent = words; el.setAttribute("value", value); return el; };
  // A page's own names (document, Option, scrollTo) are the window's; its code runs as the page runs it. So are its
  // timers: Node's own would go on after the window is closed, and fail in whichever test runs then.
  for (const code of scripts(doc)) {
    // The page's own script, run in the test's window
    new Function("window", "document", "localStorage", "navigator", "Option", "scrollTo", "getComputedStyle", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "__mb", `${code}`)(win, win.document, undefined, win.navigator, Option, () => {}, win.getComputedStyle.bind(win), win.setTimeout.bind(win), win.clearTimeout.bind(win), win.setInterval.bind(win), win.clearInterval.bind(win), w.__mb);
    await Promise.resolve();
  }
  return { win, sent };
}

/** An app that is only opened, for a test that uses it step by step. */
export async function openApp(html: string, seed: Record<string, string>): Promise<{ win: Window; close: () => Promise<void> }> {
  const { win } = await play(html, seed, 3_600_000);
  await new Promise((r) => setTimeout(r, 20));
  return { win, close: () => win.happyDOM.abort() };
}

export async function runApp(html: string, seed: Record<string, string>, look?: (words: (selector: string) => string | undefined, win: Window) => void, everyday?: FrameMode): Promise<SmokePass> {
  // With `look`, the run waits until after it: on a busy computer it could have pressed something by then.
  const { win, sent } = await play(html, seed, look ? 60 : everyday ? 30 : 0, everyday);
  // Its records are there a moment after its script ran, and then it draws.
  if (look) await new Promise((r) => setTimeout(r, 20));
  look?.((selector) => win.document.querySelector(selector)?.textContent, win);
  win.dispatchEvent(new win.Event("load"));
  for (let i = 0; i < (everyday ? 1200 : 400); i++) {
    const got = sent.map((m) => (m as { payload?: unknown }).payload ?? m).map((m) => { try { return readSmokePass(typeof m === "string" ? JSON.parse(m) : m); } catch { return null; } }).find(Boolean);
    // Closed, not only stopped: a window that stays keeps some 400 MB, and a file of thirty apps ran out of memory.
    if (got) { await win.happyDOM.close(); return got; }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("The smoke run did not report.");
}
