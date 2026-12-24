// What the Bot Studio tests share: a host that keeps its storage in a map, a controller with two bots (Relay, then
// Scout, whose chat is open), the Studio drawn in a real DOM, and the few ways a test finds and works a control.
// A test file calls `studioHarness()` once at its top; the mount and its clean-up are registered for every test in it.
import { loadEngine } from "../src/core/session";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, vi } from "vitest";
import { BotStudioModal } from "../src/ui/BotStudio";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import type { Conversation } from "../src/core/types";
import type { BotStudioTab } from "../src/ui/uiState";

// biome-ignore lint/suspicious/noExplicitAny: a host action's input and output are whatever the action takes
export type Invoke = (action: string, input: any) => any;

type KvArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

/** A host with a map for storage. `reply` is what its model answers. `invoke` answers the app actions a test cares about; the rest succeed empty. */
export function stubHost(o: { invoke?: Invoke; kvGet?: (key: string, stored: unknown) => unknown; reply?: string } = {}) {
  const data = new Map<string, unknown>();
  const invoked: { action: string; input: unknown }[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: {
      get: async (k: string) => (o.kvGet ? o.kvGet(k, data.get(k)) : data.get(k)),
      set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
      delete: async (k: string) => void data.delete(k),
    },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
    cap: async (cap: string, op: string, arg: KvArg) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: o.reply ?? "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async (action: string, input: unknown) => { invoked.push({ action, input }); return o.invoke ? o.invoke(action, input) : { status: "ok", output: {} }; },
  };
  return { mini, data, invoked };
}

const INIT = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

function Host({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <BotStudioModal c={c} s={s} />;
}

export function studioHarness() {
  let root: HTMLElement;
  const controllers: Controller[] = [];
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(async () => {
    await act(() => render(null, root));
    root.remove();
    for (const c of controllers.splice(0)) c.dispose();
    vi.restoreAllMocks();
  });

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

  /** A controller with two bots: Relay, then Scout (the open chat). */
  const setup = async (o: Parameters<typeof stubHost>[0] = {}) => {
    const host = stubHost(o);
    const c = new Controller(host.mini as never, INIT);
    controllers.push(c);
    await c.load();
    // `load()` starts fetching the turn engine in the background; a person cannot click before it lands, so wait for it
    // here (on demand under vitest it is transformed from source, which takes longer than a few ticks).
    await loadEngine();
    await act(async () => { await c.createBot("Relay", "Escalations", "Hand things on", { mode: "ask" }); });
    const relay = c.state.conv?.id ?? "";
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const scout = c.state.conv?.id ?? "";
    return { c, ...host, relay, scout };
  };

  /** Change a bot's stored record and what the view holds of it, as a run or another pane would have. */
  const patchBot = async (c: Controller, data: Map<string, unknown>, id: string, patch: Partial<Conversation>) => {
    data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), ...patch });
    await act(async () => {
      c.set({
        ...(c.state.conv?.id === id ? { conv: { ...c.state.conv, ...patch } } : {}),
        convs: c.state.convs.map((x) => (x.id === id ? { ...x, ...patch } : x)),
      });
    });
  };

  /** The Studio on one bot's tab, drawn and settled. */
  const open = async (c: Controller, id: string, tab?: BotStudioTab) => {
    await act(() => { c.openBotStudio(id, tab); });
    await act(() => render(<Host c={c} />, root));
    await settle();
  };

  const panel = (t: BotStudioTab) => {
    const el = root.querySelector<HTMLElement>(`.bs-panel[data-tab="${t}"]`);
    if (!el) throw new Error(`No ${t} panel`);
    return el;
  };
  const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('.bs-tabs [role="tablist"] [role="tab"]')];
  /** A tab's own name: what it is called, without the mark that says it holds unsaved changes. */
  const tabName = (t: Element) => (t.textContent ?? "").replace(/•, unsaved changes$/, "").trim();
  /** The names of the tabs that are marked as holding unsaved changes, in the order they are drawn. */
  const unsavedTabs = () => tabs().filter((t) => t.querySelector(".bs-tab-mark")).map(tabName);
  const goTab = async (label: string) => {
    const t = tabs().find((x) => tabName(x) === label);
    if (!t) throw new Error(`No tab named ${label}`);
    await act(async () => { t.click(); });
    await settle();
  };
  /** The sections of a panel, by their accessible names, in the order they are drawn. */
  const sections = (t: BotStudioTab) => [...panel(t).querySelectorAll("section[aria-label]")].map((x) => x.getAttribute("aria-label") ?? "");
  const section = (t: BotStudioTab, label: string) => panel(t).querySelector<HTMLElement>(`section[aria-label="${label}"]`);
  const button = (text: string, within: ParentNode = root) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  const click = async (el: Element | null | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(async () => { (el as HTMLElement).click(); });
    await settle();
  };
  /** The control a visible label names, inside `within`. */
  const field = <T extends HTMLElement = HTMLInputElement>(label: string, within: ParentNode = root): T => {
    const l = [...within.querySelectorAll<HTMLLabelElement>("label")].find((x) => x.htmlFor && x.textContent?.trim() === label);
    const el = l ? document.getElementById(l.htmlFor) : within.querySelector(`[aria-label="${label}"]`);
    if (!el) throw new Error(`No control named ${label}`);
    return el as T;
  };
  const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
    await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const choose = async (el: HTMLSelectElement, v: string) => {
    await act(async () => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  const stored = (data: Map<string, unknown>, id: string) => data.get(`conv:${id}`) as Record<string, unknown> | undefined;

  return { root: () => root, settle, setup, patchBot, open, panel, tabs, unsavedTabs, goTab, sections, section, button, click, field, type, choose, stored };
}
