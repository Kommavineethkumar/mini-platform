// @vitest-environment happy-dom
// Round sixty-nine, Keep 30 days and Forgive keep your place: in Settings › Trust, a legacy row's "Keep 30 days" lands the
// keyboard on that row's Strike once the line has an end, "Give them 30 days" on the first kept row once the banner goes,
// and a refused keep on the button pressed. A forgiven rewind's tick becomes a ring that holds the keyboard (from script
// only, never pressable), else the next tick still to forgive; a refused forgive stays on the tick. A polite status line
// says what happened. The host calls are as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { LeashMeta, LeashTick, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { defaultFormatDay } from "../../state/leash";
import { TrustLedger } from "./TrustLedger";

const DAY = 86_400_000;
const NOW = Date.now();
/** The end the host sends back for a kept line; not 30 days on the dot, so the words are seen to come from the host. */
const END = NOW + 30 * DAY + 3 * 3_600_000;
const dayOf = (ms: number) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let keepTrust: ReturnType<typeof vi.fn>;
let forgive: ReturnType<typeof vi.fn>;

const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: NOW - 20 * DAY, expiresAt: NOW + 40 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const legacy = (id: string) => line({ id: `rule:${id}`, ref: { store: "rule", id }, action: `notes.${id}.v1`, expiresAt: null, endsWith: undefined, legacy: true });
/** What the host does on keep: each named line gets an end and stops being legacy, and comes back as kept. */
const keepsThem = async (b: { ids: string[] }) => {
  lines = lines.map((x) => (b.ids.includes(x.id) ? { ...x, expiresAt: END, endsWith: "time", legacy: undefined } : x));
  return { kept: lines.filter((x) => b.ids.includes(x.id)), skipped: [] };
};
const leash = (ticks: LeashTick[]): LeashMeta => ({
  level: 1, since: NOW - 60_000, endsAt: null, uses: 0, rewinds: ticks.length, forgiven: ticks.filter((t) => t.forgiven).length, cleanStreak: 0, max: 3,
  because: "Because you rewound it, it asks every time again.", ticks,
});
const T1 = NOW - 3 * DAY;
const T2 = NOW - DAY;
const leashed = () => line({ id: "rule:k1", ref: { store: "rule", id: "k1" }, decision: "ask", expiresAt: null, leash: leash([{ at: T1, forgiven: false }, { at: T2, forgiven: false }]) });
const withTicks = (ticks: LeashTick[]) => { lines = lines.map((x) => (x.leash ? { ...x, leash: leash(ticks) } : x)); };

beforeEach(() => {
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  keepTrust = vi.fn(keepsThem);
  vi.spyOn(api, "keepTrust").mockImplementation(keepTrust as never);
  forgive = vi.fn(async () => { withTicks([{ at: T1, forgiven: true }, { at: T2, forgiven: false }]); return { line: lines[0] }; });
  vi.spyOn(api, "forgiveLeash").mockImplementation(forgive as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const settle = async () => { await flush(); await flush(); await flush(); };
const mount = async () => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: () => {}, replayOn: false }), root); });
  await settle();
};
/** The element a test goes on with, or a plain failure when it is missing. */
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const rowOf = (id: string) => must(root.querySelector<HTMLElement>(`#tl-line-rule_${id}`));
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); await Promise.resolve(); }); await settle(); };
const sentenceOf = (id: string) => rowOf(id).querySelector(".tl-sentence")?.textContent ?? "";

