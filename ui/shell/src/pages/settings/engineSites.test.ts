// Engine per site (ENG-07) and the old-engine warning (ENG-08): the pure parts.
import { describe, expect, it, vi } from "vitest";
import type { EngineInfo } from "../../api/client";
import type { UpdateOffer } from "../../state/updatesModel";
import { engineOffer, engineUpdateState, staleAdvice, stalePill, stalenessOf, type Staleness } from "./engineLogic";
import {
  EMPTY_SITE_RULES, SITE_RULES_KEY, browserRulesIo, loadSiteRules, readSiteRules, removeSiteRule, siteRuleRows, siteRuleText, withoutSiteRule, type SiteRuleRow, type SiteRulesIo,
} from "./engineSites";

const system: EngineInfo = { id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true, features: {} };
const chromium: EngineInfo = { id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true, features: {} };

describe("site rules", () => {
  it("reads only host -> engine id pairs, as the Browser does", () => {
    expect(readSiteRules({ "a.example": "system", "b.example": 3, "": "system", "c.example": "" })).toEqual({ "a.example": "system" });
    expect(readSiteRules(null)).toEqual({});
    expect(readSiteRules(["a.example"])).toEqual({});
    expect(readSiteRules("x")).toEqual({});
  });

  it("lists the rules by site with the engine's short name, and keeps an engine that is gone by its id", () => {
    const rows = siteRuleRows({ "zeta.example": "system", "harbourline.example": "dev.mini.engine.chromium", "old.example": "dev.mini.engine.gone" }, [system, chromium]);
    expect(rows.map((r) => r.host)).toEqual(["harbourline.example", "old.example", "zeta.example"]);
    const [first, gone, last] = rows as [SiteRuleRow, SiteRuleRow, SiteRuleRow];
    expect(first).toEqual({ host: "harbourline.example", engine: "dev.mini.engine.chromium", name: "Chromium", known: true });
    expect(siteRuleText(first)).toBe("Opens in Chromium");
    expect(gone.known).toBe(false);
    expect(siteRuleText(gone)).toBe("Opens in dev.mini.engine.gone, which is not on this computer any more");
    expect(siteRuleText(last)).toBe("Opens in Built-in");
  });

  it("removes one site and leaves the rest", () => {
    expect(withoutSiteRule({ "a.example": "system", "b.example": "x" }, "a.example")).toEqual({ "b.example": "x" });
    expect(withoutSiteRule({ "b.example": "x" }, "a.example")).toEqual({ "b.example": "x" });
  });

  it("says how to add a rule when there are none", () => {
    expect(EMPTY_SITE_RULES).toMatch(/No site has its own engine/);
    expect(EMPTY_SITE_RULES).toMatch(/Always open this site in/);
  });
});

/** A store that behaves like the host's kv: compare-and-swap by value. `race` lets the Browser write between a read and a swap. */
function memoryIo(start: unknown, opts: { cas?: boolean; race?: (v: unknown) => unknown } = {}) {
  let value = start;
  let race = opts.race;
  const io: SiteRulesIo & { value(): unknown } = {
    value: () => value,
    get: vi.fn(async () => value),
    swap: vi.fn(async (expected, next) => {
      if (opts.cas === false) return undefined;
      if (race) { value = race(value); race = undefined; }
      if (JSON.stringify(expected) !== JSON.stringify(value)) return false;
      value = next;
      return true;
    }),
    set: vi.fn(async (next) => { value = next; }),
  };
  return io;
}

