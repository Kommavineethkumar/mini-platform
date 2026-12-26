// Version history (docs/design/builder-versions.md): the timeline, names, restoring, and what is stored of it.
import { describe, expect, it } from "vitest";
import { afterTurn } from "../src/core/afterTurn";
import { branchApp } from "../src/core/another";
import type { AppHeader } from "../src/core/app/format";
import { APP_BUDGET_BYTES, appBytes, commit, goTo, redo, undo, withApp } from "../src/core/app/history";
import { packApp, packPage, unpackPage } from "../src/core/app/pack";
import { draftOf } from "../src/core/blueprints";
import { named } from "../src/core/naming";
import { type KvLike, Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { byDay, dayName, differs, nameVersion, restoreVersion, timelineOf, versionTitle } from "../src/core/versionHistory";

const header: AppHeader = { name: "Tally", description: "Count.", icon: "check", permissions: [] };
/** Different in every line, as a real page is, and a little different from the next version. */
const page = (n: number, lines = 5) => `<!doctype html><html><head><title>Tally</title></head><body><h1>v${n}</h1>\n${Array.from({ length: lines }, (_, i) => `<p id="p${i}">${(i * 7919 + 13) % 99991} things in row ${i}</p>`).join("\n")}\n<button>B${n}</button></body></html>`;
const HOUR = 3_600_000, T0 = new Date(2026, 5, 1, 9).getTime();

async function made(count: number, lines?: number): Promise<Draft> {
  let app = await commit(undefined, { html: page(1, lines), header, ask: "A tally", status: "done", at: T0 });
  for (let n = 2; n <= count; n += 1) app = await commit(app, { html: page(n, lines), ask: `Change ${n}`, status: "done", at: T0 + n * HOUR });
  return { ...withApp(draftOf("focus"), app), projectId: "p", name: "Tally" };
}
const change = async (d: Draft, n: number, at = T0 + n * HOUR): Promise<Draft> => withApp(d, await commit(d.app, { html: page(n), ask: `Change ${n}`, status: "done", at }));
const rows = (d: Draft) => timelineOf(d).map((v) => [versionTitle(v), v.number, v.state]);
const at = (d: Draft, title: string) => { const v = timelineOf(d).find((x) => versionTitle(x) === title); if (!v) throw new Error(`No version called ${title}`); return v; };
function memory(): KvLike & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return { all, get: async (k) => (all.has(k) ? JSON.parse(all.get(k) as string) : undefined), set: async (k, v) => { all.set(k, JSON.stringify(v)); } };
}

describe("the timeline", () => {
  it("is newest first, keeps what a new change took the place of, and says what that change was made from", async () => {
    const five = await made(5);
    const d = await change(withApp(five, goTo(five.app!, 1)), 9);
    expect(d.app?.turns).toHaveLength(3);
    expect(rows(d)).toEqual([["Change 9", 3, "current"], ["Change 5", 5, "aside"], ["Change 4", 4, "aside"], ["Change 3", 3, "aside"], ["Change 2", 2, "earlier"], ["A tally", 1, "earlier"]]);
    expect(at(d, "Change 9").from).toBe(2);
    expect(at(d, "Change 4").html).toBe(page(4));
  });

  it("counts a change that left the app as it was with the version it left", async () => {
    let d = await made(2);
    d = withApp(d, await commit(d.app, { html: page(2), ask: "Break it", status: "failed", at: T0 + 3 * HOUR }));
    expect(rows(d)).toEqual([["Change 2", 3, "current"], ["A tally", 1, "earlier"]]);
  });

  it("marks the one people have", async () => {
    const d = await made(3), t = d.app!.turns[1];
    const out = timelineOf({ ...d, sent: [{ version: "1.0.0", turn: t.id, sha: t.sha, out: ["person"] }] as unknown as Draft["sent"] });
    expect(out.filter((v) => v.published).map(versionTitle)).toEqual(["Change 2"]);
  });

  it("groups by day in words", () => {
    const now = new Date(2026, 5, 3, 12).getTime();
    expect([dayName(now - HOUR, now), dayName(now - 24 * HOUR, now), dayName(0, now)]).toEqual(["Today", "Yesterday", "Earlier"]);
    expect(byDay([], now)).toEqual([]);
  });

  it("says in words what is different", async () => {
    const d = await made(2);
    expect(differs(at(d, "A tally"), at(d, "A tally"))).toEqual(["These two versions are the same app."]);
    expect(differs({ ...at(d, "A tally"), html: undefined }, at(d, "Change 2"))[0]).toContain("doesn't have both versions");
  });
});