describe("Keep 30 days keeps your place", () => {
  it("a row's Keep lands on that row's Strike once the line has an end, and says the day the host gave it", async () => {
    lines = [legacy("a"), legacy("b"), line({ id: "rule:c", ref: { store: "rule", id: "c" } })];
    await mount();
    const words = sentenceOf("a");
    await press(rowOf("a").querySelector<HTMLElement>("button.tl-keep"));
    expect(keepTrust).toHaveBeenCalledWith({ ids: ["rule:a"], days: 30 });
    expect(rowOf("a").querySelector("button.tl-keep")).toBeNull();
    expect(document.activeElement).toBe(rowOf("a").querySelector("button.tl-strike"));
    expect(said()).toBe(`Kept for 30 days: ${words}. It ends on ${dayOf(END)}.`);
    expect(root.querySelector('[role="status"].tl-said')?.getAttribute("role")).toBe("status");
  });

  it("Give them 30 days lands on the first kept row once the banner goes, never the page", async () => {
    lines = [line({ id: "rule:c", ref: { store: "rule", id: "c" }, expiresAt: NOW + 10 * DAY }), legacy("a"), legacy("b"), legacy("d")];
    await mount();
    await press(root.querySelector<HTMLElement>("button.tl-keep-all"));
    expect(keepTrust).toHaveBeenCalledWith({ ids: ["rule:a", "rule:b", "rule:d"], days: 30 });
    expect(root.querySelector("button.tl-keep-all")).toBeNull();
    expect(root.querySelector(".tl-banner")).toBeNull();
    const kept = new Set(["tl-line-rule_a", "tl-line-rule_b", "tl-line-rule_d"]);
    const first = [...root.querySelectorAll<HTMLElement>("li.tl-row")].find((r) => kept.has(r.id));
    expect(first).toBeDefined();
    expect(document.activeElement).toBe(first);
    expect(document.activeElement).not.toBe(document.body);
    expect(said()).toBe(`Gave 3 permissions 30 days. They end on ${dayOf(END)}.`);
  });

  it("a refused row Keep keeps the keyboard on that Keep, with the error line and no status", async () => {
    keepTrust.mockImplementationOnce(async () => { throw new Error("The host said no."); });
    lines = [legacy("a"), legacy("b")];
    await mount();
    const keep = rowOf("a").querySelector<HTMLElement>("button.tl-keep");
    await press(keep);
    expect(root.textContent).toContain("The host said no.");
    expect(document.activeElement).toBe(rowOf("a").querySelector("button.tl-keep"));
    expect(said()).toBe("");
  });

  it("a refused Give them 30 days keeps the keyboard on it, and the host's missing keep is said plainly", async () => {
    keepTrust.mockImplementationOnce(async () => { throw Object.assign(new Error("Not found"), { status: 404 }); });
    lines = [legacy("a"), legacy("b")];
    await mount();
    await press(root.querySelector<HTMLElement>("button.tl-keep-all"));
    expect(root.textContent).toContain("This version of Mini can't give these permissions an end here yet.");
    expect(document.activeElement).toBe(root.querySelector("button.tl-keep-all"));
    expect(said()).toBe("");
  });

  it("a keep that kept nothing stays on the button pressed and says so", async () => {
    keepTrust.mockImplementationOnce(async () => ({ kept: [], skipped: [{ id: "rule:a", reason: "has_end" }] }));
    lines = [legacy("a"), legacy("b")];
    await mount();
    await press(rowOf("a").querySelector<HTMLElement>("button.tl-keep"));
    expect(document.activeElement).toBe(rowOf("a").querySelector("button.tl-keep"));
    expect(said()).toBe("This permission could not be kept. Remove it if you don't need it.");
  });
});

describe("Forgive keeps your place", () => {
  const tickAt = (at: number) => root.querySelector<HTMLElement>(`#tl-line-rule_k1 [data-tick="${at}"]`);

  it("lands on the ring the tick became, which says it was forgiven and can't be pressed", async () => {
    lines = [leashed()];
    await mount();
    const words = sentenceOf("k1");
    await press(tickAt(T1));
    expect(forgive).toHaveBeenCalledWith("rule:k1", { at: T1, via: "ledger" });
    const ring = must(tickAt(T1));
    expect(document.activeElement).toBe(ring);
    expect(ring.tagName).toBe("SPAN");
    expect(ring.classList.contains("forgiven")).toBe(true);
    expect(ring.getAttribute("role")).toBe("img");
    expect(ring.getAttribute("aria-label")).toBe(`Rewind on ${defaultFormatDay(T1)}, forgiven`);
    expect(ring.tabIndex).toBe(-1); // from script only: Tab never stops on it
    expect(ring.closest("button")).toBeNull();
    expect(said()).toBe(`Forgave the rewind on ${defaultFormatDay(T1)}: ${words}. It counts as clean; nothing is widened.`);
    // Pressing the ring does nothing: no second forgive.
    await press(ring);
    expect(forgive).toHaveBeenCalledTimes(1);
  });

  it("goes to the next tick still to forgive when the host no longer lists the one forgiven", async () => {
    forgive.mockImplementationOnce(async () => { withTicks([{ at: T2, forgiven: false }]); return { line: lines[0] }; });
    lines = [leashed()];
    await mount();
    await press(tickAt(T1));
    expect(tickAt(T1)).toBeNull();
    expect(document.activeElement).toBe(tickAt(T2));
    expect(document.activeElement?.tagName).toBe("BUTTON");
    // Round two hundred and seventy-four: the tick's name now also names the line it is on, after its own words.
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forgive the rewind on ${defaultFormatDay(T2)}: ${sentenceOf("k1")}`);
  });

  it("a refused forgive keeps the keyboard on the tick, with the error line and no status", async () => {
    forgive.mockImplementationOnce(async () => { throw new Error("The host said no."); });
    lines = [leashed()];
    await mount();
    await press(tickAt(T1));
    expect(root.textContent).toContain("The host said no.");
    expect(document.activeElement).toBe(tickAt(T1));
    expect(document.activeElement?.tagName).toBe("BUTTON");
    expect(said()).toBe("");
  });

  it("a rewind already forgiven elsewhere reads the lines again and lands on its ring", async () => {
    forgive.mockImplementationOnce(async () => {
      withTicks([{ at: T1, forgiven: true }, { at: T2, forgiven: false }]);
      throw Object.assign(new Error("x"), { detail: { reason: "no_rewind" } });
    });
    lines = [leashed()];
    await mount();
    await press(tickAt(T1));
    expect(root.textContent).toContain("That rewind is already forgiven, or it is no longer counted.");
    expect(document.activeElement).toBe(tickAt(T1));
    expect(document.activeElement?.classList.contains("forgiven")).toBe(true);
  });
});