describe("removing a site rule in the Browser's store", () => {
  it("swaps against the value it read", async () => {
    const io = memoryIo({ "a.example": "system", "b.example": "dev.mini.engine.chromium" });
    expect(await removeSiteRule(io, "a.example")).toEqual({ "b.example": "dev.mini.engine.chromium" });
    expect(io.value()).toEqual({ "b.example": "dev.mini.engine.chromium" });
    expect(io.set).not.toHaveBeenCalled();
  });

  it("keeps a rule the Browser saved at the same moment", async () => {
    const io = memoryIo({ "a.example": "system" }, { race: (v) => ({ ...(v as object), "new.example": "dev.mini.engine.chromium" }) });
    expect(await removeSiteRule(io, "a.example")).toEqual({ "new.example": "dev.mini.engine.chromium" });
    expect(io.value()).toEqual({ "new.example": "dev.mini.engine.chromium" });
    expect(io.swap).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the rule is already gone", async () => {
    const io = memoryIo({ "b.example": "system" });
    expect(await removeSiteRule(io, "a.example")).toEqual({ "b.example": "system" });
    expect(io.swap).not.toHaveBeenCalled();
  });

  it("writes plainly on a host without compare-and-swap", async () => {
    const io = memoryIo({ "a.example": "system" }, { cas: false });
    expect(await removeSiteRule(io, "a.example")).toEqual({});
    expect(io.set).toHaveBeenCalledWith({});
  });

  it("gives up with a sentence instead of overwriting when the store keeps changing", async () => {
    const io = memoryIo({ "a.example": "system" });
    (io.swap as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    await expect(removeSiteRule(io, "a.example")).rejects.toThrow("The Browser changed its site rules at the same time. Try again.");
    expect(io.set).not.toHaveBeenCalled();
  });
});

describe("the Browser's store, reached as the Browser", () => {
  it("mints a Browser token and calls storage.kv with the site-rules key", async () => {
    const appToken = vi.fn(async () => ({ token: "tok" }));
    const capAs = vi.fn(async (_t: string, _c: string, op: string) => (op === "get" ? { value: { "a.example": "system" } } : op === "compareExchange" ? { swapped: true } : { ok: true })) as never;
    const io = browserRulesIo({ appToken, capAs });
    expect(await loadSiteRules(io)).toEqual({ "a.example": "system" });
    expect(appToken).toHaveBeenCalledWith("dev.mini.browser");
    expect(capAs).toHaveBeenCalledWith("tok", "storage.kv", "get", { key: SITE_RULES_KEY });
    expect(await io.swap({ "a.example": "system" }, {})).toBe(true);
    expect(capAs).toHaveBeenCalledWith("tok", "storage.kv", "compareExchange", { key: SITE_RULES_KEY, expected: { present: true, value: { "a.example": "system" } }, replacement: { present: true, value: {} } });
    expect(await io.swap(undefined, { "b.example": "system" })).toBe(true);
    expect(capAs).toHaveBeenLastCalledWith("tok", "storage.kv", "compareExchange", { key: SITE_RULES_KEY, expected: { present: false }, replacement: { present: true, value: { "b.example": "system" } } });
  });

  it("reads no rules when nothing is stored", async () => {
    const io = browserRulesIo({ appToken: async () => ({ token: "t" }), capAs: (async () => ({ value: null })) as never });
    expect(await loadSiteRules(io)).toEqual({});
  });

  it("treats an older host without compareExchange as no compare-and-swap", async () => {
    const io = browserRulesIo({ appToken: async () => ({ token: "t" }), capAs: (async () => { throw new Error("storage.kv has no operation compareExchange."); }) as never });
    expect(await io.swap({}, {})).toBeUndefined();
  });

  it("passes other failures on", async () => {
    const io = browserRulesIo({ appToken: async () => { throw new Error("That app is not installed."); }, capAs: vi.fn() as never });
    await expect(loadSiteRules(io)).rejects.toThrow("That app is not installed.");
  });
});

describe("an engine pack that is behind upstream (ENG-08)", () => {
  const pack = (o: Partial<EngineInfo>): EngineInfo => ({ ...chromium, ...o });
  /** The host's staleness for a row that has one (fails the test when there is none). */
  const st = (e: EngineInfo): Staleness => { const s = stalenessOf(e); if (!s) throw new Error("no staleness"); return s; };
  const warnText = "This engine is 23 days behind Chrome's security updates. Update it when a new version is out.";
  const refusedText = "This engine is 44 days behind Chrome's security updates, so Mini will not start it. Use Built-in, or update the engine.";

  it("uses the host's warning and count, past 21 days", () => {
    const s = st(pack({ stale: "warn", staleDays: 23, warning: warnText }));
    expect(s).toEqual({ level: "warn", days: 23, text: warnText });
    expect(stalePill(s)).toBe("23 days behind");
    expect(staleAdvice(s, "Chromium", true)).toBe("Chromium still starts for now; Mini stops starting an engine more than 42 days behind. Look for an update in Library › Updates.");
  });

  it("uses the host's refusal, past 42 days", () => {
    const s = st(pack({ stale: "refused", staleDays: 44, warning: refusedText, reason: refusedText, available: false, startsUntil: "2027-01-28" }));
    expect(s).toEqual({ level: "refused", days: 44, text: refusedText });
    expect(stalePill(s)).toBe("Refused · 44 days behind");
    expect(staleAdvice(s, "Chromium", true)).toBe("Make Built-in the default, or look for an update to Chromium in Library › Updates.");
    expect(staleAdvice(s, "Chromium", false)).toBe("Look for an update to Chromium in Library › Updates to use it again.");
  });

  it("invents no age: without the host's count the chip has no number", () => {
    expect(stalePill(st(pack({ stale: "warn", warning: warnText })))).toBe("Update soon");
    // With the host's own last day, the day is said instead of the rule.
    const day = new Date(2027, 0, 28).toLocaleDateString(undefined, { day: "numeric", month: "long" });
    expect(staleAdvice(st(pack({ stale: "warn", staleDays: 23, warning: warnText, startsUntil: "2027-01-28" })), "Chromium", true, "check")).toBe(`Mini starts this version of Chromium until ${day}, and not after that. Check for updates.`);
    expect(stalePill(st(pack({ stale: "refused", reason: refusedText })))).toBe("Refused: too old");
    expect(st(pack({ stale: "warn", staleDays: -3, warning: warnText })).days).toBeUndefined();
    expect(stalePill({ level: "warn", days: 1, text: "x" })).toBe("1 day behind");
  });

  it("says nothing when the host says nothing", () => {
    expect(stalenessOf(pack({}))).toBeUndefined();
    expect(stalenessOf(pack({ stale: "ok", staleDays: 5 }))).toBeUndefined();
    expect(stalenessOf(pack({ stale: "warn", staleDays: 23 }))).toBeUndefined();
    expect(stalenessOf(pack({ stale: "warn", staleDays: 23, warning: "  " }))).toBeUndefined();
    expect(stalenessOf({ ...system, stale: "warn", staleDays: 30, warning: warnText })).toBeUndefined();
  });
});

describe("updating an engine pack from Settings (engine-pack-updates)", () => {
  const warn: Staleness = { level: "warn", days: 23, text: "x" };
  const refused: Staleness = { level: "refused", days: 44, text: "x" };
  const offer = (o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId: chromium.id, name: "Chromium", from: "157.0.8103.38", to: "158.0.1.0", added: [], policy: "click", locked: false, ...o });

  it("points at the button on the page, not at Library", () => {
    expect(staleAdvice(warn, "Chromium", true, "update")).toBe("Chromium still starts for now; Mini stops starting an engine more than 42 days behind. Update it now.");
    expect(staleAdvice(refused, "Chromium", true, "update")).toBe("Make Built-in the default, or update Chromium now.");
    expect(staleAdvice(refused, "Chromium", false, "update")).toBe("Update Chromium now to use it again.");
    expect(staleAdvice(warn, "Chromium", false, "check")).toBe("Chromium still starts for now; Mini stops starting an engine more than 42 days behind. Check for updates.");
    expect(staleAdvice(refused, "Chromium", true, "check")).toBe("Make Built-in the default, or check for an update to Chromium.");
    expect(staleAdvice(refused, "Chromium", false, "check")).toBe("Check for an update to Chromium to use it again.");
  });

  it("finds the offer only for an installed engine pack", () => {
    const offers = { [chromium.id]: offer(), other: offer({ appId: "other" }) };
    expect(engineOffer(chromium, offers)?.to).toBe("158.0.1.0");
    expect(engineOffer({ ...chromium, installed: false }, offers)).toBeUndefined();
    expect(engineOffer(system, { system: offer({ appId: "system" }) })).toBeUndefined();
    expect(engineOffer({ ...chromium, id: "dev.mini.engine.cef" }, offers)).toBeUndefined();
  });

  it("names the state of the update", () => {
    expect(engineUpdateState(undefined, false)).toBe("none");
    expect(engineUpdateState(offer(), false)).toBe("available");
    expect(engineUpdateState(offer({ policy: "auto-safe" }), false)).toBe("available");
    expect(engineUpdateState(offer(), true)).toBe("working");
    expect(engineUpdateState(undefined, true)).toBe("working");
    expect(engineUpdateState(offer({ policy: "off", locked: true }), false)).toBe("locked");
    expect(engineUpdateState(offer({ policy: "off", locked: false }), false)).toBe("off");
  });
});
