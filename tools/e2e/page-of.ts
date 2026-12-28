// Test-only: an app's own page as somebody's version of Mini has it (two-people.ts, `mini: "older"`), over their real `mini`. So the
// page of today and the one of before stand side by side in one team.
//
//   usePages();                                                 // once, at the top of the test file, which says no environment
//   const ben = await pageOf(t.of("Ben").version, "teamboard", await t.of("Ben").mini("dev.mini.teamboard"));
//   await ben.press("Post comment"); await ben.says("Written on the train");
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { builtinEnvironments } from "vitest/environments";
import type { Mini } from "../../sdk/js/src/mini";
import { rootOf, until, type Version } from "./two-people";

const leave: (() => Promise<unknown> | unknown)[] = [];
/** To be done when the test is over, the last one first. */
export const after = (work: () => Promise<unknown> | unknown): void => { leave.push(work); };

/** A page in Node: in a browser's environment Vitest reads nothing outside this checkout, and the older Mini is beside it. */
export function usePages(): void {
  let over: (() => unknown) | undefined;
  beforeAll(async () => { const e = await builtinEnvironments["happy-dom"].setup(globalThis, {}); over = () => e.teardown(globalThis); document.hasFocus = () => true; });
  afterEach(async () => { for (const work of leave.splice(0).reverse()) await work(); });
  afterAll(() => over?.());
}

const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
/** Waits for a control with exactly these words, or that starts with them. */
async function control(where: () => ParentNode, words: string, what = "button"): Promise<HTMLElement> {
  const all = () => [...where().querySelectorAll<HTMLElement>(what)].filter((b) => !(b as HTMLButtonElement).disabled);
  return until(`“${words}”`, () => all().reverse().find((b) => nameOf(b) === words) ?? all().find((b) => nameOf(b).startsWith(words)));
}
export const inMenu = async (words: string) => { (await control(() => document, words, "[role=menuitem]")).click(); };
export const inDialog = async (words: string) => { (await control(() => document, words, "[role=dialog] button, [role=alertdialog] button")).click(); };

const bring = <T>(what: string): Promise<T> => import(/* @vite-ignore */ what);

/** `app`: its folder in `apps/`. */
export async function pageOf(version: Version, app: string, mini: Mini) {
  vi.resetModules();
  const at = (path: string) => pathToFileURL(join(rootOf(version), path)).href, toasts: string[] = [];
  const quiet: Record<string | symbol, unknown> = { openView: () => {}, toast: (words: string) => { toasts.push(words); }, toastError: (words: string) => { toasts.push(words); } };
  const ui = new Proxy(mini.ui, { get: (t, k) => quiet[k] ?? Reflect.get(t, k) }), seen = new Proxy(mini, { get: (t, k) => (k === "ui" ? ui : Reflect.get(t, k)) });
  vi.doMock(join(rootOf(version), "sdk/js/src/index.ts"), async (original) => ({ ...await original<object>(), mini: seen }));
  // Both have the one Preact of this checkout: Vitest takes every page's from here. This folder has none to take its types from.
  const [{ render, h }, { act }, { App }] = await Promise.all([bring<{ render(what: unknown, el: Element): void; h(what: unknown, props: object): unknown }>("preact"), bring<{ act(work: () => Promise<unknown>): Promise<void> }>("preact/test-utils"), bring<{ App: unknown }>(at(`apps/${app}/src/App.tsx`))]);
  const el = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), el); });
  const close = async () => { await act(async () => { render(null, el); }); el.remove(); };
  after(close);
  const say = (e: Error): never => { throw new Error(`${e.message}\n${toasts.join("\n")}\n${el.textContent}`); };
  return {
    el, act, close, toasts, seen,
    press: async (words: string) => { const b = await control(() => el, words).catch(say); await act(async () => { b.click(); }); },
    write: async (label: string, words: string) => {
      const f = await until(label, () => el.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)).catch(say);
      await act(async () => { f.value = words; f.dispatchEvent(new InputEvent("input", { bubbles: true })); });
    },
    says: (words: string, ms = 40_000) => until(`“${words}”`, () => el.textContent?.includes(words), ms).catch(say),
    /** Waits for something on this page, and says what stood there when it never came. */
    sees: <T>(what: string, read: () => T | Promise<T>, ms = 40_000) => until(what, read, ms).catch(say),
  };
}