describe("restoring", () => {
  it("is a step of its own that takes nothing away, and Undo returns to what was there", async () => {
    const d = await made(4);
    const back = await restoreVersion(d, at(d, "Change 2"));
    expect(back.app?.html).toBe(page(2));
    expect(rows(back).slice(0, 2)).toEqual([["Restored version 2", 5, "current"], ["Change 4", 4, "earlier"]]);
    expect(undo(back.app!).html).toBe(page(4));
    expect(rows(await change(back, 8))).toHaveLength(6);
  });

  it("brings back one that was replaced, and leaves the one on screen alone", async () => {
    const three = await made(3);
    const d = await change(withApp(three, undo(three.app!)), 9);
    const back = await restoreVersion(d, at(d, "Change 3"));
    expect(back.app?.html).toBe(page(3));
    expect(await restoreVersion(d, at(d, "Change 9"))).toBe(d);
  });

  it("brings the name the app had then with it", async () => {
    const d = await named(await made(2), { name: "Counter" });
    const back = await restoreVersion(d, at(d, "Change 2"));
    expect(back.name).toBe("Tally");
    expect(back.app?.turns.at(-1)?.naming).toMatchObject({ from: { name: "Counter" }, to: { name: "Tally" } });
  });
});

describe("names", () => {
  it("are given, changed and taken away", async () => {
    const d = await made(2), v = at(d, "A tally");
    const app = nameVersion(d.app!, v, "  Before \n the redesign ");
    expect(app.turns[0].called).toBe("Before the redesign");
    expect(nameVersion(app, v, "")).toEqual(d.app);
    expect(nameVersion(d.app!, v, "")).toBe(d.app);
  });

  it("given while a change runs stay when it is done", async () => {
    const base = await made(2), next = await change(base, 3);
    const now = withApp(base, nameVersion(base.app!, at(base, "Change 2"), "Good one"));
    expect(afterTurn(base, next, now)?.app?.turns.map((t) => t.called)).toEqual([undefined, "Good one", undefined]);
  });

  it("keep a version when others have to go", async () => {
    // Pages with nothing in common, so that they do not fit.
    const own = (n: number) => `<!doctype html><h1>${n}</h1>${Array.from({ length: 6000 }, (_, i) => ((i + 1) * (n + 7) * 7919 % 1_000_003).toString(36)).join(" ")}`;
    let d = await made(1);
    for (let n = 2; n <= 40; n += 1) {
      d = withApp(d, await commit(d.app, { html: own(n), ask: `Change ${n}`, status: "done", at: T0 + n * HOUR }));
      if (n === 3) d = withApp(d, nameVersion(d.app!, at(d, "Change 3"), "Keep me"));
    }
    expect(appBytes(d.app!)).toBeLessThanOrEqual(APP_BUDGET_BYTES);
    expect(at(d, "Change 4").html).toBeUndefined();
    expect(at(d, "Keep me").html).toBe(own(3));
  });
});

describe("what is stored", () => {
  it("puts a page together again to the letter", () => {
    for (const [a, b] of [[page(1), page(2)], ["", "x"], ["a>b", ""], [page(1, 40), page(1, 40).replace("row 7<", "row é😀<")]]) expect(unpackPage(packPage("a", a, b), a)).toBe(b);
    expect(unpackPage({ of: "a", size: 3, parts: [0, 99] }, "abc")).toBeUndefined();
    expect(unpackPage({ of: "a", size: 4, parts: [0, 3] }, "abc")).toBeUndefined();
  });

  it("holds every one of 60 versions of a 40 KB app, names and replaced ones, through closing and opening", async () => {
    let d = await made(60, 1000);
    d = await change(withApp(d, undo(undo(d.app!))), 70);
    d = withApp(d, nameVersion(d.app!, at(d, "Change 60"), "The other way"));
    const kv = memory();
    await new Store(kv).save(d);
    expect(kv.all.get("project:p")?.length).toBeLessThan(APP_BUDGET_BYTES);
    const back = await new Store(kv).project("p");
    expect(back.app).toEqual(d.app);
    expect(timelineOf(back).every((v) => v.html !== undefined)).toBe(true);
    expect(at(back, "The other way").state).toBe("aside");
    expect(await new Store(kv).newerThan(d)).toBeNull();
  });

  it("opens an app kept before there was any of this, and one whose history is damaged", async () => {
    const four = await made(4), d = await change(withApp(four, undo(four.app!)), 9), kv = memory();
    // As it was stored before: every page whole.
    await kv.set("project:p", four);
    expect((await new Store(kv).project("p")).app).toEqual(four.app);
    const stored = JSON.parse(JSON.stringify({ ...d, app: packApp({ ...d.app!, past: [...(d.app?.past ?? [])] }) }));
    stored.app.past.push(null, { id: 1 }, { ...stored.app.past[0], n: "x" }, { ...stored.app.past[0], sha: "gone" });
    stored.app.packed = { ...stored.app.packed, bad: null, worse: { of: "none", size: 1, parts: [] }, odd: { of: d.app?.turns[0].sha, size: 2, parts: [{}, 1] } };
    await kv.set("project:p", stored);
    const back = await new Store(kv).project("p");
    expect(back.app?.html).toBe(page(9));
    expect(rows(back)).toEqual(rows(d));
    for (const past of [7, "x", {}]) { await kv.set("project:p", { ...d, app: { ...d.app, past, packed: 3 } }); expect((await new Store(kv).project("p")).app?.turns).toHaveLength(4); }
  });

  it("a copy starts without the versions that were replaced", async () => {
    const three = await made(3), d = await change(withApp(three, undo(three.app!)), 9);
    expect(branchApp(d.app!)?.past).toBeUndefined();
    expect(redo(d.app!)).toBe(d.app);
  });
});
