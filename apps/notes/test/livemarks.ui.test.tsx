// @vitest-environment happy-dom
// "Text that looks like what it means" (labs) in the note editor, in a team note: nothing with the switch off; with it on, the
// drawn letters are always the box's own, through typing, a teammate's edit, words being composed, another note, Preview, view
// only and a flip while the note is open; and the plain box whenever the two would not agree.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import type { CollabRole } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; },
    request: async () => ({}), kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" }, handle: () => () => {}, sidebar: { on: () => () => {} },
    on: (name: string, fn: (v: unknown) => void) => { const s = mocks.on.get(name) ?? new Set(); s.add(fn); mocks.on.set(name, s); return () => s.delete(fn); },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import { MOST_LETTERS } from "../src/livemarks/layer";
import { note, noteScope, sharedNotes } from "./shared-portal";

/** Answers at once with the room a box has, as a browser does before it first paints. */
const sizes = new Set<{ say: (width: number) => void }>();
class Sized {
  private readonly seen = new Set<Element>();
  constructor(private readonly fn: ResizeObserverCallback) { sizes.add(this); }
  say = (width: number) => { if (this.seen.size) this.fn([...this.seen].map((target) => ({ target, contentRect: { width } })) as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver); };
  observe(el: Element) { this.seen.add(el); if (el.matches("textarea, .live-size")) queueMicrotask(() => this.say(600)); }
  unobserve(el: Element) { this.seen.delete(el); }
  disconnect() { this.seen.clear(); sizes.delete(this); }
}
beforeEach(() => { vi.stubGlobal("ResizeObserver", Sized); mocks.on.clear(); });

const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
afterEach(async () => { await tick(); render(null, host); rooms.splice(0).forEach((r) => { r.close(); }); vi.unstubAllGlobals(); });

