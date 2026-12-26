import { describe, expect, it } from "vitest";
import type { InstallReview } from "../../../api/client";
import { asListed, askGroups, eachOf, planFromListing, planFromReview, sameAsk } from "./addTogetherModel";
import { countWords, memberOf, type Around, type Entry } from "./members";

const entry = (id: string, x: object = {}): Entry => ({ packageId: `dev.test.${id}`, name: id, version: "1.0.0", publisher: "Test", source: "local", scopeKind: "public", availability: "available", ...x }) as unknown as Entry;
const cap = (id: string, autoGranted: boolean, x: object = {}) => ({ id, reason: `why ${id}`, autoGranted, ...x });
const review = (id: string, caps: object[], x: object = {}) => ({ reviewId: `r-${id}`, app: { id: `dev.test.${id}`, name: id, version: "1.0.0", publisher: "Test" }, scope: { kind: "user" }, capabilities: caps, ...x }) as unknown as InstallReview;

describe("what is asked for several apps", () => {
  it("one group for each thing that is reached, with every app under it, and what needs a yes first", () => {
    const plans = [planFromReview(entry("a"), review("a", [cap("storage.kv", true), cap("schedule", false)])), planFromReview(entry("b"), review("b", [cap("schedule", false), cap("host.pty", false)]))];
    const groups = askGroups(plans);
    expect(groups.map((g) => [g.rows[0]?.line.id, g.auto, g.rows.map((r) => r.name)])).toEqual([["host.pty", false, ["b"]], ["schedule", false, ["a", "b"]], ["storage.kv", true, ["a"]]]);
    expect(groups.flatMap((g) => g.rows).length).toBe(4); // nothing the hosts asked is left out
    expect(groups[1]?.rows.map((r) => r.line.reason)).toEqual(["why schedule", "why schedule"]);
  });
  it("two apps that reach different things stay apart", () => {
    const groups = askGroups([planFromReview(entry("a"), review("a", [cap("net.fetch", false, { constraints: { hosts: ["a.example"] } })])), planFromReview(entry("b"), review("b", [cap("net.fetch", false, { constraints: { hosts: ["b.example"] } })]))]);
    expect(groups.length).toBe(2);
  });
  it("one that would replace another app, or comes with a warning, goes by itself", () => {
    expect(planFromReview(entry("a"), review("a", [], { replaces: { name: "Old" } })).kind).toBe("alone");
    expect(planFromReview(entry("a"), review("a", [], { warning: "Careful" })).kind).toBe("alone");
  });
  it("asks the host first when the listing asks for more than the automatic, and later when it says nothing", () => {
    expect(planFromListing(entry("a", { capabilities: [cap("schedule", false)] }))).toBeUndefined();
    expect(planFromListing(entry("a"))?.kind).toBe("later");
    expect(planFromListing(entry("a", { manifest: { capabilities: [{ id: "storage.kv", reason: "x" }] } }))).toMatchObject({ kind: "ready", lines: [{ id: "storage.kv", autoGranted: true }] });
  });
  it("answers are used again only for the very same question", () => {
    const a = review("a", [cap("schedule", false)]);
    expect(sameAsk(a, { ...a, reviewId: "other" })).toBe(true);
    expect(sameAsk(a, review("a", [cap("schedule", false), cap("host.fs", false)]))).toBe(false);
    expect(sameAsk(a, { ...a, background: { lines: ["Runs"], needsEnable: true } })).toBe(false);
    const quiet = planFromListing(entry("a", { capabilities: [cap("storage.kv", true)] }));
    const lines = quiet?.kind === "ready" ? quiet.lines : [];
    expect(asListed(review("a", [cap("storage.kv", true)]), lines)).toBe(true);
    expect(asListed(review("a", [cap("storage.kv", true), cap("model", false)]), lines)).toBe(false);
  });
  it("runs no more than so many at a time", async () => {
    let now = 0, most = 0;
    const seen: number[] = [];
    await eachOf([1, 2, 3, 4, 5], 2, async (n) => { most = Math.max(most, ++now); await Promise.resolve(); seen.push(n); now--; });
    expect([most, seen.sort()]).toEqual([2, [1, 2, 3, 4, 5]]);
  });
});

describe("how an app of a collection stands", () => {
  const around = (entries: Entry[], x: Partial<Around> = {}): Around => ({ entries, apps: new Map(), sourceName: () => "Acme", ...x });
  const at = (e: Entry, x?: Partial<Around>) => memberOf(e.packageId, around([e], x));
  it("to add, installed, with an update, or not to be had and why", () => {
    expect(at(entry("a")).state).toBe("add");
    expect(at(entry("a", { installed: true })).state).toBe("here");
    expect(at(entry("a", { installed: true, updateAvailable: true })).state).toBe("update");
    expect(memberOf("dev.gone", around([]))).toMatchObject({ state: "unable", note: "Not in your Library now." });
    expect(at(entry("a", { savedAt: 1, source: "portal:x" }))).toMatchObject({ state: "unable", note: "Can’t be added while Acme is offline." });
  });
  it("one an admin blocked is never among those to add, and says who blocked it", () => {
    const m = at(entry("a", { listingBlock: { decidedBy: { name: "Priya" }, note: "Not reviewed" } }));
    expect(m.state).toBe("unable");
    expect(m.note).toContain("Blocked by Priya");
    expect(m.alone).toBeUndefined();
  });
  it("one that can't work on this computer is left out, with its own way in", () => {
    const m = at(entry("a", { manifest: { requires: ["host.pty"], capabilities: [{ id: "host.pty" }] } }), { availability: { "host.pty": { available: false, reason: "no terminal here" } } as unknown as Around["availability"] });
    expect(m).toMatchObject({ state: "unable", alone: true });
    expect(m.note).toBeTruthy();
  });
  it("counts in words", () => {
    const has = new Map([["a.b", 1]]);
    expect(countWords([], has)).toBe("No apps yet");
    expect(countWords(["a.b", "c.d"], has)).toBe("2 apps · 1 installed");
    expect(countWords(["a.b"], has)).toBe("1 app, installed");
  });
});
