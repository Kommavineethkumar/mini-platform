// Draws the whole view over a fake host, and finds things the way a person does: by what they say.
import { render } from "preact";
import { act } from "preact/test-utils";
import { practiceShop } from "../src/core/practice";
import type { LabsOn } from "../src/host";
import { Tests } from "../src/model";
import { App } from "../src/ui/App";
import { fakeHost } from "./fakeHost";

export const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`Not on the page: ${what}`); return v; };
export const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 4)); });

export async function draw(answer?: Parameters<typeof fakeHost>[0], o: { width?: number; labs?: Partial<LabsOn>; before?: (m: Tests) => void | Promise<void> } = {}) {
  const box = document.body.appendChild(document.createElement("div")), h = fakeHost(answer ?? practiceShop(), o.labs), m = new Tests(h.host, 0);
  Object.defineProperty(window, "innerWidth", { value: o.width ?? 1280, configurable: true });
  await m.load();
  await o.before?.(m);
  await act(async () => { render(<App m={m} />, box); });
  await settle();
  const named = (el: Element): string => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
  const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
  const button = (name: string | RegExp, from: ParentNode = document) => must([...from.querySelectorAll<HTMLElement>("button")].find((b) => (typeof name === "string" ? named(b) === name : name.test(named(b)))), String(name));
  /** The one-press action on a row of the answer. */
  const value = (name: string) => must(all(`[role="treeitem"][aria-label^="${name}: "] .jv-pick`)[0], `the row ${name}`);
  const field = (label: string) => must(all("input,textarea,select").find((f) => f.getAttribute("aria-label") === label || document.querySelector(`label[for="${f.id}"]`)?.textContent === label), label) as HTMLInputElement;
  const press = async (b: HTMLElement) => { await act(async () => { b.focus(); b.click(); }); await settle(); };
  const type = async (f: HTMLInputElement, v: string) => { await act(async () => { f.focus(); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  const key = async (el: Element, k: string, more: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
  const pick = async (label: string, v: string) => { const f = field(label) as unknown as HTMLSelectElement; await act(async () => { f.value = v; f.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
  const send = async () => { await act(async () => { must(box.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
  const end = () => { render(null, box); box.remove(); };
  return { ...h, m, box, button, value, field, press, type, key, pick, send, end, all, named, text: () => document.body.textContent ?? "" };
}
export type Drawn = Awaited<ReturnType<typeof draw>>;