const PLAN = "Plan\n\n## Food\n- [x] bread #shop\n- [ ] **tea**, see [[Other note]] and [[Lost]]\n\n> park\n";
const tick = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(on: boolean, role: CollabRole = "member", text = PLAN) {
  mocks.settings = { labsLiveMarks: on };
  const net = sharedNotes();
  net.portal.set("n_a", note("n_a", text)); net.portal.set("n_b", note("n_b", "Other note\n\n# Here"));
  const scope = noteScope(role), device = net.device(scope);
  mocks.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); }); await tick();
  await openRow("Plan");
  return net;
}
const openRow = async (title: string) => { await act(async () => { [...host.querySelectorAll<HTMLElement>(".item")].find((x) => x.querySelector(".title")?.textContent === title)?.click(); }); await tick(); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'); if (!ta) throw new Error("no text box"); return ta; };
const layer = () => host.querySelector<HTMLElement>(".live-layer");
const rows = () => [...(host.querySelector(".live-sheet")?.children ?? [])] as HTMLElement[];
const drawn = () => rows().map((r) => r.textContent).join("");
const isLive = () => box().dataset.live !== undefined;
/** What is drawn is what the box holds, whenever anything is drawn. */
const agrees = () => { expect(isLive()).toBe(true); expect(drawn()).toBe(`${box().value}\n`); };
const type = async (text: string) => { await act(async () => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
/** happy-dom leaves out what is being composed. */
const composing = (type: string, data: string) => Object.assign(new CompositionEvent(type, { bubbles: true }), { data });
const flip = async (on: boolean) => { mocks.settings = { labsLiveMarks: on }; await act(async () => { for (const fn of mocks.on.get("settings") ?? []) fn(mocks.settings); }); await tick(); };
const mode = async (name: string) => { await act(async () => { [...host.querySelectorAll<HTMLElement>('[aria-label="Editor mode"] button')].find((b) => b.textContent === name)?.click(); }); await tick(); };

describe("text that looks like what it means", () => {
  it("off: the box is as it was", async () => {
    await open(false);
    expect(layer()).toBeNull(); expect(isLive()).toBe(false);
  });

  it("draws the note's own letters by what they are, hidden from a screen reader", async () => {
    await open(true);
    agrees();
    expect(rows().map((r) => r.className)).toEqual(["h1", "", "h2", "done", "", "", "quote", ""]);
    expect(layer()?.getAttribute("aria-hidden")).toBe("true");
    expect(rows()[4]?.querySelector(".b")?.textContent).toBe("tea");
    expect([...(rows()[4]?.querySelectorAll(".w") ?? [])].map((w) => [w.textContent, w.classList.contains("gone")])).toEqual([["Other note", false], ["Lost", true]]);
    expect(rows()[3]?.querySelector(".t")?.closest(".s")).toBeNull();
  });

  it("follows typing at once and leaves the lines that did not change alone", async () => {
    await open(true);
    const kept = rows()[6];
    box().value = PLAN.replace("bread", "warm **bread**");
    box().dispatchEvent(new Event("input", { bubbles: true }));
    agrees();
    expect(rows()[6]).toBe(kept);
    await type("```\nPlan\n# not a heading\n```\n# Yes");
    agrees();
    expect(rows().map((r) => r.className)).toEqual(["code first", "code", "code", "code last", "h1"]);
    await type("");
    agrees();
    await tick(900);
  });

  it("shows a teammate's edit, and a link to a note that was made since", async () => {
    const net = await open(true);
    net.teammate("n_a", (t) => t.replace("## Food", "## Food and drink\n- cheese"));
    await tick();
    expect(box().value).toContain("cheese"); agrees();
    net.portal.set("n_c", note("n_c", "Lost"));
    net.teammate("n_c", (t) => `${t}\nfound`);
    await tick(30);
    expect([...host.querySelectorAll(".live-sheet .w")].map((w) => w.classList.contains("gone"))).toEqual([false, false]);
  });

  it("words being composed are drawn and underlined until they are done", async () => {
    await open(true);
    const ta = box(), at = PLAN.indexOf("bread");
    ta.setSelectionRange(at, at);
    ta.dispatchEvent(composing("compositionstart", ""));
    for (const w of ["に", "日本"]) {
      ta.dispatchEvent(composing("compositionupdate", w));
      ta.value = PLAN.slice(0, at) + w + PLAN.slice(at);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      expect(drawn()).toBe(`${ta.value}\n`);
      expect(host.querySelector(".live-sheet .ime")?.textContent).toBe(w);
    }
    await act(async () => { ta.dispatchEvent(composing("compositionend", "日本")); });
    expect(host.querySelector(".live-sheet .ime")).toBeNull(); agrees();
    await tick(900);
  });

  it("another note, Preview and back, view only, and a flip while the note is open", async () => {
    await open(true);
    await openRow("Other note"); agrees();
    await mode("Preview"); expect(layer()).toBeNull();
    await mode("Write"); agrees();
    await flip(false); expect(layer()).toBeNull(); expect(isLive()).toBe(false);
    await flip(true); agrees();
    render(null, host);
    await open(true, "viewer"); await mode("Write");
    expect(box().readOnly).toBe(true); agrees();
  });

  it("the plain box when the copy is not as tall as the box, until it is another width; and for a very long note", async () => {
    await open(true);
    agrees();
    Object.defineProperty(box(), "clientHeight", { configurable: true, get: () => 400 });
    Object.defineProperty(box(), "scrollHeight", { configurable: true, get: () => 900 });
    const long = PLAN.replace("park", "park by the lake");
    await type(long); agrees();
    await tick(400);
    expect(isLive()).toBe(false);
    await type(`${long}more`); expect(isLive()).toBe(false);
    Object.defineProperty(box(), "scrollHeight", { configurable: true, get: () => 0 });
    await act(async () => { for (const s of [...sizes]) s.say(500); }); await tick();
    agrees();
    await type("a ".repeat(MOST_LETTERS / 2 + 1));
    expect(isLive()).toBe(false); expect(rows()).toEqual([]);
    await type("short"); agrees();
    await tick(900);
  });
});
