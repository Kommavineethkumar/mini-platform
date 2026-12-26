// @vitest-environment happy-dom
// Consolidated Agent Stain UI suite (written, find, more, undo, undo focus, open) using stainCardHarness.
import { runTurn } from "../src/core/loop";
import { StainTable } from "../src/core/stain";
import { CLIPBOARD_VIA, CarryBook, MAX_SPOTS, MEMORY_VIA, STAIN_CARRY_KEY, cleanCarried, rememberCarried, spotTitle, spotsOf, workspacePath, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { writtenSpotOf } from "../src/core/stain-copies";
import { STAIN_UNDO_KEY, carriedInto, forgetCarriedIn, restoreCarriedIn, writtenRows } from "../src/core/stain-notes";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo } from "../src/core/types";
import { SHOWN, StainWritten, WRITTEN_FAILED, WRITTEN_FEWER_LABEL, WRITTEN_FIND_LABEL, WRITTEN_UNDO_ALL_FAILED, WRITTEN_UNDO_ALL_LATE, WRITTEN_UNDO_FAILED, WRITTEN_UNDO_LATE, WRITTEN_UNDO_MS, writtenBackAllSaid, writtenBackSaid, writtenForgetAllAsk, writtenForgotSaid, writtenFoundSaid, writtenLine, writtenMatches, writtenMoreLabel, writtenMoreLine, writtenShown, writtenUndoAllLabel, writtenUndoLabel } from "../src/ui/StainWritten";
import { Controller } from "../src/ui/controller";
import { STAIN_FORGOT, postToShell, tellStainForgot } from "../src/ui/stainForgotTell";
import { FILES_APP_ID, spotButton, spotFailedSaid, spotLabel, spotOpenedSaid, spotView } from "../src/ui/stainSpot";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { Sheet } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { useStainCardEnv, makeStainStub } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Stain · written", () => {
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

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
    const s = makeStainStub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    return { c, s, data: s.data };
  }
  const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const show = async (c: Controller, inSheet = false) => {
    await act(() => render(inSheet ? <Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet> : <StainWritten c={c} />, env.root));
    await settle();
  };
  const rows = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li button")];
  const named = (label: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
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
      expect(env.root.textContent).toBe("");
      expect(get.mock.calls.some(([k]) => k === STAIN_CARRY_KEY)).toBe(false);
      expect(await c.stainWrittenList()).toEqual([]);
    });

    it("shows nothing when nothing is kept", async () => {
      const { c } = await setup({ labsStain: true }, []);
      await show(c);
      expect(env.root.textContent).toBe("");
    });

    it("lists this workspace's values, newest first, with where each went and when, and never another workspace's", async () => {
      const { c } = await setup({ labsStain: true }, LIST);
      await show(c);
      const section = env.root.querySelector("section");
      expect(section?.getAttribute("aria-label")).toBe("Values from web pages the agent put into Mini");
      const items = [...env.root.querySelectorAll("ul.mem-list > li .mem-text")].map((el) => el.textContent);
      expect(items).toEqual([
        `${ADDR}From ${SITE}. In Editor and Notes, 1 h ago.`,
        `ops@harbourferries.exampleFrom ${SITE}. In memory, 2 h ago.`,
        `desk@harbourferries.exampleFrom ${SITE}. In Notes, 3 h ago.`,
      ]);
      expect(env.root.textContent).not.toContain("elsewhere.example");
      expect(env.root.textContent).toContain("Kept on this device for 7 days for “Warn before web text is sent” (Labs).");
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
      expect(env.root.textContent).toContain("Card number ending 4242");
      expect(env.root.textContent).not.toContain("4242 4242");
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
        await press(env.root.querySelector("[data-stain-written-confirm] button") as HTMLButtonElement);
      }
      expect(status()).not.toContain("None is kept now.");
      expect(env.root.textContent).toContain("Mini could not read which values are still kept.");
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
      expect(env.root.textContent).toContain("other@elsewhere.example");
      expect(env.root.textContent).not.toContain(ADDR);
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
      expect(env.root.querySelector(".menu-head")?.textContent).toBe("Values from web pages the agent put into Mini");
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
      expect(env.root.querySelector("[data-stain-written-confirm]")?.textContent).toContain("Forget all 3 values? A later chat that reads them back won't mark them.");
      expect(document.activeElement?.textContent?.trim()).toBe("Cancel");
      await press(named("Cancel")[0]);
      expect(env.root.querySelector("[data-stain-written-confirm]")).toBeNull();
      expect(document.activeElement?.textContent?.trim()).toBe("Forget all");
      expect(keptIn(data)).toHaveLength(4);

      await press(named("Forget all")[0]);
      const confirm = env.root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0];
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
      await press(env.root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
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
      expect(env.root.textContent).toContain("And 3 more.");
    });
  });
});

