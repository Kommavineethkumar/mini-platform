// Creative's sessions in the launcher's search, found among the rows it shows in the sidebar.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, Context, InvokeResponse } from "@mini/types";
import { checkHit, hitTarget, searchWorkspace, type CheckDeps, type CrossHit } from "./crossSearch";
import { dayWords, whenWords } from "./crossSources";
import { hitsFromLiveRows, liveStillThere } from "./liveSessions";
import { hitOf, openedOf } from "./openedLately";
import type { SbEntry } from "./sidebarModel";

const CREATIVE = "dev.mini.creative", MIN = 60_000, DAY = 86_400_000;
const NOW = new Date(2026, 11, 24, 10, 0).getTime();
const row = (id: string, title: string, more: Partial<SbEntry> = {}): SbEntry => ({ appId: CREATIVE, id, kind: "item", title, subtitle: "Brainstorm", lastActiveAt: NOW - DAY, ...more });
const at = (start: number, end: number) => ({ time: { start: NOW + start * MIN, end: NOW + end * MIN } });
const refs = (list: SbEntry[], q: string, max?: number) => hitsFromLiveRows(list, q, NOW, max).map((h) => h.ref);

describe("sessions among the sidebar's rows", () => {
  it("are found by title and by kind, whatever the accents, and but for a slip", () => {
    const list = [row("a", "Café retro"), row("b", "Launch retro", { subtitle: "Review" }), row("c", "Roadmap", { subtitle: "Meeting" })];
    expect(refs(list, "cafe")).toEqual(["a"]);
    expect(refs(list, "retro brainstorm")).toEqual(["a"]);
    expect(refs(list, "review")).toEqual(["b"]);
    expect(hitsFromLiveRows(list, "raodmap", NOW)).toMatchObject([{ ref: "c", close: "roadmap" }]);
    expect(refs(list, "budget")).toEqual([]);
  });
  it("say when, then what kind", () => {
    const sub = (more: Partial<SbEntry>) => hitsFromLiveRows([row("a", "Retro", more)], "retro", NOW)[0]?.sub;
    expect(sub(at(-5, 12))).toBe("On now · 12 min left · Brainstorm");
    expect(sub(at(12, 60))).toBe("In 12 min · Brainstorm");
    expect(sub({ ...at(24 * 60, 25 * 60), subtitle: "Review" })).toBe(`${whenWords(NOW + DAY, NOW)} · Review`);
    expect(sub({ lastActiveAt: NOW - 8 * DAY })).toBe(`Brainstorm · ${dayWords(NOW - 8 * DAY, NOW)}`);
    expect(sub(at(-26 * 60, -25 * 60))).toBe("Brainstorm · Yesterday");
    expect(sub({ subtitle: undefined, lastActiveAt: undefined })).toBe("Session");
  });
  it("come by the best title, then on now, then the soonest, then the most recent", () => {
    const list = [
      row("old", "Retro A", { lastActiveAt: NOW - 9 * DAY }), row("recent", "Retro B", { lastActiveAt: NOW - DAY }), row("later", "Retro C", at(300, 360)), row("soon", "Retro D", at(5, 60)),
      row("on", "Retro F", at(-5, 60)), row("over", "Retro G", at(-300, -240)), row("exact", "Retro", { lastActiveAt: NOW - 20 * DAY }), row("inside", "Bigretro", at(-5, 60)),
    ];
    expect(refs(list, "retro", 20)).toEqual(["exact", "on", "soon", "later", "over", "recent", "old", "inside"]);
    expect(refs(list, "retro")).toEqual(["exact", "on", "soon"]);
  });
  it("are never a private or hidden one, another kind of row, or another app's", () => {
    expect(refs([row("a", "Retro", { private: true }), row("b", "Retro", { redacted: true }), row("c", "Retro", { kind: "chat" }), row("d", "Retro", { appId: "dev.mini.notes" }), row("e", " ")], "retro")).toEqual([]);
  });
  it("knows how many rows Creative shows at most", () => {
    const most = Number(/MAX_ROWS = (\d+)/.exec(readFileSync(new URL("../../../../apps/creative/src/sideSessions.ts", import.meta.url), "utf8"))?.[1]);
    const rows = (n: number) => Array.from({ length: n }, (_, i) => row(`s${i}`, `S ${i}`));
    expect([liveStillThere(row("x", ""), rows(most - 1)), liveStillThere(row("x", ""), rows(most))].map(Boolean)).toEqual([false, true]);
  });
});

