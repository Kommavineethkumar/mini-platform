// @vitest-environment happy-dom
// Labs: Stain, round ninety-eight: the memory sheet's "Values from web pages the agent put into Mini" (ui/StainWritten.tsx).
// The Agent keeps, per workspace on this device for 7 days, each page value it wrote into a note or a file, saved to its
// memory, or that came back in a paste with the private flavour (core/stain-carry.ts), so a later chat marks it again. The
// person can now see that list (one row per value and site, where it went and when) and forget one value, or all of them
// behind a confirm, with the real controller and its storage. Nothing with the lab off; another workspace is never listed
// nor forgotten; a card number is never shown in full.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIPBOARD_VIA, MEMORY_VIA, STAIN_CARRY_KEY, cleanCarried, type CarriedStain } from "../src/core/stain-carry";
import { STAIN_UNDO_KEY, writtenRows } from "../src/core/stain-notes";
import { Controller } from "../src/ui/controller";
import { StainWritten, WRITTEN_FAILED, writtenForgotSaid, writtenLine, writtenShown } from "../src/ui/StainWritten";
import { STAIN_FORGOT, postToShell, tellStainForgot } from "../src/ui/stainForgotTell";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const entry = (value: string, via: string, ago: number, workspace = "test", origin = SITE, earlier?: string[]): CarriedStain =>
  earlier ? { value, origin, via, workspace, at: NOW - ago, earlier } : { value, origin, via, workspace, at: NOW - ago };

describe("writtenRows (Labs: Stain)", () => {
  it("one row per value and site in the workspace, every place it went, newest first", () => {
    const list = cleanCarried([
      entry(ADDR, "Notes", 5 * H),
      entry("REFUNDS@harbourferries-claims.example", MEMORY_VIA, 2 * H),
      entry(ADDR, "Editor", 1 * H, "test", SITE, ["Files"]),
      entry("ops@harbourferries.example", CLIPBOARD_VIA, 3 * H),
      entry("other@elsewhere.example", "Notes", 1 * H, "other"),
      entry(ADDR, "Notes", 90 * 60_000, "test", "another.example"),
    ], NOW);
    const rows = writtenRows(list, "test");
    expect(rows.map((r) => [r.value.toLowerCase(), r.origin])).toEqual([
      [ADDR, SITE],
      [ADDR, "another.example"],
      ["ops@harbourferries.example", SITE],
    ]);
    expect(rows[0]?.places).toEqual(["Editor", "Files", "Notes", MEMORY_VIA]);
    expect(rows[0]?.at).toBe(NOW - H);
    expect(writtenRows(list, "nowhere")).toEqual([]);
  });

  it("says where a row went and when, in words", () => {
    expect(writtenLine({ origin: SITE, places: ["Notes"], at: NOW - 2 * H }, NOW)).toBe(`From ${SITE}. In Notes, 2 h ago.`);
    expect(writtenLine({ origin: SITE, places: ["Notes", "Editor", MEMORY_VIA], at: NOW - 10_000 }, NOW)).toBe(`From ${SITE}. In Notes, Editor and memory, just now.`);
    expect(writtenLine({ origin: SITE, places: [CLIPBOARD_VIA], at: NOW - 30 * H }, NOW)).toBe(`From ${SITE}. In a pasted message, yesterday.`);
    expect(writtenLine({ origin: SITE, places: ["Notes"], at: NOW - 4 * 24 * H }, NOW)).toMatch(/^From harbourferries\.example\. In Notes, on \S+ \d+\.$|^From harbourferries\.example\. In Notes, on \d+ \S+\.$/);
  });

  it("never shows a card or routing number in full, and speaks it by its kind", () => {
    expect(writtenShown("4242 4242 4242 4242")).toBe("Card number ending 4242");
    expect(writtenShown("021000021")).toBe("Routing number ending 021");
    expect(writtenShown(ADDR)).toBe(ADDR);
    expect(writtenShown("€22")).toBe("€22");
    expect(writtenForgotSaid({ value: "4242424242424242", origin: "cards.example" }, 2)).toBe("Forgot a card number from cards.example. It is no longer marked when read back. 2 are still kept.");
    expect(writtenForgotSaid({ value: ADDR, origin: SITE }, 1)).toBe(`Forgot ${ADDR} from ${SITE}. It is no longer marked when read back. 1 is still kept.`);
    expect(writtenForgotSaid({ value: ADDR, origin: SITE }, 0)).toContain("None is kept now.");
    expect(writtenForgotSaid(undefined, 0)).toBe("Forgot every value here. None is kept now.");
  });
});

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    data,
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    // The host's compare-and-swap, as storage.kv answers it.
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      const cur = data.get(a.key);
      if (JSON.stringify(cur) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
      if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
      else data.delete(a.key);
      return { swapped: true };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
  const s = stub(settings);
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  return { c, s, data: s.data };
}
const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const show = async (c: Controller, inSheet = false) => {
  await act(() => render(inSheet ? <Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet> : <StainWritten c={c} />, root));
  await settle();
};
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li button")];
const named = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const press = async (b: HTMLButtonElement | undefined) => {
  if (!b) throw new Error("no button");
  b.focus();
  await act(() => b.click());
  await settle();
};
const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());

