import { describe, expect, it } from "vitest";
import { revive } from "../src/core/edit";
import { draftOf } from "../src/core/blueprints";
import { applyVisual, visualOf } from "../src/core/visual";
import {
  APP_BUDGET_BYTES,
  MAX_TURNS,
  appBytes,
  canRedo,
  canUndo,
  commit,
  goTo,
  numberAt,
  prune,
  redo,
  reviveApp,
  snapshotSha,
  undo,
  versionNow,
  withApp,
  type TurnInput,
} from "../src/core/app/history";
import type { AppHeader } from "../src/core/app/format";
import { checkApp } from "../src/core/app/check";
import type { AppDraft } from "../src/core/types";
import { nameVersion, restoreVersion, timelineOf } from "../src/core/versionHistory";
import { movedTo } from "../src/core/naming";
import { sentName } from "../src/core/published";

const header: AppHeader = { name: "Habit Tracker", description: "Track daily habits.", icon: "check", permissions: ["storage.kv"] };
const page = (n: number, pad = 0) => `<!doctype html>\n<html><body><h1>v${n}</h1>${"x".repeat(pad)}</body></html>`;
const turn = (n: number, extra: Partial<TurnInput> = {}): TurnInput => ({ html: page(n), ask: `ask ${n}`, status: "done", at: 1000 + n, ...extra });

async function build(count: number, input: (n: number) => TurnInput = (n) => turn(n)): Promise<AppDraft> {
  let app = await commit(undefined, { ...input(0), header });
  for (let n = 1; n < count; n += 1) app = await commit(app, input(n));
  return app;
}

