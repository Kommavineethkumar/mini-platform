// @vitest-environment happy-dom
// Ask often: a request the person makes again and again is kept from Recent, and one press asks it. Nothing is kept unless they say
// so, and nothing at all in a team's workspace.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { hasOften, OFTEN_KEY, OFTEN_MAX, OFTEN_TEXT_MAX, oftenProblem, readOften, withOften, withoutOften } from "../src/core/often";
import type { AskResult } from "../src/core/ownCalls";
import { HistoryList } from "../src/ui/LiveBits";
import { OftenAsks, useOften } from "../src/ui/Often";

const sdk = vi.hoisted(() => ({ context: { workspace: "local:mine" }, kv: new Map<string, unknown>(), broken: false }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; }, on: () => () => {},
  kv: { get: async (k: string) => sdk.kv.get(k), set: async (k: string, v: unknown) => { if (sdk.broken) throw new Error("full"); sdk.kv.set(k, v); }, delete: async (k: string) => { if (sdk.broken) throw new Error("full"); sdk.kv.delete(k); } },
} }));
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 30)); });

describe("the list", () => {
  it("holds each request once, in the order they were kept, and has an end", () => {
    const one = must(withOften([], "  What is  on today? "));
    expect(one).toEqual(["What is on today?"]);
    expect(oftenProblem(one, "what is on today")).toMatch(/already/);
    expect(withOften(one, "what is on today")).toBeNull();
    expect(hasOften(one, "What is on tomorrow?")).toBe(false);
    const full = Array.from({ length: OFTEN_MAX }, (_, i) => `ask ${i}`);
    expect(oftenProblem(full, "one more")).toContain(`${OFTEN_MAX} requests`);
    expect(oftenProblem([], "x".repeat(OFTEN_TEXT_MAX + 1))).toMatch(/too long/);
    expect(oftenProblem([], " ")).not.toBe("");
  });
  it("puts a removed one back where it was, and reads anything odd as nothing", () => {
    expect(withOften(withoutOften(["a", "b", "c"], "b"), "b", 1)).toEqual(["a", "b", "c"]);
    expect(readOften([null, "a", "A.", 3, " ", "b"])).toEqual(["a", "b"]);
    expect(readOften({ a: 1 })).toEqual([]);
  });
});

let root: HTMLElement | null = null;
afterEach(async () => {
  const el = root;
  if (el) { await act(() => render(null, el)); el.remove(); root = null; }
  document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null);
  sdk.kv.clear(); sdk.broken = false; sdk.context = { workspace: "local:mine" };
});
async function mount(ask: (text: string) => Promise<AskResult | undefined> = async () => ({ sent: true })) {
  const s = { ...emptyVoiceSession(), history: [{ id: "h1", text: "What is on today?", at: 1_000, agent: null, reply: "Two things." }] };
  function Here() {
    const often = useOften();
    return <>{often && <OftenAsks often={often} ask={ask} />}<HistoryList s={s} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} often={often} wordsOf={async () => "What is on today?"} /></>;
  }
  const el = document.createElement("div");
  root = el; document.body.append(el);
  await act(() => render(<Here />, el));
  await settle();
  return el;
}
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label);
const press = async (label: string) => { await act(() => { must(button(label)).click(); }); await settle(); };
const menu = async () => { await press("More for “What is on today?”"); return [...document.querySelectorAll('[role="menuitem"]')]; };
const item = (list: Element[], text: string) => list.find((x) => x.textContent?.trim() === text) as HTMLElement | undefined;

describe("Ask often", () => {
  it("is not there until something is kept, keeps a request from its menu, and asks it with one press", async () => {
    const asked: string[] = [];
    const el = await mount(async (text) => { asked.push(text); return { sent: true }; });
    expect(el.querySelector(".often")).toBeNull();
    const row = item(await menu(), "Keep under Ask often");
    await act(() => { must(row).click(); });
    await settle();
    expect(sdk.kv.get(OFTEN_KEY)).toEqual(["What is on today?"]);
    expect(el.querySelector(".hist-status")?.textContent).toMatch(/Kept under Ask often/);
    await press("Ask “What is on today?”");
    expect(asked).toEqual(["What is on today?"]);
    expect(item(await menu(), "Keep under Ask often")).toBeUndefined();
  });

  it("says why nothing was asked, and asks once for a double press", async () => {
    sdk.kv.set(OFTEN_KEY, ["What is on today?"]);
    let n = 0;
    const el = await mount(async () => { n++; return { sent: false, reason: "busy" }; });
    await act(() => { const b = must(button("Ask “What is on today?”")); b.click(); b.click(); });
    await settle();
    expect(n).toBe(1);
    expect(el.querySelector(".often-said")?.textContent).toMatch(/in the middle of something/);
  });

  it("takes one out with Edit, and Undo puts it back in its place with the keyboard on it", async () => {
    sdk.kv.set(OFTEN_KEY, ["First", "Second", "Third"]);
    const el = await mount();
    await press("Edit Ask often");
    must(button("Remove “Second”")).focus();
    await press("Remove “Second”");
    expect(sdk.kv.get(OFTEN_KEY)).toEqual(["First", "Third"]);
    expect(document.activeElement?.textContent).toBe("Undo");
    await press("Undo");
    expect(sdk.kv.get(OFTEN_KEY)).toEqual(["First", "Second", "Third"]);
    expect(el.querySelector(".often")?.contains(document.activeElement)).toBe(true);
    await press("Done editing Ask often");
    expect(button("Ask “First”")).toBeDefined();
  });

  it("still offers Undo when the last one is taken out", async () => {
    sdk.kv.set(OFTEN_KEY, ["Only"]);
    const el = await mount();
    await press("Edit Ask often"); await press("Remove “Only”");
    expect(sdk.kv.has(OFTEN_KEY)).toBe(false);
    await press("Undo");
    expect(sdk.kv.get(OFTEN_KEY)).toEqual(["Only"]);
    expect(el.querySelector(".often-gone")).toBeNull();
  });

  it("says so when it could not be saved, and keeps what was there", async () => {
    sdk.kv.set(OFTEN_KEY, ["First"]);
    sdk.broken = true;
    const el = await mount();
    await press("Edit Ask often"); await press("Remove “First”");
    expect(el.querySelector(".often-said")?.textContent).toMatch(/could not be saved/);
    expect(button("Remove “First”")).toBeDefined();
    const row = item(await menu(), "Keep under Ask often");
    await act(() => { must(row).click(); });
    await settle();
    expect(el.querySelector(".hist-status")?.textContent).toMatch(/could not be saved/);
  });

  it("keeps and shows nothing in a team's workspace", async () => {
    sdk.context = { workspace: "org:acme:ws1" };
    sdk.kv.set(OFTEN_KEY, ["What is on today?"]);
    const el = await mount();
    expect(el.querySelector(".often")).toBeNull();
    expect(item(await menu(), "Keep under Ask often")).toBeUndefined();
  });
});