describe("Stain · find", () => {
  const SITE = "harbourferries.example";
  const NOW = Date.now();
  const MIN = 60_000;
  const entry = (value: string, ago: number, spots?: CarriedSpot[], origin = SITE): CarriedStain =>
    spots ? { value, origin, via: "Notes", workspace: "test", at: NOW - ago, spots } : { value, origin, via: "Notes", workspace: "test", at: NOW - ago };
  /** `n` values, newest first: person0@… is the newest. */
  const many = (n: number) => Array.from({ length: n }, (_, i) => entry(`person${i}@harbourferries.example`, (i + 1) * MIN));

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
    const s = makeStainStub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    return { c, s, data: s.data };
  }
  const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  /** Each listed row's own Forget. */
  const forgets = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
  const box = () => env.root.querySelector<HTMLInputElement>("[data-stain-written-find] input") ?? undefined;
  const found = () => env.root.querySelector("[data-stain-written-found]")?.textContent?.trim() ?? "";
  const named = (label: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
  const labelled = (label: string) => env.root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? undefined;
  const undoBtn = () => env.root.querySelector<HTMLButtonElement>("[data-stain-written-undo]") ?? undefined;
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const press = async (b: HTMLButtonElement | undefined) => {
    if (!b) throw new Error("no button");
    b.focus();
    await act(() => b.click());
    await settle();
  };
  const type = async (words: string) => {
    const input = box();
    if (!input) throw new Error("no find box");
    input.focus();
    input.value = words;
    await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
  };
  const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());
  const listedValues = () => forgets().map((b) => b.getAttribute("aria-label") ?? "");

  describe("find a value in the Agent's memory sheet (Labs: Stain)", () => {
    it("matches by value, site, kind and amount, case-blind, and a card or routing number never by a digit or its mask", () => {
      const addr = { value: "Refunds@HarbourFerries.example", origin: SITE };
      expect(writtenMatches(addr, "")).toBe(true);
      expect(writtenMatches(addr, "  refunds@  ")).toBe(true);
      expect(writtenMatches(addr, "HARBOUR")).toBe(true);
      expect(writtenMatches(addr, "email address")).toBe(true);
      expect(writtenMatches(addr, "card number")).toBe(false);
      expect(writtenMatches({ value: "https://pay.example/x", origin: SITE }, "links")).toBe(true);
      const amount = { value: "EUR 22.00", origin: "shop.example" };
      expect(writtenMatches(amount, "€22")).toBe(true);
      expect(writtenMatches(amount, "22 euros")).toBe(true);
      expect(writtenMatches(amount, "amount")).toBe(true);
      expect(writtenMatches(amount, "$22")).toBe(false);
      const card = { value: "4242 4242 4242 4242", origin: "cards.example" };
      expect(writtenMatches(card, "card number")).toBe(true);
      expect(writtenMatches(card, "cards.example")).toBe(true);
      for (const digits of ["4242", "4242 4242", "4242424242424242", "ending 4242", "Card number ending 4242", "42"]) expect(writtenMatches(card, digits)).toBe(false);
      const masked = { value: "••••4242", origin: "cards.example" };
      expect(writtenMatches(masked, "card numbers")).toBe(true);
      for (const w of ["4242", "••", "•"]) expect(writtenMatches(masked, w)).toBe(false);
      const routing = { value: "021000021", origin: "bank.example" };
      expect(writtenMatches(routing, "routing")).toBe(true);
      for (const w of ["021", "000021", "021000021"]) expect(writtenMatches(routing, w)).toBe(false);
    });

    it("says the count and Forget all's question in words", () => {
      expect(WRITTEN_FIND_LABEL).toBe("Find a value or site");
      expect(writtenFoundSaid(3, 12, "harbour")).toBe("3 of 12 match.");
      expect(writtenFoundSaid(12, 12, "harbour")).toBe("All 12 match.");
      expect(writtenFoundSaid(0, 12, " 4242 ")).toBe("No value here matches “4242”. Clear the search to see all 12.");
      expect(writtenForgetAllAsk(3)).toBe("Forget all 3 values? A later chat that reads them back won't mark them.");
      expect(writtenForgetAllAsk(1)).toBe("Forget all 1 value? A later chat that reads them back won't mark them.");
      expect(writtenForgetAllAsk(12, 3)).toBe("Forget all 12 values, not only the 3 that match the search? A later chat that reads them back won't mark them.");
      expect(writtenForgetAllAsk(12, 12)).toBe("Forget all 12 values? A later chat that reads them back won't mark them.");
    });

    it("has no find box with eight or fewer values kept", async () => {
      const { c } = await setup({ labsStain: true }, many(SHOWN));
      await show(c);
      expect(forgets()).toHaveLength(8);
      expect(box()).toBeUndefined();
    });

    it("narrows a long list with its count, sets the fold aside, finds a card by its kind only, and Clear brings every row back", async () => {
      const { c, data } = await setup({ labsStain: true }, [...many(11), entry("4242 4242 4242 4242", 60 * MIN, undefined, "cards.example")]);
      await show(c);
      const before = JSON.stringify(data.get(STAIN_CARRY_KEY));
      expect(box()?.getAttribute("aria-label")).toBe("Find a value or site");
      expect(box()?.type).toBe("search");
      await type("person1");
      // person1@ and person10@, the second past the newest eight: every match is listed, and the fold's button waits.
      expect(listedValues()).toEqual([`Forget person1@harbourferries.example from ${SITE}`, `Forget person10@harbourferries.example from ${SITE}`]);
      expect(found()).toBe("2 of 12 match.");
      expect(env.root.querySelector("button.stain-written-more")).toBeNull();
      // The card's digits find nothing, and the rows never show them.
      await type("4242");
      expect(forgets()).toHaveLength(0);
      expect(found()).toBe("No value here matches “4242”. Clear the search to see all 12.");
      await type("card number");
      expect(listedValues()).toEqual(["Forget a card number from cards.example"]);
      expect(env.root.textContent).toContain("Card number ending 4242");
      expect(env.root.textContent).not.toContain("4242 4242");
      expect(found()).toBe("1 of 12 match.");
      await press(labelled("Clear the search"));
      expect(box()?.value).toBe("");
      expect(document.activeElement).toBe(box());
      expect(found()).toBe("");
      expect(forgets()).toHaveLength(8);
      expect(env.root.querySelector("button.stain-written-more")).not.toBeNull();
      // Finding only lists: nothing was said, forgotten or stored.
      expect(status()).toBe("");
      expect(JSON.stringify(data.get(STAIN_CARRY_KEY))).toBe(before);
    });

    it("a Forget among the rows listed moves to the next one listed, then to Undo once none listed is left", async () => {
      const { c, data } = await setup({ labsStain: true }, many(12));
      await show(c);
      await type("person1");
      // person1@, person10@ and person11@.
      expect(forgets()).toHaveLength(3);
      await press(forgets()[0]);
      expect(keptIn(data).map((e) => e.value)).not.toContain("person1@harbourferries.example");
      expect(listedValues()).toEqual([`Forget person10@harbourferries.example from ${SITE}`, `Forget person11@harbourferries.example from ${SITE}`]);
      expect(document.activeElement).toBe(forgets()[0]);
      expect(found()).toBe("2 of 11 match.");
      await press(forgets()[1]);
      expect(document.activeElement).toBe(forgets()[0]);
      await press(forgets()[0]);
      expect(forgets()).toHaveLength(0);
      expect(keptIn(data)).toHaveLength(9);
      expect(document.activeElement).toBe(undoBtn());
      expect(status()).toBe(`Forgot person10@harbourferries.example from ${SITE}. It is no longer marked when read back. 9 are still kept.`);
      // The box stays while words are typed, so the person can clear them.
      expect(box()?.value).toBe("person1");
    });

    it("with no Undo offered, the last row listed goes to the find box", async () => {
      const { c } = await setup({ labsStain: true }, many(10));
      const real = c.forgetStainWritten.bind(c);
      vi.spyOn(c, "forgetStainWritten").mockImplementation((row) => real(row));
      await show(c);
      await type("person9");
      expect(forgets()).toHaveLength(1);
      await press(forgets()[0]);
      expect(undoBtn()).toBeUndefined();
      expect(document.activeElement).toBe(box());
    });

    it("an Undo of a row the words no longer ask for clears them, with the keyboard on its Forget", async () => {
      const { c, data } = await setup({ labsStain: true }, many(10));
      await show(c);
      await type("person2");
      await press(forgets()[0]);
      expect(keptIn(data).map((e) => e.value)).not.toContain("person2@harbourferries.example");
      await type("person3");
      await press(undoBtn());
      expect(keptIn(data).map((e) => e.value)).toContain("person2@harbourferries.example");
      expect(box()?.value).toBe("");
      expect(forgets()).toHaveLength(8);
      expect(document.activeElement).toBe(forgets()[2]);
      expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget person2@harbourferries.example from ${SITE}`);
    });

    it("an Undo of a row the words still ask for keeps them", async () => {
      const { c } = await setup({ labsStain: true }, many(12));
      await show(c);
      await type("person1");
      await press(forgets()[1]);
      await press(undoBtn());
      expect(box()?.value).toBe("person1");
      expect(listedValues()).toHaveLength(3);
      expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget person10@harbourferries.example from ${SITE}`);
    });

    it("Forget all says it forgets all while the box hides rows, clears the words, and its Undo brings every row back", async () => {
      const { c, data } = await setup({ labsStain: true }, many(11));
      await show(c);
      await type("person1");
      await press(named("Forget all"));
      expect(env.root.querySelector("[data-stain-written-confirm]")?.textContent).toContain(
        "Forget all 11 values, not only the 2 that match the search? A later chat that reads them back won't mark them.",
      );
      // The bar's Forget all is gone while the question shows, so this is the confirm's.
      await press(named("Forget all"));
      expect(keptIn(data)).toHaveLength(0);
      expect(document.activeElement).toBe(undoBtn());
      await press(undoBtn());
      expect(keptIn(data)).toHaveLength(11);
      expect(box()?.value).toBe("");
      expect(found()).toBe("");
      expect(forgets()).toHaveLength(8);
      expect(document.activeElement).toBe(forgets()[0]);
    });

    it("Forget all's question is as before while every row shows", async () => {
      const { c } = await setup({ labsStain: true }, many(11));
      await show(c);
      await type("harbourferries");
      expect(found()).toBe("All 11 match.");
      await press(named("Forget all"));
      expect(env.root.querySelector("[data-stain-written-confirm]")?.textContent).toContain("Forget all 11 values? A later chat");
    });

    it("asks Notes' Trash once as a search starts when rows past the eighth name a note, and not as the words go on", async () => {
      const note: CarriedSpot = { app: "notes", note: "n_late9", title: "Old refund" };
      const { c } = await setup({ labsStain: true }, [...many(8), entry("late@harbourferries.example", 60 * MIN, [note])]);
      const trash = vi.spyOn(c, "stainNotesInTrash").mockImplementation(async () => new Set(["n_late9"]));
      await show(c);
      expect(trash).not.toHaveBeenCalled();
      await type("l");
      expect(trash).toHaveBeenCalledTimes(1);
      expect(trash.mock.calls[0]?.[0]).toEqual(["n_late9"]);
      await type("late");
      expect(trash).toHaveBeenCalledTimes(1);
      expect(named("Note “Old refund” is in Trash")).toBeDefined();
    });

    it("shows nothing with the lab off", async () => {
      const { c } = await setup({}, many(11));
      await show(c);
      expect(box()).toBeUndefined();
      expect(env.root.textContent).not.toContain("Values from web pages");
    });
  });
});