describe("app history (§1.11)", () => {
  it("adds a snapshot by sha on commit, and stores the same html once", async () => {
    const one = await commit(undefined, { ...turn(1, { say: "Made it." }), header });
    const sha = await snapshotSha(page(1));
    expect(one.turns).toHaveLength(1);
    expect(one.turns[0]).toMatchObject({ ask: "ask 1", say: "Made it.", sha, status: "done", fixes: 0, added: [] });
    expect(one.turns[0].parent).toBeUndefined();
    expect(one.snapshots).toEqual({ [sha]: page(1) });
    expect(one).toMatchObject({ html: page(1), head: 0, header });

    const two = await commit(one, turn(2));
    const back = await commit(two, turn(1, { ask: "put it back" }));
    expect(back.turns.map((t) => t.sha)).toEqual([sha, await snapshotSha(page(2)), sha]);
    expect(back.turns[2].parent).toBe(await snapshotSha(page(2)));
    expect(Object.keys(back.snapshots)).toHaveLength(2);
    expect(back.header).toBe(header);
  });

  it("needs a header for the first turn and refuses a source over 160 KB", async () => {
    await expect(commit(undefined, turn(1))).rejects.toThrow(/header/);
    await expect(commit(undefined, { ...turn(1, { html: page(1, 161 * 1024) }), header })).rejects.toThrow(/too large to save/);
  });

  it("saves every source the checks accept: a 70 KB app only warns, so it must not be lost on save", async () => {
    const html = page(1, 70 * 1024);
    const sizeProblems = checkApp(html, header).filter((p) => p.code === "html.size");
    expect(sizeProblems.map((p) => p.severity)).toEqual(["warn"]);
    const one = await commit(undefined, { ...turn(1, { html }), header });
    const two = await commit(one, turn(2, { html: page(2, 90 * 1024) }));
    expect(two.html).toBe(page(2, 90 * 1024));
    expect(appBytes(two)).toBeLessThan(APP_BUDGET_BYTES);
  });

  it("the first and the newest version of the largest app are both kept", async () => {
    const one = await commit(undefined, { ...turn(1, { html: page(1, 159 * 1024) }), header });
    const two = await commit(one, turn(2, { html: page(2, 159 * 1024) }));
    expect(Object.keys(two.snapshots)).toHaveLength(2);
    expect(appBytes(two)).toBeLessThan(APP_BUDGET_BYTES);
  });

  it("restores declared capabilities with each saved version", async () => {
    const one = await commit(undefined, { ...turn(1), header: { ...header, uses: [{ id: "activity.read", reason: "Show recent runs." }] } });
    const two = await commit(one, { ...turn(2), header });
    const back = undo(reviveApp(JSON.parse(JSON.stringify(two)))!);
    expect(back.header.uses).toEqual(one.header.uses);
    expect(redo(back).header.uses).toBeUndefined();
  });

  it("moves head with undo and redo, without changing the turns", async () => {
    const app = await build(3);
    expect(canRedo(app)).toBe(false);
    const once = undo(app);
    expect(once).toMatchObject({ head: 1, html: page(1) });
    const twice = undo(once);
    expect(twice).toMatchObject({ head: 0, html: page(0) });
    expect(canUndo(twice)).toBe(false);
    expect(undo(twice)).toBe(twice);
    expect(redo(twice)).toMatchObject({ head: 1, html: page(1) });
    expect(redo(redo(twice))).toMatchObject({ head: 2, html: page(2) });
    expect(twice.turns).toBe(app.turns);
  });

  it("takes the redo tail out of the chat when a new turn follows an undo, and sets it aside", async () => {
    const app = await build(3);
    const next = await commit(undo(undo(app)), turn(9));
    expect(next.turns.map((t) => t.ask)).toEqual(["ask 0", "ask 9"]);
    expect(next.turns[1].parent).toBe(await snapshotSha(page(0)));
    expect(next.head).toBe(1);
    expect(canRedo(next)).toBe(false);
    expect(next.past?.map((t) => [t.ask, t.n])).toEqual([["ask 1", 2], ["ask 2", 3]]);
    expect(Object.values(next.snapshots).sort()).toEqual([page(0), page(1), page(2), page(9)].sort());
  });

  it("keeps the first and current snapshots when they do not all fit, and undo skips pruned turns", async () => {
    // Nothing in common from one page to the next, so each takes its whole size.
    const own = (n: number) => page(n) + Array.from({ length: 6000 }, (_, i) => (((i + 1) * (n + 7) * 7919) % 1_000_003).toString(36)).join(" ");
    const app = await build(40, (n) => turn(n, { html: own(n) }));
    const kept = app.turns.map((t) => app.snapshots[t.sha] !== undefined);
    const oldest = kept.indexOf(true, 1);
    expect(app.turns).toHaveLength(40);
    expect(oldest).toBeGreaterThan(1);
    expect(kept).toEqual(kept.map((_, i) => i === 0 || i >= oldest));
    expect(appBytes(app)).toBeLessThanOrEqual(APP_BUDGET_BYTES);
    // Undo walks the kept ones, then jumps over the pruned ones to the first.
    let back = app;
    for (let i = 39; i > oldest; i -= 1) back = undo(back);
    expect(back).toMatchObject({ head: oldest, html: own(oldest) });
    expect(undo(back)).toMatchObject({ head: 0, html: own(0) });
  });

  it("never prunes the current snapshot after an undo", async () => {
    const app = undo(undo(await build(3)));
    const pruned = prune({ ...app, snapshots: { ...app.snapshots } });
    expect(pruned.snapshots[app.turns[0].sha]).toBe(page(0));
  });

  it("caps turns at 100, keeping the first and the newest", async () => {
    const app = await build(MAX_TURNS + 5, (n) => ({ ...turn(n % 3), ask: `ask ${n}` }));
    expect(app.turns).toHaveLength(MAX_TURNS);
    expect(app.turns[0].ask).toBe("ask 0");
    expect(app.turns[1].ask).toBe("ask 6");
    expect(app.turns.at(-1)?.ask).toBe(`ask ${MAX_TURNS + 4}`);
    expect(app.head).toBe(MAX_TURNS - 1);
  });

  it("keeps every version's number, and the versions with a name, when more than 100 were made", async () => {
    let app = await build(4);
    app = nameVersion(app, { ids: [app.turns[2].id] }, "Before the redesign");
    app.turns[1].naming = { from: { name: "Habits" }, to: { name: "Habit Tracker" } };
    for (let n = 4; n < MAX_TURNS + 5; n += 1) app = await commit(app, turn(n));
    app = reviveApp(JSON.parse(JSON.stringify(app))) as AppDraft;
    expect(app.turns).toHaveLength(MAX_TURNS);
    expect(versionNow(app)).toBe(MAX_TURNS + 5);
    app.turns.forEach((t, i) => { expect(t.ask).toBe(`ask ${numberAt(app, i) - 1}`); });
    const d = withApp({ ...draftOf("focus"), projectId: "p1", name: "Habit Tracker" }, app);
    const all = timelineOf(d), named = all.find((v) => v.called);
    expect(all[0].number).toBe(MAX_TURNS + 5);
    expect(named).toMatchObject({ called: "Before the redesign", number: 3, html: page(2) });
    const sent = { version: "0.1.1", turn: app.turns.at(-1)?.id as string, at: 1 };
    expect(sentName({ ...d, sent: [sent as never] }, sent as never)).toBe(`Version ${MAX_TURNS + 5}`);
    // Going back to the first one, before it was renamed, gives the name it had.
    expect(movedTo(d, goTo(app, 0)).name).toBe("Habits");
    // What is made after going back goes on from the version it started at, as in a short chat.
    const back = await restoreVersion(d, named as never);
    expect(versionNow(back.app as AppDraft)).toBe(MAX_TURNS + 6);
    expect(back.app?.turns.at(-1)?.ask).toBe("Go back to version 3 (“Before the redesign”)");
    const after = await commit(undo(undo(app)), turn(900));
    expect(versionNow(after)).toBe(MAX_TURNS + 4);
    expect(after.past?.map((t) => t.n)).toEqual([MAX_TURNS + 4, MAX_TURNS + 5]);
  });

  it("still saves a 50-turn history of 20 KB sources under the kv limit, keeping first and current", async () => {
    const big = (n: number) => turn(n, { html: page(n, 20 * 1024), reply: `@@SAY v${n}\n${"r".repeat(20 * 1024)}` });
    const app = await build(50, big);
    expect(appBytes(app)).toBeLessThanOrEqual(APP_BUDGET_BYTES);
    expect(appBytes(app)).toBeLessThan(1024 * 1024);
    expect(app.snapshots[app.turns[0].sha]).toBe(page(0, 20 * 1024));
    expect(app.snapshots[app.turns[49].sha]).toBe(page(49, 20 * 1024));
    expect(app.html).toBe(page(49, 20 * 1024));
    expect(app.turns).toHaveLength(50);
  });

  it("drops lastReply when the sources alone fill the budget", async () => {
    const app = await build(2, (n) => turn(n, { html: page(n, 40 * 1024), reply: "r".repeat(APP_BUDGET_BYTES) }));
    expect(app.lastReply).toBeUndefined();
    expect(Object.keys(app.snapshots)).toHaveLength(2);
  });
});

