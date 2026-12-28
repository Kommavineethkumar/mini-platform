// A made app run in a window as the smoke run runs it (core/app/smoke.ts), for the tests of apps Builder writes itself.
import { Window } from "happy-dom";
import { type FrameMode, readSmokePass, smokeDoc, type SmokePass } from "../src/core/app/smoke";

const scripts = (doc: string) => [...doc.matchAll(/<script\b(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

export async function runApp(html: string, seed: Record<string, string>, look?: (words: (selector: string) => string | undefined, win: Window) => void, everyday?: FrameMode): Promise<SmokePass> {
  const win = new Window({ url: "http://localhost:7561/" });
  const sent: unknown[] = [];
  Object.defineProperty(win.HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 40 });
  Object.defineProperty(win, "parent", { configurable: true, value: { postMessage: (message: unknown) => sent.push(message) } });
  // With `look`, the run waits until after it: on a busy computer it could have pressed something by then.
  const doc = smokeDoc(html, seed, "chan", { settleMs: look ? 60 : everyday ? 30 : 0, stepMs: 0 }, undefined, everyday);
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
  // Its records are there a moment after its script ran, and then it draws.
  if (look) await new Promise((r) => setTimeout(r, 20));
  look?.((selector) => win.document.querySelector(selector)?.textContent, win);
  win.dispatchEvent(new win.Event("load"));
  for (let i = 0; i < (everyday ? 1200 : 400); i++) {
    const got = sent.map((m) => (m as { payload?: unknown }).payload ?? m).map((m) => { try { return readSmokePass(typeof m === "string" ? JSON.parse(m) : m); } catch { return null; } }).find(Boolean);
    if (got) { await win.happyDOM.abort(); return got; }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("The smoke run did not report.");
}
