// The view over the stand-in host of lab/fake.ts. `mini` is a proxy, so each test starts with a fresh host.
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeAll } from "vitest";
import { sample, type Sample } from "../lab/data";
import { makeFake, type Fake } from "../lab/fake";
import { MAKE_APP_LABEL, makeAppRequest } from "../../../sdk/js/src/makeApp";
import { askForCards, MAKE_CARDS_LABEL, makeCardsRequest } from "../../../sdk/js/src/makeCards";
import { sourceUrl } from "../../../sdk/js/src/source";

export const host: { now: Fake } = { now: makeFake(sample()) };
export const sdk = {
  sourceUrl, MAKE_APP_LABEL, makeAppRequest, MAKE_CARDS_LABEL, makeCardsRequest, askForCards,
  mini: new Proxy({}, { get: (_t, key) => (host.now.mini as Record<PropertyKey, unknown>)[key] }),
  isMiniError: (e: unknown) => e instanceof Error && "code" in e,
};
export const root = document.createElement("div");
document.body.append(root);

export const settle = (ms = 0) => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, ms && i === 0 ? ms : 1)); });
export const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
export const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
export const button = (name: string) => must(all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name || b.textContent?.trim() === name), name);
export const press = async (el: HTMLElement | string) => { const b = typeof el === "string" ? button(el) : el; await act(async () => { b.focus(); b.click(); }); await settle(); };
export const key = async (k: string, on: Element = document.activeElement ?? document.body) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { on.dispatchEvent(e); }); await settle(); return e; };
export const row = (id: string) => must(document.querySelector<HTMLElement>(`[data-row="${id}"]`), id);
export const calls = (action: string) => host.now.calls.filter(([a]) => a === action).map(([, i]) => i);
export const type = async (label: string, value: string) => { const box = must((all("input") as HTMLInputElement[]).find((i) => i.getAttribute("aria-label") === label || i.labels?.[0]?.textContent === label), label); await act(async () => { box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); }); };

// happy-dom lays nothing out, so nothing would ever come near: pictures load at once here.
Reflect.deleteProperty(globalThis, "IntersectionObserver");
let width = 0;
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("articles") ? width : 0; } });
export async function start(o: { width?: number; params?: unknown; change?: (s: Sample) => void; settings?: Record<string, unknown>; host?: (f: Fake) => void } = {}) {
  width = o.width ?? 500;
  const data = sample();
  o.change?.(data);
  host.now = makeFake(data, { ...(o.params === undefined ? {} : { params: o.params }), ...(o.settings ? { settings: o.settings } : {}) });
  o.host?.(host.now);
  const { App } = await import("../src/ui/App");
  const { h } = await import("preact");
  await act(async () => render(h(App, {}), root));
  await settle();
}
export const stop = () => { act(() => render(null, root)); document.querySelector("#mini-overlay-root")?.replaceChildren(); };
// The first import of the whole app takes a while on a busy computer; it is not part of what a test measures.
beforeAll(async () => { await import("../src/ui/App"); }, 60_000);