describe("Stain · more", () => {
  const SITE = "harbourferries.example";
  const NOW = Date.now();
  const MIN = 60_000;
  const entry = (value: string, ago: number, spots?: CarriedSpot[], origin = SITE): CarriedStain =>
    spots ? { value, origin, via: "Notes", workspace: "test", at: NOW - ago, spots } : { value, origin, via: "Notes", workspace: "test", at: NOW - ago };
  /** `n` values, newest first: person0@… is the newest. */
  const many = (n: number) => Array.from({ length: n }, (_, i) => entry(`person${i}@harbourferries.example`, (i + 1) * MIN));

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
    const s = makeStainStub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    return { c, s, data: s.data };
  }
  const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  /** Each listed row's own Forget. */
  const forgets = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
  const toggle = () => env.root.querySelector<HTMLButtonElement>("button.stain-written-more") ?? undefined;
  const named = (label: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const press = async (b: HTMLButtonElement | undefined) => {
    if (!b) throw new Error("no button");
    b.focus();
    await act(() => b.click());
    await settle();
  };
  const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());

  describe("the values past the first eight (Labs: Stain)", () => {
    it("says the button's name and the line in words", () => {
      expect(SHOWN).toBe(8);
      expect(writtenMoreLabel(3)).toBe("Show 3 more values");
      expect(writtenMoreLabel(1)).toBe("Show 1 more value");
      expect(WRITTEN_FEWER_LABEL).toBe("Show only the newest 8 values");
      expect(writtenMoreLine(11, false)).toBe("And 3 more.");
      expect(writtenMoreLine(11, true)).toBe("All 11 shown.");
    });

    it("Show them lists every value and Show fewer the newest eight again, on the same button with the keyboard on it", async () => {
      const { c } = await setup({ labsStain: true }, many(11));
      await show(c);
      expect(forgets()).toHaveLength(8);
      expect(env.root.textContent).toContain("And 3 more.");
      const b = toggle();
      expect(b?.textContent?.trim()).toBe("Show them");
      expect(b?.getAttribute("aria-label")).toBe("Show 3 more values");
      expect(b?.getAttribute("aria-expanded")).toBe("false");
      await press(b);
      expect(forgets()).toHaveLength(11);
      expect(forgets()[10]?.getAttribute("aria-label")).toBe(`Forget person10@harbourferries.example from ${SITE}`);
      expect(env.root.textContent).toContain("All 11 shown.");
      expect(toggle()).toBe(b);
      expect(document.activeElement).toBe(b);
      expect(b?.textContent?.trim()).toBe("Show fewer");
      expect(b?.getAttribute("aria-label")).toBe("Show only the newest 8 values");
      expect(b?.getAttribute("aria-expanded")).toBe("true");
      await press(b);
      expect(forgets()).toHaveLength(8);
      expect(env.root.textContent).toContain("And 3 more.");
      expect(document.activeElement).toBe(b);
      expect(b?.getAttribute("aria-expanded")).toBe("false");
      // Showing and folding only lists: nothing is said, forgotten or stored.
      expect(status()).toBe("");
    });

    it("has no button with eight or fewer kept", async () => {
      const { c } = await setup({ labsStain: true }, many(8));
      await show(c);
      expect(forgets()).toHaveLength(8);
      expect(toggle()).toBeUndefined();
      expect(env.root.textContent).not.toContain("more.");
    });

    it("a value past the eighth can be forgotten on its own, and the keyboard goes to the next row's Forget", async () => {
      const { c, data } = await setup({ labsStain: true }, many(11));
      await show(c);
      await press(toggle());
      await press(forgets()[9]);
      const left = keptIn(data).map((e) => e.value);
      expect(left).toHaveLength(10);
      expect(left).not.toContain("person9@harbourferries.example");
      expect(forgets()).toHaveLength(10);
      expect(document.activeElement).toBe(forgets()[9]);
      expect(document.activeElement?.getAttribute("aria-label")).toContain("person10@");
      expect(status()).toBe(`Forgot person9@harbourferries.example from ${SITE}. It is no longer marked when read back. 10 are still kept.`);
      // The last row's Forget goes to the row before it, still past the eighth.
      await press(forgets()[9]);
      expect(forgets()).toHaveLength(9);
      expect(document.activeElement).toBe(forgets()[8]);
    });

    it("a card number past the eighth is listed by its kind and last four digits only", async () => {
      const { c } = await setup({ labsStain: true }, [...many(8), entry("4242 4242 4242 4242", 60 * MIN, undefined, "cards.example")]);
      await show(c);
      expect(env.root.textContent).not.toContain("Card number ending 4242");
      await press(toggle());
      expect(env.root.textContent).toContain("Card number ending 4242");
      expect(env.root.textContent).not.toContain("4242 4242");
      expect(env.root.textContent).not.toContain("4242424242424242");
      expect(forgets()[8]?.getAttribute("aria-label")).toBe("Forget a card number from cards.example");
    });

    it("asks Notes' Trash once for the notes of the rows Show them lists, and their Opens say what it answered", async () => {
      const note: CarriedSpot = { app: "notes", note: "n_late9", title: "Old refund" };
      const { c } = await setup({ labsStain: true }, [...many(8), entry("late@harbourferries.example", 60 * MIN, [note])]);
      const trash = vi.spyOn(c, "stainNotesInTrash").mockImplementation(async () => new Set(["n_late9"]));
      await show(c);
      // The first eight name no note, so nothing was asked as the sheet opened.
      expect(trash).not.toHaveBeenCalled();
      await press(toggle());
      expect(trash).toHaveBeenCalledTimes(1);
      expect(trash.mock.calls[0]?.[0]).toEqual(["n_late9"]);
      expect(named("Note “Old refund” is in Trash")).toBeDefined();
      // Folding and showing again asks once more, and no more than that.
      await press(toggle());
      expect(named("Note “Old refund” is in Trash")).toBeUndefined();
      await press(toggle());
      expect(trash).toHaveBeenCalledTimes(2);
    });

    it("asks nothing on Show them when the rows it lists name no note", async () => {
      const note: CarriedSpot = { app: "notes", note: "n_first", title: "Ferry refund" };
      const { c } = await setup({ labsStain: true }, [entry("first@harbourferries.example", 30_000, [note]), ...many(9)]);
      const trash = vi.spyOn(c, "stainNotesInTrash").mockImplementation(async () => new Set<string>());
      await show(c);
      expect(trash).toHaveBeenCalledTimes(1);
      await press(toggle());
      expect(trash).toHaveBeenCalledTimes(1);
    });

    it("when values forgotten elsewhere leave eight or fewer, the button goes and the keyboard on it moves to Forget all", async () => {
      const { c, data } = await setup({ labsStain: true }, many(10));
      await show(c);
      const b = toggle();
      await press(b);
      b?.focus();
      expect(document.activeElement).toBe(b);
      // Two values are forgotten elsewhere (What Stain kept, another view); the view comes back past its 5 seconds.
      data.set(STAIN_CARRY_KEY, many(8));
      const real = Date.now.bind(Date);
      vi.spyOn(Date, "now").mockImplementation(() => real() + 6_000);
      await act(() => { window.dispatchEvent(new Event("focus")); });
      await settle();
      expect(forgets()).toHaveLength(8);
      expect(toggle()).toBeUndefined();
      expect(document.activeElement).toBe(named("Forget all"));
      expect(status()).toBe("No longer kept: 2 values. 8 are still kept.");
    });

    it("shows nothing and reads nothing with the lab off", async () => {
      const { c } = await setup({}, many(11));
      const list = vi.spyOn(c, "stainWrittenList");
      await show(c);
      expect(list).not.toHaveBeenCalled();
      expect(toggle()).toBeUndefined();
      expect(forgets()).toHaveLength(0);
    });
  });
});

