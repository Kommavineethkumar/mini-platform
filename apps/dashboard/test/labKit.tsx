// Shared by the tests of the Dashboard's own Labs: a fake host and storage, the App mounted with some settings, small finders.
import { render } from "preact";
import { act } from "preact/test-utils";
import { vi } from "vitest";
import type { HostApi, HostWidget } from "../src/client";
import { DOC_KEY } from "../src/core/doc";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import type { Instance, WidgetData, WidgetDecl } from "../src/core/types";
import { Store } from "../src/store";
import { App } from "../src/ui/App";

export const decl = (appId: string, id: string, o: Partial<WidgetDecl> = {}): WidgetDecl => ({
  appId, appName: appId.split(".").pop() ?? appId, id, title: `${id} widget`, action: `${id}.read`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60, placements: ["dashboard"], privacy: "private", ...o,
});

export interface LabHost extends HostApi { reads: { action: string; input: unknown }[]; opened: unknown[]; data: Record<string, WidgetData>; answers: Record<string, unknown> }
export function labHost(decls: WidgetDecl[], over: Partial<LabHost> = {}): LabHost {
  const h: LabHost = {
    reads: [], opened: [], data: {}, answers: {},
    async widgets() { return { decls, source: "widgets" }; }, async actions() { return []; },
    async invokeRead(action, input) {
      h.reads.push({ action, input });
      const a = h.answers[action];
      if (a instanceof Error) throw a;
      return a ?? {};
    },
    async invokePerson() { return {}; },
    async widgetRead(app, widget) { return { status: "ok", data: h.data[`${app}/${widget}`] ?? null, updatedAt: Date.now() } as HostWidget; },
    async activity() { return []; }, async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: (a) => { h.opened.push(a); }, async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
  return h;
}

export const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

export async function mountLab(root: HTMLElement, o: { settings?: Record<string, unknown>; host: HostApi; items?: Instance[]; mem?: Map<string, unknown>; setup?: boolean; workspace?: () => string }) {
  const mem = o.mem ?? new Map<string, unknown>();
  if (!mem.has(DOC_KEY)) mem.set(DOC_KEY, { v: 1, items: o.items ?? [], customs: {}, edited: true, seeded: [] });
  mem.set(SETUP_DISMISSED_KEY, !o.setup);
  const touched: string[] = [];
  const kv = { async get(k: string) { touched.push(k); return structuredClone(mem.get(k) ?? null); }, async set(k: string, v: unknown) { touched.push(k); mem.set(k, structuredClone(v)); } };
  const store = new Store({ host: o.host, kv, saveDelayMs: 0, settings: o.settings, ...(o.workspace ? { workspace: o.workspace } : {}) });
  await store.load();
  await act(async () => { render(<App store={store} />, root); });
  await settle();
  return { store, mem, touched };
}

/** A button by its label or words; one in an open dialog wins, as it does for the person. */
export const button = (name: string | RegExp) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'), ...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
  const says = [b.getAttribute("aria-label"), b.textContent?.trim()];
  return says.some((t) => typeof t === "string" && (typeof name === "string" ? t === name : name.test(t)));
});
export async function press(name: string | RegExp): Promise<void> {
  const b = button(name);
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => { b.focus(); b.click(); });
  await settle();
}
export async function key(el: Element | Window, k: string, o: KeyboardEventInit = {}): Promise<void> {
  await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await settle();
}
