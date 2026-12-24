// "Find what the team said" in Mini's launcher: the manifest's command and the screens its action answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { entryValue, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { parseItemLink } from "@mini/types/itemLink";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, launcherSearchOf, type LauncherItem, type LauncherListScreen } from "@mini/types/launcher";
import { shelfValue } from "@mini/types/teamShelf";
import manifest from "../manifest.json";
import { agoWords } from "../src/teamScreen";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const APP = "dev.mini.canvas", AT = Date.UTC(2026, 11, 24, 12), H = 3_600_000;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: AT }); });
afterEach(() => { vi.useRealTimers(); });
const talk = (key: string, over: Partial<DiscussionEntry> = {}): [string, unknown] => {
  const id = discussionEntryId(APP, key);
  return [id, entryValue({ id, app: APP, key, title: `Board ${key}`, conversation: "c_1", count: 2, lastSeq: 2, lastAt: AT - 2 * H, last: { id: "u_ben", name: "Ben" }, seq: 1, ...over })];
};
const kept = (key: string, title: string, note?: string): [string, unknown] => { const id = discussionEntryId(APP, key); return [id, shelfValue({ id, app: APP, key, title, by: { id: "u_asha", name: "Asha" }, at: AT, pos: 0, seq: 1, ...(note ? { note } : {}) })]; };
const DECIDED = [{ id: "m_2", seq: 2, text: "Ship on Friday", by: { id: "u_ben", name: "Ben" }, at: AT - 25 * H }];
async function screen(p: FakePortal, input?: unknown, over: Partial<WorkerCtx> = {}): Promise<LauncherListScreen> {
  const s = await (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<LauncherListScreen>>)["platform.team.screen.v1"]!(input, p.ctx(over));
  expect(checkLauncherScreen(s)).toBeNull();
  for (const a of s.sections.flatMap((x) => x.items).flatMap((i) => i.actions ?? [])) {
    expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    if (a.do === "link") expect(parseItemLink(a.url), a.url).not.toBeNull();
  }
  expect(p.sent, "looking changes nothing").toEqual([]);
  return s;
}
const shown = (s: LauncherListScreen) => s.sections.map((x) => [x.title, x.items.map((i) => [i.title, i.subtitle])]);

describe("Find what the team said", () => {
  it("is a command a person steps into: what is typed in the launcher never goes to the team by itself", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.title, c.mode, c.action, c.fallback])).toEqual([["Find what the team said", "screen", "platform.team.screen.v1", undefined]]);
    expect(launcherSearchOf(manifest)).toBeNull();
  });

  it("starts with what was decided lately and what the team keeps and discusses, and asks the Portal for no message", async () => {
    const p = fakePortal({ items: [talk("a", { decided: DECIDED }), talk("b", { count: 1, last: { id: "u_asha", name: "Asha" } })], shelf: [kept("k", "Old\nlist", "Read first"), kept("a", "Board a")] });
    const s = await screen(p);
    expect(shown(s)).toEqual([
      ["Decided lately", [["Ship on Friday", "Decided by Ben · 1 day ago · Board a"]]],
      ["Kept and discussed in Launch", expect.arrayContaining([["Board a", "Kept by you · 2 comments, last by Ben 2 hours ago"], ["Board b", "1 comment, last by you 2 hours ago"], ["Old list", "Read first"]])],
    ]);
    expect(p.read.filter((r) => r.includes("conversations"))).toEqual([]);
    expect((await screen(fakePortal({}))).empty).toMatchObject({ title: "Nothing to look in yet" });
  });

  it("lists what holds the words, each once, with what opens it", async () => {
    const p = fakePortal({ items: [talk("a", { decided: DECIDED }), talk("friday", { title: "Friday list" }), talk("shut", { title: "Pay" })], board: { tasks: [{ id: "t1", title: "Friday mail", column: "todo", assigneeLabel: "Ben", updatedAt: AT }] } });
    for (const k of ["a", "friday"]) p.channel(discussionTitle(APP, k), ["u_asha"]);
    p.say(p.channels[0]!, "u_ben", "Friday or Monday?", { at: AT - 60_000, via: "Claude" });
    p.say(p.channels[0]!, "u_ben", "Ship on Friday", { at: AT });
    p.say(p.channel("general", ["u_asha"]), "u_asha", "friday lunch", { at: AT - 5 * 60_000 });
    const s = await screen(p, { query: " friday " });
    expect(shown(s)).toEqual([
      ["Decided", [["Ship on Friday", "Decided by Ben · 1 day ago · Board a"]]],
      ["Said", [["Friday or Monday?", "Ben with Claude · 1 minute ago · Board a"], ["friday lunch", "You · 5 minutes ago · general"]]],
      ["Items", [["Friday list", "2 comments, last by Ben 2 hours ago"]]],
      ["Tasks", [["Friday mail", "To do · Ben · changed just now"]]],
      ["Not searched", [["Some of it was not searched", expect.stringMatching(/never opened by Asha.*“Pay”/)]]],
    ]);
    const all = s.sections.flatMap((x) => x.items), acts = (i: LauncherItem | undefined) => i?.actions?.map((a) => a.title);
    expect(acts(all[0])).toEqual(["Open the item", "Copy link", "Copy the words"]);
    expect(acts(all[2]), "a channel has nothing to open from here").toEqual(["Copy the words"]);
    expect(all.find((i) => i.id === "t:t1")!.actions![0]).toMatchObject({ do: "link", url: "mini://open?app=dev.mini.teamboard&item=task%3At1&ws=w1&prj=p1" });
  });

  it("says why there is nothing: no such word, not searched, or no team", async () => {
    expect((await screen(fakePortal({ items: [talk("a")] }), { query: "zebra" })).empty).toEqual({ title: "Nothing found", text: expect.stringMatching(/^Nothing holds this word.* never opened by Asha/), icon: "search" });
    const p = fakePortal({});
    expect(await screen(p, { query: "x" }, { context: { workspace: "local:1" } } as Partial<WorkerCtx>)).toMatchObject({ sections: [], empty: { title: "There is no team here" } });
    expect(p.read).toEqual([]);
  });

  it("stays a screen Mini can draw with long, odd and many words", async () => {
    const p = fakePortal({ items: Array.from({ length: 60 }, (_, i) => talk(`k${i}`, { title: `題${"𝒳".repeat(80)}`, decided: [{ ...DECIDED[0]!, text: `題 \u200b${"漢".repeat(100)}` }] })) }), c = p.channel(discussionTitle(APP, "k1"), ["u_asha"]);
    for (let i = 0; i < 40; i++) p.say(c, "u_ben", `題\u202e\n${"字𝒳".repeat(1500)}`, { at: AT - i });
    await screen(p); await screen(p, { query: "題" }); await screen(p, { query: "x".repeat(900) });
  });

  it("says how long ago in words", () => {
    const at = (ms: number) => agoWords(new Date(AT - ms).toISOString(), AT);
    expect([0, 60_000, 59 * 60_000, H, 47 * H, 48 * H, 59 * 24 * H, 60 * 24 * H, -5 * H].map(at)).toEqual(["just now", "1 minute ago", "59 minutes ago", "1 hour ago", "1 day ago", "2 days ago", "59 days ago", "2 months ago", "just now"]);
  });
});