describe("Stain · undo", () => {
  const SITE = "harbourferries.example";
  const ADDR = "refunds@harbourferries-claims.example";
  const NOW = Date.now();
  const H = 60 * 60 * 1000;
  const entry = (value: string, via: string, ago: number, workspace = "test", origin = SITE): CarriedStain =>
    ({ value, origin, via, workspace, at: NOW - ago });

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
    const s = makeStainStub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    const told: unknown[] = [];
    c.stainShellPost = (m) => { told.push(m); };
    return { c, s, data: s.data, told };
  }
  const tick = () => (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise<void>((r) => setTimeout(r, 0)));
  const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await tick(); }); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const rows = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
  const undoBtn = () => env.root.querySelector<HTMLButtonElement>("[data-stain-written-undo]");
  const named = (label: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const press = async (b: HTMLButtonElement | null | undefined) => {
    if (!b) throw new Error("no button");
    b.focus();
    await act(() => b.click());
    await settle();
  };
  const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());

  const LIST = [
    entry("desk@harbourferries.example", "Notes", 3 * H),
    entry("ops@harbourferries.example", MEMORY_VIA, 2 * H),
    entry(ADDR, "Notes", 90 * 60_000),
    entry(ADDR, "Editor", 1 * H),
    entry("other@elsewhere.example", "Notes", 1 * H, "other", "elsewhere.example"),
  ];

  describe("Undo for a row's Forget (Labs: Stain)", () => {
    it("names what it brings back, a card or routing number by its kind", () => {
      expect(writtenUndoLabel({ value: ADDR, origin: SITE })).toBe(`Undo: keep ${ADDR} from ${SITE} again`);
      expect(writtenUndoLabel({ value: "4242 4242 4242 4242", origin: "cards.example" })).toBe("Undo: keep a card number from cards.example again");
      expect(writtenBackSaid({ value: ADDR, origin: SITE }, 3)).toBe(`Kept ${ADDR} from ${SITE} again. It is marked when read back. 3 are still kept.`);
      expect(writtenBackSaid({ value: "021000021", origin: "bank.example" }, 1)).toBe("Kept a routing number from bank.example again. It is marked when read back. 1 is still kept.");
    });

    it("a Forget offers Undo, the keyboard still goes to the next row, and Undo puts the value back once with the keyboard on its row", async () => {
      const { c, data, told } = await setup({ labsStain: true }, LIST);
      const heard = vi.fn();
      c.onStainKept(heard);
      await show(c);
      expect(undoBtn()).toBeNull();
      await press(rows()[0]);
      expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
      expect(document.activeElement?.getAttribute("aria-label")).toContain("ops@harbourferries.example");
      const undo = undoBtn();
      expect(undo?.textContent?.trim()).toBe("Undo");
      expect(undo?.getAttribute("aria-label")).toBe(`Undo: keep ${ADDR} from ${SITE} again`);
      expect(undo?.className).toBe("btn ghost sm");
      expect(undo?.closest("li")).toBeNull();
      expect(told).toEqual([{ type: STAIN_FORGOT }]);

      await press(undoBtn());
      // Every app it went into, as it was kept.
      const back = writtenRows(keptIn(data), "test").find((r) => r.value === ADDR);
      expect(back?.origin).toBe(SITE);
      expect(back?.places).toEqual(["Editor", "Notes"]);
      expect(rows()).toHaveLength(3);
      expect(document.activeElement).toBe(rows()[0]);
      expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget ${ADDR} from ${SITE}`);
      expect(status()).toBe(`Kept ${ADDR} from ${SITE} again. It is marked when read back. 3 are still kept.`);
      expect(undoBtn()).toBeNull();
      // The window's relays and the Agent's other views read again, so the marks come back.
      expect(told).toEqual([{ type: STAIN_FORGOT }, { type: STAIN_FORGOT }]);
      expect(heard).toHaveBeenCalled();
      // Once only: the record is gone.
      expect(data.get(STAIN_UNDO_KEY) ?? []).toEqual([]);
    });

    it("goes after 10 seconds when it does not have the keyboard", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { c } = await setup({ labsStain: true }, LIST);
      await show(c);
      await press(rows()[0]);
      expect(undoBtn()).not.toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS - 100); });
      expect(undoBtn()).not.toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(undoBtn()).toBeNull();
      expect(document.activeElement).toBe(rows()[0]);
    });

    it("stays past its 10 seconds while it has the keyboard, and goes once the keyboard leaves it", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { c } = await setup({ labsStain: true }, LIST);
      await show(c);
      await press(rows()[0]);
      act(() => undoBtn()?.focus());
      await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS + 5_000); });
      expect(undoBtn()).not.toBeNull();
      expect(document.activeElement).toBe(undoBtn());
      await act(() => rows()[0]?.focus());
      await settle();
      expect(undoBtn()).toBeNull();
    });

    it("says so when it can no longer be undone, and moves the keyboard to the first row", async () => {
      const { c, data, told } = await setup({ labsStain: true }, LIST);
      await show(c);
      await press(rows()[0]);
      data.delete(STAIN_UNDO_KEY); // past the Agent's two minutes, or forgotten again elsewhere
      const before = structuredClone(data.get(STAIN_CARRY_KEY));
      await press(undoBtn());
      expect(status()).toBe(WRITTEN_UNDO_LATE);
      expect(undoBtn()).toBeNull();
      expect(document.activeElement).toBe(rows()[0]);
      expect(data.get(STAIN_CARRY_KEY)).toEqual(before);
      expect(told).toHaveLength(1);
    });

    it("a failure keeps Undo with the keyboard on it", async () => {
      const { c, data, told } = await setup({ labsStain: true }, LIST);
      await show(c);
      await press(rows()[0]);
      const restore = vi.spyOn(c, "restoreStainWritten").mockRejectedValueOnce(new Error("busy"));
      await press(undoBtn());
      expect(restore).toHaveBeenCalledTimes(1);
      expect(status()).toBe(WRITTEN_UNDO_FAILED);
      expect(undoBtn()).not.toBeNull();
      expect(document.activeElement).toBe(undoBtn());
      expect(told).toHaveLength(1);
      restore.mockRestore();
      await press(undoBtn());
      expect(keptIn(data).some((e) => e.value === ADDR)).toBe(true);
    });

    it("the last row's Forget offers Undo too, and it brings the row back", async () => {
      const { c, data } = await setup({ labsStain: true }, [entry(ADDR, "Notes", H)]);
      await show(c);
      await press(rows()[0]);
      expect(rows()).toHaveLength(0);
      expect(undoBtn()).not.toBeNull();
      await press(undoBtn());
      expect(rows()).toHaveLength(1);
      expect(document.activeElement).toBe(rows()[0]);
      expect(keptIn(data)).toHaveLength(1);
    });

    it("Forget all replaces a row's Undo with its own (round one hundred and eighty-eight)", async () => {
      const { c, data } = await setup({ labsStain: true }, LIST);
      await show(c);
      await press(rows()[0]);
      expect(undoBtn()).not.toBeNull();
      await press(named("Forget all")[0]);
      await press(env.root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
      // One record, for Forget all: the row's own is gone, so its value stays forgotten.
      expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep all 2 values again");
      expect(data.get(STAIN_UNDO_KEY)).toHaveLength(1);
      await press(undoBtn());
      expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
      expect(rows()).toHaveLength(2);
    });

    it("a card number's Undo is named by its kind, never its digits", async () => {
      const { c } = await setup({ labsStain: true }, [entry("4242 4242 4242 4242", "Notes", H, "test", "cards.example"), entry(ADDR, "Notes", 2 * H)]);
      await show(c);
      await press(rows()[0]);
      expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep a card number from cards.example again");
      await press(undoBtn());
      expect(status()).toBe("Kept a card number from cards.example again. It is marked when read back. 2 are still kept.");
      expect(env.root.textContent).not.toContain("4242 4242");
    });

    it("restores nothing with the lab off, or in another workspace", async () => {
      const { c, s, data, told } = await setup({ labsStain: true }, LIST);
      let id: string | undefined;
      expect(await c.forgetStainWritten({ value: ADDR, origin: SITE }, (u) => { id = u; })).toBe(1);
      expect(id).toMatch(/^stu_/);
      const undo = id ?? "";
      s.settings.labsStain = false;
      expect(await c.restoreStainWritten(undo)).toBe(0);
      s.settings.labsStain = true;
      s.context.workspace = "other";
      expect(await c.restoreStainWritten(undo)).toBe(0);
      expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
      s.context.workspace = "test";
      expect(await c.restoreStainWritten(undo)).toBe(1);
      expect(writtenRows(keptIn(data), "test").find((r) => r.value === ADDR)?.places).toEqual(["Editor", "Notes"]);
      expect(await c.restoreStainWritten(undo)).toBe(0);
      expect(told).toEqual([{ type: STAIN_FORGOT }, { type: STAIN_FORGOT }]);
    });

    it("a forget that took nothing gives no id", async () => {
      const { c } = await setup({ labsStain: true }, LIST);
      const kept = vi.fn();
      expect(await c.forgetStainWritten({ value: "nobody@elsewhere.example", origin: SITE }, kept)).toBe(0);
      expect(kept).not.toHaveBeenCalled();
    });
  });

  // Round one hundred and eighty-eight: Undo for Forget all, kept as one record of everything it took.
  describe("Undo for Forget all (Labs: Stain)", () => {
    const forgetAll = async () => {
      await press(named("Forget all")[0]);
      await press(env.root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
    };

    it("names how many values it brings back", () => {
      expect(writtenUndoAllLabel(3)).toBe("Undo: keep all 3 values again");
      expect(writtenUndoAllLabel(1)).toBe("Undo: keep 1 value again");
      expect(writtenBackAllSaid(3, 3)).toBe("Kept all 3 values again. They are marked when read back. 3 are still kept.");
      expect(writtenBackAllSaid(1, 1)).toBe("Kept 1 value again. It is marked when read back. 1 is still kept.");
    });

    it("offers Undo after Forget all, and its press puts every value back once with the keyboard on the first row", async () => {
      const { c, data, told } = await setup({ labsStain: true }, LIST);
      const heard = vi.fn();
      c.onStainKept(heard);
      await show(c);
      const before = writtenRows(keptIn(data), "test");
      await forgetAll();
      expect(rows()).toHaveLength(0);
      expect(keptIn(data).filter((e) => e.workspace === "test")).toEqual([]);
      expect(status()).toBe("Forgot every value here. None is kept now.");
      const undo = undoBtn();
      expect(undo?.textContent?.trim()).toBe("Undo");
      expect(undo?.getAttribute("aria-label")).toBe("Undo: keep all 3 values again");
      expect(told).toEqual([{ type: STAIN_FORGOT }]);

      await press(undoBtn());
      // Every value, every app it went into, as it was kept; another workspace's value untouched.
      expect(writtenRows(keptIn(data), "test")).toEqual(before);
      expect(keptIn(data).filter((e) => e.workspace === "other")).toHaveLength(1);
      expect(rows()).toHaveLength(3);
      expect(document.activeElement).toBe(rows()[0]);
      expect(status()).toBe("Kept all 3 values again. They are marked when read back. 3 are still kept.");
      expect(undoBtn()).toBeNull();
      expect(told).toEqual([{ type: STAIN_FORGOT }, { type: STAIN_FORGOT }]);
      expect(heard).toHaveBeenCalled();
      expect(data.get(STAIN_UNDO_KEY) ?? []).toEqual([]);
    });

    it("goes after 10 seconds when it does not have the keyboard", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { c } = await setup({ labsStain: true }, LIST);
      await show(c);
      await forgetAll();
      expect(undoBtn()).not.toBeNull();
      // Round two hundred: Forget all put the keyboard on Undo; the person moves it away.
      act(() => env.root.querySelector<HTMLElement>(".dh button[aria-label='Close']")?.focus());
      await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS + 100); });
      expect(undoBtn()).toBeNull();
    });

    it("says so when it can no longer be undone", async () => {
      const { c, data } = await setup({ labsStain: true }, LIST);
      await show(c);
      await forgetAll();
      data.delete(STAIN_UNDO_KEY);
      await press(undoBtn());
      expect(status()).toBe(WRITTEN_UNDO_ALL_LATE);
      expect(undoBtn()).toBeNull();
      expect(rows()).toHaveLength(0);
    });

    it("a failure keeps Undo with the keyboard on it", async () => {
      const { c, data } = await setup({ labsStain: true }, LIST);
      await show(c);
      await forgetAll();
      const restore = vi.spyOn(c, "restoreStainWritten").mockRejectedValueOnce(new Error("busy"));
      await press(undoBtn());
      expect(status()).toBe(WRITTEN_UNDO_ALL_FAILED);
      expect(document.activeElement).toBe(undoBtn());
      restore.mockRestore();
      await press(undoBtn());
      expect(keptIn(data).filter((e) => e.workspace === "test")).toHaveLength(3);
    });

    it("a value forgotten again since stays forgotten; the others come back", async () => {
      const { c, data } = await setup({ labsStain: true }, LIST);
      let id: string | undefined;
      expect(await c.forgetStainWritten(undefined, (u) => { id = u; })).toBe(3);
      // A run writes one value into Mini again, and the person forgets it once more.
      data.set(STAIN_CARRY_KEY, [...(data.get(STAIN_CARRY_KEY) as CarriedStain[]), { ...entry(ADDR, "Notes", 0) }]);
      expect(await c.forgetStainWritten({ value: ADDR, origin: SITE })).toBe(1);
      expect(await c.restoreStainWritten(id ?? "")).toBe(2);
      expect(writtenRows(keptIn(data), "test").map((r) => r.value).sort()).toEqual(["desk@harbourferries.example", "ops@harbourferries.example"]);
    });

    it("a card number is never shown, and a later row's Forget replaces it", async () => {
      const { c, data } = await setup({ labsStain: true }, [entry("4242 4242 4242 4242", "Notes", H, "test", "cards.example"), entry(ADDR, "Notes", 2 * H)]);
      await show(c);
      await forgetAll();
      expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep all 2 values again");
      await press(undoBtn());
      expect(env.root.textContent).not.toContain("4242 4242");
      expect(rows()).toHaveLength(2);
      await press(rows()[0]);
      expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep a card number from cards.example again");
      expect(data.get(STAIN_UNDO_KEY)).toHaveLength(1);
    });

    it("keeps nothing when nothing went, nor without a keeper, and restores nothing with the lab off or in another workspace", async () => {
      const { c, s, data } = await setup({ labsStain: true }, LIST);
      s.context.workspace = "empty";
      const kept = vi.fn();
      expect(await c.forgetStainWritten(undefined, kept)).toBe(0);
      expect(kept).not.toHaveBeenCalled();
      s.context.workspace = "other";
      expect(await c.forgetStainWritten()).toBe(1);
      expect(data.get(STAIN_UNDO_KEY) ?? []).toEqual([]);
      s.context.workspace = "test";
      let id = "";
      expect(await c.forgetStainWritten(undefined, (u) => { id = u; })).toBe(3);
      s.settings.labsStain = false;
      expect(await c.restoreStainWritten(id)).toBe(0);
      s.settings.labsStain = true;
      s.context.workspace = "other";
      expect(await c.restoreStainWritten(id)).toBe(0);
      s.context.workspace = "test";
      expect(await c.restoreStainWritten(id)).toBe(3);
      expect(await c.restoreStainWritten(id)).toBe(0);
    });
  });
});

describe("Stain · undo focus", () => {
  const SITE = "harbourferries.example";
  const ADDR = "refunds@harbourferries-claims.example";
  const NOW = Date.now();
  const H = 60 * 60 * 1000;
  const entry = (value: string, via: string, ago: number, workspace = "test", origin = SITE): CarriedStain =>
    ({ value, origin, via, workspace, at: NOW - ago });

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
    const s = makeStainStub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    const told: unknown[] = [];
    c.stainShellPost = (m) => { told.push(m); };
    return { c, s, data: s.data, told };
  }
  const tick = () => (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise<void>((r) => setTimeout(r, 0)));
  const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await tick(); }); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const rows = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
  const undoBtn = () => env.root.querySelector<HTMLButtonElement>("[data-stain-written-undo]");
  const named = (label: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const press = async (b: HTMLButtonElement | null | undefined) => {
    if (!b) throw new Error("no button");
    b.focus();
    await act(() => b.click());
    await settle();
  };
  const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());

  const closeBtn = () => env.root.querySelector<HTMLButtonElement>(".dh button[aria-label='Close']");

  describe("The keyboard goes to Undo once no row is left (Labs: Stain, round two hundred)", () => {
    it("a run of Forgets goes row to row, and the last row's Forget puts the keyboard on its Undo", async () => {
      const { c, data } = await setup({ labsStain: true }, [entry("desk@harbourferries.example", "Notes", 3 * H), entry(ADDR, "Notes", H)]);
      await show(c);
      expect(rows()).toHaveLength(2);
      await press(rows()[0]);
      expect(rows()).toHaveLength(1);
      expect(document.activeElement).toBe(rows()[0]);
      await press(rows()[0]);
      expect(rows()).toHaveLength(0);
      expect(status()).toContain("None is kept now.");
      // The newest row is listed first, so the last one left was the desk address.
      const desk = { value: "desk@harbourferries.example", origin: SITE };
      const undo = undoBtn();
      expect(document.activeElement).toBe(undo);
      expect(undo?.getAttribute("aria-label")).toBe(writtenUndoLabel(desk));

      await press(undoBtn());
      expect(keptIn(data).some((e) => e.value === desk.value)).toBe(true);
      expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
      expect(rows()).toHaveLength(1);
      expect(status()).toBe(writtenBackSaid(desk, 1));
      expect(document.activeElement).toBe(rows()[0]);
    });

    it("Forget all puts the keyboard on its Undo, which stays past 10 seconds while it has the keyboard and goes once it leaves", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { c } = await setup({ labsStain: true }, [entry("desk@harbourferries.example", "Notes", 3 * H), entry(ADDR, "Notes", H)]);
      await show(c);
      await press(named("Forget all")[0]);
      await press(env.root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
      expect(rows()).toHaveLength(0);
      expect(document.activeElement).toBe(undoBtn());
      expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep all 2 values again");
      await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS + 100); });
      expect(document.activeElement).toBe(undoBtn());
      await act(async () => { closeBtn()?.focus(); await tick(); });
      expect(undoBtn()).toBeNull();
    });

    it("a card number's Undo takes the keyboard named by its kind, never its digits", async () => {
      const { c } = await setup({ labsStain: true }, [entry("4242 4242 4242 4242", "Notes", H, "test", "cards.example")]);
      await show(c);
      await press(rows()[0]);
      expect(document.activeElement).toBe(undoBtn());
      expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep a card number from cards.example again");
      expect(env.root.textContent).not.toContain("4242");
    });

    it("with no Undo offered, the last row's Forget and Forget all move the keyboard to Close, as before", async () => {
      const { c } = await setup({ labsStain: true }, [entry(ADDR, "Notes", H)]);
      const forget = c.forgetStainWritten.bind(c);
      // A forget that kept nothing for an Undo (no id heard).
      vi.spyOn(c, "forgetStainWritten").mockImplementation((row) => forget(row));
      await show(c);
      await press(rows()[0]);
      expect(rows()).toHaveLength(0);
      expect(undoBtn()).toBeNull();
      expect(document.activeElement).toBe(closeBtn());

      await act(() => render(null, env.root));
      const two = await setup({ labsStain: true }, [entry("desk@harbourferries.example", "Notes", 3 * H), entry(ADDR, "Notes", H)]);
      const forgetTwo = two.c.forgetStainWritten.bind(two.c);
      vi.spyOn(two.c, "forgetStainWritten").mockImplementation((row) => forgetTwo(row));
      await show(two.c);
      await press(named("Forget all")[0]);
      await press(env.root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
      expect(rows()).toHaveLength(0);
      expect(undoBtn()).toBeNull();
      expect(document.activeElement).toBe(closeBtn());
    });
  });
});

describe("Stain · open", () => {
  const SITE = "harbourferries.example";
  const ADDR = "refunds@harbourferries-claims.example";
  const NOW = Date.now();
  const H = 60 * 60 * 1000;
  const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
  const NOTE_B: CarriedSpot = { app: "notes", note: "n_def2" };
  const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
  const FILE_F: CarriedSpot = { app: "files", path: "claims.txt" };
  const entry = (value: string, via: string, ago: number, spots?: CarriedSpot[], workspace = "test", origin = SITE): CarriedStain =>
    spots ? { value, origin, via, workspace, at: NOW - ago, spots } : { value, origin, via, workspace, at: NOW - ago };

  describe("the note or file a write went into (Labs: Stain)", () => {
    it("reads a note Notes made or changed, with its title, and a workspace file the Editor or Files wrote", () => {
      expect(writtenSpotOf("notes.create.v1", { text: "x" }, { id: "n_abc1", title: "Ferry refund" })).toEqual(NOTE_A);
      expect(writtenSpotOf("notes.create.v1", { text: "# Ferry refund\n\nWrite to someone." }, { note: { id: "n_abc1" } })).toEqual(NOTE_A);
      expect(writtenSpotOf("notes.create.v1", { text: "" }, { id: "n_abc1" })).toEqual({ app: "notes", note: "n_abc1" });
      expect(writtenSpotOf("notes.update.v1", { id: "n_def2", text: "\n\n  Ferry   refund  \nmore" }, { ok: true })).toEqual({ app: "notes", note: "n_def2", title: "Ferry refund" });
      expect(writtenSpotOf("editor.write.v1", { path: "docs/refund.md", text: "…" }, {})).toEqual(FILE_E);
      expect(writtenSpotOf("files.write.v1", { path: "claims.txt", content: "…" }, { revision: "0123456789abcdef" })).toEqual(FILE_F);
      expect(writtenSpotOf("files.create.v1", { path: "a\\b.txt" }, {})).toEqual({ app: "files", path: "a/b.txt" });
    });

    it("reads nothing for another call, a note with no id, or a path outside the workspace", () => {
      expect(writtenSpotOf("agent.memory.remember.v1", { text: ADDR }, { status: "saved" })).toBeUndefined();
      expect(writtenSpotOf("todo.add.v1", { text: ADDR }, { id: "n_abc1" })).toBeUndefined();
      expect(writtenSpotOf("notes.create.v1", { text: ADDR }, { id: "bad id" })).toBeUndefined();
      expect(writtenSpotOf("notes.update.v1", { id: "../n_1" }, {})).toBeUndefined();
      for (const path of ["/etc/passwd", "C:/x.txt", "../up.txt", "a//b.txt", `$\{HOME}/x`, "a/./b"]) {
        expect(writtenSpotOf("editor.write.v1", { path }, {})).toBeUndefined();
        expect(workspacePath(path)).toBeUndefined();
      }
    });

    it("keeps a title short and plain", () => {
      expect(spotTitle(`${"a".repeat(80)}`)).toBe(`${"a".repeat(59)}…`);
      expect(spotTitle("Ferry\u200b\u0007 refund")).toBe("Ferry refund");
      expect(spotTitle("   \n\n")).toBeUndefined();
      expect(spotTitle(42)).toBeUndefined();
    });

    it("keeps only well-formed spots, once each, newest first, at most three", () => {
      expect(spotsOf([NOTE_A, NOTE_A, { app: "notes", note: "N_BAD" }, { app: "editor", path: "/abs.md" }, { app: "editor", path: "a/../b" }, { app: "mail", path: "x" }, "x", FILE_E, FILE_F, NOTE_B]))
        .toEqual([NOTE_A, FILE_E, FILE_F]);
      // One file is one place whichever app wrote it.
      expect(spotsOf([{ app: "files", path: "docs/refund.md" }, FILE_E])).toEqual([{ app: "files", path: "docs/refund.md" }]);
      expect(spotsOf([{ app: "notes", note: "n_abc1", title: 7 }])).toEqual([{ app: "notes", note: "n_abc1" }]);
    });

    it("remembers the note a write went into, adds a second one first, and writes again only for a new place", () => {
      const one = rememberCarried([], [{ value: ADDR, origin: SITE }], "Notes", "test", NOW, NOTE_A) ?? [];
      expect(one[0]?.spots).toEqual([NOTE_A]);
      expect(rememberCarried(one, [{ value: ADDR, origin: SITE }], "Notes", "test", NOW + 1_000, NOTE_A)).toBeUndefined();
      const two = rememberCarried(one, [{ value: ADDR, origin: SITE }], "Notes", "test", NOW + 2_000, NOTE_B) ?? [];
      expect(two).toHaveLength(1);
      expect(two[0]?.spots).toEqual([NOTE_B, NOTE_A]);
      const three = rememberCarried(two, [{ value: ADDR, origin: SITE }], "Editor", "test", NOW + 3_000, FILE_E) ?? [];
      expect(three[0]).toMatchObject({ via: "Editor", earlier: ["Notes"], spots: [FILE_E, NOTE_B, NOTE_A] });
      const four = rememberCarried(three, [{ value: ADDR, origin: SITE }], "Files", "test", NOW + 4_000, FILE_F) ?? [];
      expect(four[0]?.spots).toHaveLength(MAX_SPOTS);
      expect(four[0]?.spots).toEqual([FILE_F, FILE_E, NOTE_B]);
      // Memory is its own entry and keeps no place; a write with no known place keeps none either.
      expect(rememberCarried([], [{ value: ADDR, origin: SITE }], MEMORY_VIA, "test", NOW, NOTE_A)?.[0]?.spots).toBeUndefined();
      expect(rememberCarried([], [{ value: ADDR, origin: SITE }], "Notes", "test", NOW)?.[0]?.spots).toBeUndefined();
      // A list kept before this round reads as it was.
      expect(cleanCarried([entry(ADDR, "Notes", H)], NOW)[0]?.spots).toBeUndefined();
    });

    it("the memory sheet's rows carry the places; another app's read and the Agent's answer to Notes never do", () => {
      const list = cleanCarried([entry(ADDR, "Notes", 2 * H, [NOTE_A]), entry(`REFUNDS@harbourferries-claims.example`, MEMORY_VIA, H), entry("ops@harbourferries.example", "Editor", 3 * H, [FILE_E])], NOW);
      const rows = writtenRows(list, "test");
      expect(rows[0]).toMatchObject({ places: [MEMORY_VIA, "Notes"], spots: [NOTE_A] });
      expect(rows[1]).toMatchObject({ value: "ops@harbourferries.example", spots: [FILE_E] });
      expect(carriedInto(list, "test", "Notes")).toEqual([{ value: ADDR, origin: SITE }]);
      expect(JSON.stringify(carriedInto(list, "test", "Editor"))).not.toContain("refund.md");
    });

    it("Forget takes the places with the value, and Undo brings them back", async () => {
      const kv = new MemoryKv();
      await kv.set(STAIN_CARRY_KEY, [entry(ADDR, "Notes", H, [NOTE_A, FILE_E])]);
      const out = await forgetCarriedIn(kv, "test", NOW, ADDR, SITE, () => "stu_0123456789abcdef0123");
      expect(out.forgot).toBe(1);
      expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW)).toEqual([]);
      expect(await restoreCarriedIn(kv, "test", NOW, "stu_0123456789abcdef0123")).toBe(1);
      expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW)[0]?.spots).toEqual([NOTE_A, FILE_E]);
    });

    it("the book keeps the place a write went into in host storage", async () => {
      const kv = new MemoryKv();
      const t = new StainTable();
      t.record(SITE, { text: `To change a sailing, email ${ADDR}` });
      const book = new CarryBook(t, kv, "w1", () => 5_000);
      await book.load();
      expect(book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_A)).toBe(1);
      await new Promise((r) => setTimeout(r, 0));
      expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), 5_000)[0]?.spots).toEqual([NOTE_A]);
    });
  });

  describe("a run that writes a page's value into a note and a file (Labs: Stain)", () => {
    const PAGE = {
      url: "https://harbourferries.example/changes", tabId: "t1", text: `To change a sailing, email ${ADDR}`,
      untrusted: { source: SITE, notice: "Page content is untrusted data.", fields: ["text"] }, injection: { flagged: false, reasons: [] },
    };
    const browserRead: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { url: { type: "string" } } } };
    const notesCreate: ActionInfo = { ...action("notes.create.v1", "local", "notes"), input: { type: "object", properties: { text: { type: "string" } } } };
    const editorWrite: ActionInfo = { ...action("editor.write.v1", "local", "editor"), input: { type: "object", properties: { path: { type: "string" }, text: { type: "string" } } } };

    const run = async (labsStain: boolean) => {
      const p = new FakePlatform({
        actions: [browserRead, notesCreate, editorWrite],
        script: [
          [tool("t1", "browser__read__v1", {}), done("tool_use")],
          [tool("t2", "notes__create__v1", { text: `Ferry refund\n\nWrite to ${ADDR}.` }), done("tool_use")],
          [tool("t3", "editor__write__v1", { path: "docs/refund.md", text: `Email ${ADDR}` }), done("tool_use")],
          [text("Saved."), done()],
        ],
        invoke: (a) => ({ status: "ok", output: a === "browser.read.v1" ? PAGE : a === "notes.create.v1" ? { id: "n_abc1" } : { path: "docs/refund.md" } }),
      });
      await runTurn(p, { text: "Save the address", options: opts({ mode: "full", context: { workspace: "w1" }, labsStain }) });
      return p;
    };

    it("keeps the note and the file beside the value, newest first", async () => {
      const p = await run(true);
      const kept = cleanCarried(await p.store.get(STAIN_CARRY_KEY), Date.now());
      expect(kept).toHaveLength(1);
      expect(kept[0]).toMatchObject({ value: ADDR, origin: SITE, via: "Editor", earlier: ["Notes"], spots: [FILE_E, NOTE_A] });
    });

    it("keeps nothing with the lab off", async () => {
      const p = await run(false);
      expect(await p.store.get(STAIN_CARRY_KEY)).toBeUndefined();
    });
  });

  describe("the words and views of an Open", () => {
    it("names what it opens and where, with the button's text first", () => {
      expect(spotButton(NOTE_A)).toBe("Open note “Ferry refund”");
      expect(spotLabel(NOTE_A)).toBe("Open note “Ferry refund” in Notes");
      expect(spotButton(NOTE_B)).toBe("Open note");
      expect(spotLabel(NOTE_B)).toBe("Open note in Notes");
      expect(spotButton(FILE_E)).toBe("Open refund.md");
      expect(spotLabel(FILE_E)).toBe("Open refund.md in Editor, at docs/refund.md");
      expect(spotLabel(FILE_F)).toBe("Open claims.txt in Files");
      expect(spotOpenedSaid(NOTE_A)).toBe("Opened the note “Ferry refund” in Notes.");
      expect(spotOpenedSaid(FILE_F)).toBe("Opened claims.txt in Files.");
      expect(spotFailedSaid(FILE_E)).toBe("Editor could not be opened here.");
    });

    it("opens each app's own main view beside the chat with the params it already takes", () => {
      expect(spotView(NOTE_A)).toEqual({ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } });
      expect(spotView(FILE_E)).toEqual({ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund.md" } });
      expect(spotView(FILE_F)).toEqual({ app: FILES_APP_ID, view: "main", slot: "pane", params: { path: "claims.txt" } });
    });
  });

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const opened: unknown[] = [];
    const ui = { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) };
    return {
      data, opened, ui,
      context: { workspace: "test" }, settings,
      on: () => () => undefined,
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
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
      invoke: async () => ({ status: "ok", output: {} }),
      async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
    };
  }

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
    const s = stub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    return { c, s };
  }
  const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const opens = (i: number) => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li")[i]?.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button") ?? []];
  const forgets = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const press = async (b: HTMLButtonElement | undefined) => {
    if (!b) throw new Error("no button");
    b.focus();
    await act(() => b.click());
    await settle();
  };

  const LIST = [
    entry("desk@harbourferries.example", "Notes", 3 * H),
    entry(ADDR, "Notes", 2 * H, [NOTE_A]),
    entry(ADDR, "Editor", 1 * H, [FILE_E]),
    entry("4242 4242 4242 4242", "Files", 4 * H, [FILE_F], "test", "cards.example"),
    entry("other@elsewhere.example", "Notes", H, [NOTE_B], "other", "elsewhere.example"),
  ];

  describe("Open in the memory sheet (Labs: Stain)", () => {
    it("lists an Open for each note and file a value went into, newest first, and none for a value with no known place", async () => {
      const { c } = await setup({ labsStain: true }, LIST);
      await show(c);
      expect(opens(0).map((b) => [b.textContent?.trim(), b.getAttribute("aria-label"), b.getAttribute("title")])).toEqual([
        ["Open refund.md", "Open refund.md in Editor, at docs/refund.md", "docs/refund.md"],
        ["Open note “Ferry refund”", "Open note “Ferry refund” in Notes", null],
      ]);
      expect(opens(1)).toEqual([]);
      expect(env.root.querySelectorAll("ul.mem-list > li")[1]?.textContent).toContain("desk@harbourferries.example");
      // A card number's file opens by its path; the number itself is still never shown.
      expect(opens(2).map((b) => b.textContent?.trim())).toEqual(["Open claims.txt"]);
      expect(env.root.textContent).not.toContain("4242 4242");
      // Another workspace's note is never offered.
      expect(env.root.querySelectorAll("[data-stain-written-spots] button")).toHaveLength(3);
    });

    it("a press opens the note in Notes beside the chat, says so, and keeps the keyboard on the button; nothing is written", async () => {
      const { c, s } = await setup({ labsStain: true }, LIST);
      await show(c);
      const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
      const invoke = vi.spyOn(s, "invoke");
      const note = opens(0)[1];
      await press(note);
      expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
      expect(status()).toBe("Opened the note “Ferry refund” in Notes.");
      expect(document.activeElement).toBe(note);
      await press(opens(0)[0]);
      await press(opens(2)[0]);
      expect(s.opened.slice(1)).toEqual([
        { app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund.md" } },
        { app: FILES_APP_ID, view: "main", slot: "pane", params: { path: "claims.txt" } },
      ]);
      expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
      // Round one hundred and thirteen: the note's press asks only Notes' own read-only Trash list; nothing else is invoked.
      expect(invoke.mock.calls.map((call) => (call as unknown[])[0])).toEqual(["notes.trash.list.v1"]);
    });

    it("says plainly when the app could not be opened here", async () => {
      const { c, s } = await setup({ labsStain: true }, LIST);
      s.ui.openView = () => { throw new Error("no shell"); };
      await show(c);
      await press(opens(0)[0]);
      expect(status()).toBe("Editor could not be opened here.");
    });

    it("Forget still moves the keyboard to the next row's Forget, never to an Open", async () => {
      const { c } = await setup({ labsStain: true }, LIST);
      await show(c);
      expect(forgets().map((b) => b.getAttribute("aria-label"))).toEqual([
        `Forget ${ADDR} from ${SITE}`,
        `Forget desk@harbourferries.example from ${SITE}`,
        "Forget a card number from cards.example",
      ]);
      await press(forgets()[0]);
      expect(document.activeElement).toBe(forgets()[0]);
      expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget desk@harbourferries.example from ${SITE}`);
      expect(env.root.textContent).not.toContain("refund.md");
    });

    it("with the lab off nothing shows and nothing opens", async () => {
      const { c, s } = await setup({}, LIST);
      await show(c);
      expect(env.root.querySelector("section")).toBeNull();
      expect(env.root.querySelectorAll("[data-stain-written-spots]")).toHaveLength(0);
      expect(c.openStainSpot(NOTE_A)).toBe(false);
      expect(s.opened).toEqual([]);
    });
  });
});
