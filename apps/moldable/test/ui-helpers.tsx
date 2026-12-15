import { vi } from "vitest";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { Session } from "../src/core/session";
import type { Services, Store } from "../src/services";

export function memoryStore(): Store & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    set: async (k, v) => { data.set(k, v); },
    delete: async (k) => { data.delete(k); },
    list: async (prefix) => [...data.keys()].filter((k) => k.startsWith(prefix)),
  };
}

export function fakeServices() {
  const store = memoryStore();
  const services = {
    session: new Session(),
    store,
    workspace: { available: false, list: async () => [], read: async () => "", git: async () => ({ code: 0, stdout: "", stderr: "" }) },
    copy: vi.fn(async () => true),
    loadSample: vi.fn(async () => {}),
    listActions: async () => [],
  } satisfies Services;
  return { services, store };
}

/** Lets effects, store reads and view builds finish. */
export async function settle() {
  // Each act() flushes the effects of the render before it, and effects start the next promise: so go round a few times.
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

export function mount(ui: ComponentChild) {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => { render(ui, host); });
  return {
    host,
    q: (s: string) => host.querySelector<HTMLElement>(s),
    qa: (s: string) => [...host.querySelectorAll<HTMLElement>(s)],
    byText: (sel: string, text: string) => [...host.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text)),
    unmount: () => { act(() => { render(null, host); }); host.remove(); },
  };
}

/** The value, or a clear failure naming what was missing (instead of a `!` and a confusing crash later on). */
export function must<T>(value: T | null | undefined, what = "element"): T {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
}

export const click = (el: HTMLElement | null | undefined) => act(() => { must(el, "element to click").click(); });
export const key = (el: HTMLElement, k: string, init: KeyboardEventInit = {}) =>
  act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); });
/** A row of the open menu (menus draw outside the mounted host), matched by the start of its text: a shortcut or a `sub`
 * adds to the row's text. */
export const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith(text));