describe("draft with an app", () => {
  it("revive keeps app, through JSON", async () => {
    const app = undo(await build(3, (n) => turn(n, { reply: "@@SAY hi", added: n === 1 ? ["notify"] : [] })));
    const draft = withApp(draftOf("focus"), app);
    const back = revive(JSON.parse(JSON.stringify(draft)), "focus");
    expect(back.app).toEqual(app);
    expect(back.visual).toBeUndefined();
  });

  it("an old draft without app still revives, with no app", () => {
    const old = JSON.parse(JSON.stringify(draftOf("focus")));
    const back = revive(old, "focus");
    expect("app" in back).toBe(false);
    expect(back.files).toEqual(draftOf("focus").files);
  });

  it("reviveApp repairs damaged fields and refuses an app with no source or header", async () => {
    expect(reviveApp(undefined)).toBeUndefined();
    expect(reviveApp({ header })).toBeUndefined();
    expect(reviveApp({ html: "<html></html>", header: { name: 1 } })).toBeUndefined();
    const app = await build(2);
    const back = reviveApp({
      ...app,
      head: 7,
      header: { ...header, permissions: ["storage.kv", "schedule", "storage.kv"] },
      turns: [...app.turns, { id: "x" }, null],
      snapshots: { ...app.snapshots, bad: 3 },
    });
    expect(back?.head).toBe(1);
    expect(back?.header.permissions).toEqual(["storage.kv"]);
    expect(back?.turns).toEqual(app.turns);
    expect(back?.snapshots).toEqual(app.snapshots);
    expect(reviveApp({ html: "<html></html>", header })).toEqual({ html: "<html></html>", header: { ...header }, turns: [], head: -1, snapshots: {} });
  });

  it("keeps visual and app apart", async () => {
    const app = await build(1);
    const plain = draftOf("focus");
    const visual = applyVisual(plain, visualOf(plain));
    expect(() => withApp(visual, app)).toThrow(/visual studio/);
    const html = withApp(plain, app);
    expect(() => applyVisual(html, visualOf(plain))).toThrow(/html app/);
    // Corrupt storage holding both opens as the app.
    const both = revive(JSON.parse(JSON.stringify({ ...visual, app })), "focus");
    expect(both.app).toEqual(app);
    expect(both.visual).toBeUndefined();
  });
});