const LIST = [
  entry("desk@harbourferries.example", "Notes", 3 * H),
  entry("ops@harbourferries.example", MEMORY_VIA, 2 * H),
  entry(ADDR, "Notes", 90 * 60_000, "test", SITE),
  entry(ADDR, "Editor", 1 * H),
  entry("other@elsewhere.example", "Notes", 1 * H, "other", "elsewhere.example"),
];

describe("Values from web pages the agent put into Mini (Labs: Stain)", () => {
  it("shows nothing and reads nothing with the lab off", async () => {
    const { c, s } = await setup({}, LIST);
    const get = vi.spyOn(s.kv, "get");
    await show(c);
    expect(root.textContent).toBe("");
    expect(get.mock.calls.some(([k]) => k === STAIN_CARRY_KEY)).toBe(false);
    expect(await c.stainWrittenList()).toEqual([]);
  });

  it("shows nothing when nothing is kept", async () => {
    const { c } = await setup({ labsStain: true }, []);
    await show(c);
    expect(root.textContent).toBe("");
  });

  it("lists this workspace's values, newest first, with where each went and when, and never another workspace's", async () => {
    const { c } = await setup({ labsStain: true }, LIST);
    await show(c);
    const section = root.querySelector("section");
    expect(section?.getAttribute("aria-label")).toBe("Values from web pages the agent put into Mini");
    const items = [...root.querySelectorAll("ul.mem-list > li .mem-text")].map((el) => el.textContent);
    expect(items).toEqual([
      `${ADDR}From ${SITE}. In Editor and Notes, 1 h ago.`,
      `ops@harbourferries.exampleFrom ${SITE}. In memory, 2 h ago.`,
      `desk@harbourferries.exampleFrom ${SITE}. In Notes, 3 h ago.`,
    ]);
    expect(root.textContent).not.toContain("elsewhere.example");
    expect(root.textContent).toContain("Kept on this device for 7 days for “Warn before web text is sent” (Labs).");
    expect(rows().map((b) => b.getAttribute("aria-label"))).toEqual([
      `Forget ${ADDR} from ${SITE}`,
      `Forget ops@harbourferries.example from ${SITE}`,
      `Forget desk@harbourferries.example from ${SITE}`,
    ]);
    const all = named("Forget all")[0];
    expect(all?.getAttribute("aria-label")).toBe("Forget all values the agent put into Mini");
    expect(status()).toBe("");
  });

  it("a card number is listed by its kind and last four digits only", async () => {
    const { c } = await setup({ labsStain: true }, [entry("4242 4242 4242 4242", "Notes", H, "test", "cards.example")]);
    await show(c);
    expect(root.textContent).toContain("Card number ending 4242");
    expect(root.textContent).not.toContain("4242 4242");
    expect(rows()[0]?.getAttribute("aria-label")).toBe("Forget a card number from cards.example");
  });

  it("Forget takes one value for its site out of storage, every app it went into, and the next row takes the keyboard", async () => {
    const { c, data } = await setup({ labsStain: true }, LIST);
    await show(c);
    await press(rows()[0]);
    const left = keptIn(data);
    expect(left.some((e) => e.value === ADDR)).toBe(false);
    expect(left.map((e) => e.value).sort()).toEqual(["desk@harbourferries.example", "ops@harbourferries.example", "other@elsewhere.example"]);
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(rows()[0]);
    expect(document.activeElement?.getAttribute("aria-label")).toContain("ops@harbourferries.example");
    expect(status()).toBe(`Forgot ${ADDR} from ${SITE}. It is no longer marked when read back. 2 are still kept.`);
    // Round one hundred and eighty-five: a row's forget from here is kept for an Undo (stain-written-undo.test.tsx).
    expect(Array.isArray(data.get(STAIN_UNDO_KEY))).toBe(true);
  });

  it.each(["one", "all"] as const)("does not say none remain after an unreadable saved-values check following Forget %s", async mode => {
    const { c, data } = await setup({ labsStain: true }, LIST);
    const read = vi.spyOn(c, "stainWrittenList");
    const forget = vi.spyOn(c, "forgetStainWritten");
    await show(c, true);
    read.mockRejectedValueOnce(new Error("Could not read the remaining values"));
    if (mode === "one") await press(rows()[0]);
    else {
      await press(named("Forget all")[0]);
      await press(root.querySelector("[data-stain-written-confirm] button") as HTMLButtonElement);
    }
    expect(status()).not.toContain("None is kept now.");
    expect(root.textContent).toContain("Mini could not read which values are still kept.");
    const retry = named("Retry saved values")[0];
    expect(document.activeElement).toBe(retry);
    expect(read).toHaveBeenCalledTimes(2);
    expect(forget).toHaveBeenCalledTimes(1);
    expect(keptIn(data).filter(e => e.workspace === "test")).toHaveLength(mode === "one" ? 2 : 0);
    const beforeRetry = structuredClone(data.get(STAIN_CARRY_KEY));
    await act(() => { retry?.click(); retry?.click(); });
    await settle();
    expect(read).toHaveBeenCalledTimes(3);
    expect(forget).toHaveBeenCalledTimes(1);
    expect(data.get(STAIN_CARRY_KEY)).toEqual(beforeRetry);
    expect(rows()).toHaveLength(mode === "one" ? 2 : 0);
    expect(status()).toBe(mode === "one" ? "2 are still kept." : "None is kept now.");
  });

  it("does not retry an unreadable saved-values check after leaving that workspace", async () => {
    const { c, s } = await setup({ labsStain: true }, LIST);
    const read = vi.spyOn(c, "stainWrittenList").mockRejectedValueOnce(new Error("Saved values offline"));
    const forget = vi.spyOn(c, "forgetStainWritten");
    await show(c);
    const retry = named("Retry saved values")[0];
    expect(retry).toBeDefined();
    s.context.workspace = "other";
    await act(() => retry?.click());
    expect(read).toHaveBeenCalledTimes(1);
    expect(forget).not.toHaveBeenCalled();
    await show(c);
    expect(root.textContent).toContain("other@elsewhere.example");
    expect(root.textContent).not.toContain(ADDR);
    expect(named("Retry saved values")).toEqual([]);
  });

  it("the last row's Forget moves the keyboard to the row before it", async () => {
    const { c } = await setup({ labsStain: true }, LIST);
    await show(c);
    await press(rows()[2]);
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(rows()[1]);
  });

  it("the only row's Forget moves the keyboard to its Undo (round two hundred), and the heading and line stay", async () => {
    const { c } = await setup({ labsStain: true }, [entry(ADDR, "Notes", H)]);
    await show(c, true);
    await press(rows()[0]);
    expect(rows()).toHaveLength(0);
    expect(root.querySelector(".menu-head")?.textContent).toBe("Values from web pages the agent put into Mini");
    expect(status()).toContain("None is kept now.");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Undo: keep ${ADDR} from ${SITE} again`);
  });

  it("a forget that fails keeps the row and the keyboard on it, and says so", async () => {
    const { c, s, data } = await setup({ labsStain: true }, LIST);
    await show(c);
    vi.spyOn(s, "cap").mockRejectedValue(new Error("busy"));
    vi.spyOn(s.kv, "set").mockRejectedValue(new Error("busy"));
    const before = rows()[1];
    await press(before);
    expect(status()).toBe(WRITTEN_FAILED);
    expect(rows()).toHaveLength(3);
    expect(document.activeElement).toBe(rows()[1]);
    expect(keptIn(data)).toHaveLength(4);
  });

  it("Forget all asks first; Cancel keeps everything, and the confirm forgets this workspace only", async () => {
    const { c, data } = await setup({ labsStain: true }, LIST);
    await show(c, true);
    await press(named("Forget all")[0]);
    expect(root.querySelector("[data-stain-written-confirm]")?.textContent).toContain("Forget all 3 values? A later chat that reads them back won't mark them.");
    expect(document.activeElement?.textContent?.trim()).toBe("Cancel");
    await press(named("Cancel")[0]);
    expect(root.querySelector("[data-stain-written-confirm]")).toBeNull();
    expect(document.activeElement?.textContent?.trim()).toBe("Forget all");
    expect(keptIn(data)).toHaveLength(4);

    await press(named("Forget all")[0]);
    const confirm = root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0];
    expect(confirm?.className).toContain("danger");
    await press(confirm);
    expect(keptIn(data).map((e) => e.workspace)).toEqual(["other"]);
    expect(rows()).toHaveLength(0);
    expect(status()).toBe("Forgot every value here. None is kept now.");
    // Round two hundred: nothing is left, so the keyboard goes to the Undo Forget all offers.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Undo: keep all 3 values again");
  });

  // Round one hundred and one: a Forget that took something tells Mini's window, which carries nothing, so the Notes and
  // Editor relays ask again and the value's marks leave the notes and files already open (ui/shell/src/frame/stainNotes.ts).
  it("a Forget and Forget all tell Mini's window, with no value or site; a failed forget tells nothing", async () => {
    const { c, s } = await setup({ labsStain: true }, LIST);
    const told: unknown[] = [];
    c.stainShellPost = (m) => { told.push(m); };
    await show(c, true);
    await press(rows()[0]);
    expect(told).toEqual([{ type: STAIN_FORGOT }]);

    const cap = vi.spyOn(s, "cap").mockRejectedValue(new Error("busy"));
    const set = vi.spyOn(s.kv, "set").mockRejectedValue(new Error("busy"));
    await press(rows()[0]);
    expect(status()).toBe(WRITTEN_FAILED);
    expect(told).toHaveLength(1);
    cap.mockRestore();
    set.mockRestore();

    await press(named("Forget all")[0]);
    await press(root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
    expect(told).toEqual([{ type: STAIN_FORGOT }, { type: STAIN_FORGOT }]);
  });

  it("tells nothing when nothing went, or with the lab off", async () => {
    const { c } = await setup({ labsStain: true }, LIST);
    const post = vi.fn();
    c.stainShellPost = post;
    expect(await c.forgetStainWritten({ value: "nobody@elsewhere.example", origin: SITE })).toBe(0);
    expect(await c.forgetStainWritten({ value: "other@elsewhere.example", origin: "elsewhere.example" })).toBe(0); // another workspace's
    expect(post).not.toHaveBeenCalled();
    const off = await setup({}, LIST);
    off.c.stainShellPost = post;
    expect(await off.c.forgetStainWritten({ value: ADDR, origin: SITE })).toBeGreaterThan(0);
    expect(post).not.toHaveBeenCalled();
  });

  it("posts to Mini's window above the view, never to the view itself", () => {
    const parent = { postMessage: vi.fn() };
    const spy = vi.spyOn(window, "parent", "get").mockReturnValue(parent as unknown as Window);
    tellStainForgot();
    expect(parent.postMessage).toHaveBeenCalledWith({ mini: 1, type: "stain.forgot" }, "*");
    spy.mockReturnValue(window);
    const self = vi.spyOn(window, "postMessage");
    postToShell({ type: STAIN_FORGOT });
    expect(self).not.toHaveBeenCalled();
  });

  it("lists eight and counts the rest", async () => {
    const many = Array.from({ length: 11 }, (_, i) => entry(`person${i}@harbourferries.example`, "Notes", (i + 1) * 60_000));
    const { c } = await setup({ labsStain: true }, many);
    await show(c);
    expect(rows()).toHaveLength(8);
    expect(root.textContent).toContain("And 3 more.");
  });
});