const A: Context = { workspace: "ws-a" };
const NOTES = [{ id: "notes.search.v1", appId: "dev.mini.notes", appName: "Notes", title: "Search", sideEffect: "none", input: {} }] as unknown as ActionInfo[];

describe("searching them", () => {
  const invoke = async (): Promise<InvokeResponse> => ({ status: "ok", output: {}, invocation: "i" });
  const search = (rows: SbEntry[] | undefined, kinds?: ReadonlySet<CrossHit["kind"]>, max?: number) => searchWorkspace("retro", NOTES, invoke, A, kinds, undefined, max, rows);
  const many = Array.from({ length: 8 }, (_, i) => row(`s${i}`, `Retro ${i}`));
  it("needs no action of Creative, and marks the workspace", async () => {
    expect((await search([row("a", "Retro")])).hits).toMatchObject([{ id: `live:${CREATIVE}:a`, kind: "live", ref: "a", workspace: "ws-a" }]);
    expect((await search(undefined)).hits).toEqual([]);
  });
  it("lists a few, more of them in a search of one place, and none where another is asked for", async () => {
    expect((await search(many)).hits).toHaveLength(3);
    expect((await search(many, new Set(["live"] as const), 20)).hits).toHaveLength(8);
    expect((await search(many, new Set(["note"] as const))).hits).toEqual([]);
  });
  it("does not wait for a slow app", async () => {
    const seen = vi.fn();
    let answer = (_: InvokeResponse) => {};
    const all = searchWorkspace("retro", NOTES, () => new Promise((r) => { answer = r; }), A, undefined, seen, undefined, [row("a", "Retro")]);
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    expect(seen.mock.calls[0]?.[0].hits).toMatchObject([{ ref: "a" }]);
    answer(await invoke());
    await all;
  });
});

describe("opening one", () => {
  const h: CrossHit = { id: `live:${CREATIVE}:a`, kind: "live", title: "Retro", appId: CREATIVE, ref: "a", workspace: "ws-a" };
  const deps = (rows: CheckDeps["rows"], more: Partial<CheckDeps> = {}): CheckDeps => ({ actions: [], invoke: vi.fn(), context: () => A, installed: () => true, rows, ...more });
  it("opens it as an invite link does", async () => {
    expect(await checkHit(h, deps(async () => [row("a", "Retro")]))).toEqual({ ok: true, target: { appId: CREATIVE, params: { session: "a" } } });
  });
  it("says so when it is gone, could not be checked, or is from elsewhere", async () => {
    expect(await checkHit(h, deps(async () => [row("b", "Retro")]))).toEqual({ ok: false, message: 'The session "Retro" is no longer in the list of sessions.', gone: true });
    const unsure = { ok: false, message: "Mini couldn't check that this session is still there, so it didn't open it." };
    for (const rows of [undefined, async () => null, async () => { throw new Error("down"); }]) expect(await checkHit(h, deps(rows))).toEqual(unsure);
    expect(await checkHit(h, deps(async () => [], { installed: () => false }))).toEqual({ ok: false, message: 'The app with the session "Retro" is turned off.' });
    expect((await checkHit({ ...h, workspace: "ws-b" }, deps(async () => [row("a", "Retro")]))).ok).toBe(false);
  });
  it("is kept for Pick up again, and opens the same from there", () => {
    const kept = openedOf(hitsFromLiveRows([row("a", "Retro", at(-5, 60))], "retro", NOW)[0] as CrossHit, "ws-a", NOW);
    expect(kept).toMatchObject({ kind: "live", ref: "a", title: "Retro" });
    expect(hitTarget(hitOf(kept as NonNullable<typeof kept>), () => true)).toEqual({ appId: CREATIVE, params: { session: "a" } });
  });
});
