// `schedule.page.links.v1`: the events that name a web page, told to the Browser acting for the person and to nobody else.
import { describe, expect, it, vi } from "vitest";
import { parsePageLinks } from "@mini/sdk/page-links";
import { collabScopeKey } from "@mini/types";
import type { ScheduleEvent } from "../src/model";
import { readEventAt } from "../src/openAt";
import worker from "../src/worker";

const at = (month: number, day: number, hour: number) => new Date(2024, month - 1, day, hour).getTime();
const NOW = at(2, 5, 9);
const saved = (o: Partial<ScheduleEvent>) => ({ value: { title: "Standup", kind: "meeting", start: at(2, 6, 10), end: at(2, 6, 11), host: { id: "u1", name: "Rico" }, attendees: [], ...o }, seq: 1 });
const TEAM = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule`;
const ONLY_ME = "collab/v1/p/schedule-private", PERSONAL = "collab/v1/p/schedule";
const BROWSER = { kind: "app", appId: "dev.mini.browser" };

async function ask(kv: Record<string, unknown>, o: { actor?: unknown; task?: string; settings?: Record<string, unknown>; context?: unknown } = {}) {
  const reads: string[] = [];
  const cap = async (_c: string, op: string, a: { prefix?: string; key?: string }) => {
    if (op === "list") return { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix ?? "")) };
    reads.push(a.key ?? "");
    return { value: kv[a.key ?? ""] };
  };
  const ctx = { actor: o.actor ?? BROWSER, task: o.task, context: o.context ?? { account: "acc", org: "org", workspace: "ws1" }, settings: o.settings ?? {}, cap, invoke: async () => undefined, log() {} } as never;
  const clock = vi.spyOn(Date, "now").mockReturnValue(NOW);
  // Mini's workers have no URL.
  vi.stubGlobal("URL", undefined);
  try { return { out: await worker["schedule.page.links.v1"]({}, ctx), reads }; } finally { clock.mockRestore(); vi.unstubAllGlobals(); }
}

describe("the pages events link to", () => {
  it("names an event by its join link and its notes, coming ones first, and opens it on its day", async () => {
    const { out } = await ask({
      [`${TEAM}/e/past`]: saved({ title: "Kickoff", start: at(1, 10, 10), end: at(1, 10, 11), notes: "Slides: https://example.com/slides." }),
      [`${TEAM}/e/next`]: saved({ title: "Design review", link: "https://meet.example.com/abc?x=1", notes: "Read https://docs.example.com/spec first" }),
      [`${TEAM}/e/old`]: saved({ start: at(1, 2, 10), end: at(1, 2, 11), notes: "https://example.com/old" }),
      [`${TEAM}/e/plain`]: saved({ notes: "No page" }),
      [`${TEAM}/e/gone`]: { tomb: true, seq: 2 },
    });
    expect(out).toEqual({ items: [
      { id: "next", title: "Design review", kind: "Event", sub: "Tue 6 Feb", open: { view: "main", params: { eventId: "next", day: "2024-02-06" } }, pages: ["https://meet.example.com/abc?x=1", "https://docs.example.com/spec"] },
      { id: "past", title: "Kickoff", kind: "Event", sub: "Wed 10 Jan", open: { view: "main", params: { eventId: "past", day: "2024-01-10" } }, pages: ["https://example.com/slides"] },
    ] });
    expect(parsePageLinks(out)).toEqual(out);
    expect(readEventAt(out.items[0]?.open.params)).toEqual({ eventId: "next", day: "2024-02-06" });
  });

  it("names a repeating event once: by its next time, or by its last when the series is over", async () => {
    const link = "https://meet.example.com/x";
    const { out } = await ask({
      [`${TEAM}/e/daily`]: saved({ title: "Daily", start: at(1, 1, 8), end: at(1, 1, 9) - 60_000, repeat: "daily", link }),
      [`${TEAM}/e/yearly`]: saved({ title: "Yearly", start: at(1, 20, 10), end: at(1, 20, 11), repeat: "yearly", link }),
      [`${TEAM}/e/ended`]: saved({ title: "Ended", start: at(1, 1, 10), end: at(1, 1, 11), repeat: "weekly", until: "2024-01-22", link }),
    });
    expect(out.items.map((i) => [i.id, i.open.params?.day])).toEqual([["daily", "2024-02-06"], ["yearly", "2025-01-20"], ["ended", "2024-01-22"]]);
  });

  it("leaves out events only the person can see, unread, unless they let other readers have them", async () => {
    const kv = { [`${ONLY_ME}/e/mine`]: saved({ title: "Doctor", link: "https://clinic.example.com/" }), [`${TEAM}/e/ours`]: saved({ link: "https://meet.example.com/x" }) };
    const held = await ask(kv);
    expect(held.out.items.map((i) => i.id)).toEqual(["ours"]);
    expect(held.reads).toEqual([`${TEAM}/e/ours`]);
    expect((await ask(kv, { settings: { chatReadsPrivate: true } })).out.items.map((i) => i.id).sort()).toEqual(["mine", "ours"]);
    // A personal workspace's whole schedule is the person's own.
    const own = { [`${PERSONAL}/e/a`]: saved({ link: "https://meet.example.com/x" }) }, context = { workspace: "local:home" };
    expect((await ask(own, { context })).out).toEqual({ items: [] });
    expect((await ask(own, { context, settings: { chatReadsPrivate: true } })).out.items).toHaveLength(1);
  });

  it("tells nobody but the Browser acting for the person, and reads nothing for them", async () => {
    const kv = { [`${TEAM}/e/ours`]: saved({ link: "https://meet.example.com/x" }) };
    for (const o of [{ actor: { kind: "user" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.browser" } }, { task: "run_1" }])
      expect(await ask(kv, o)).toEqual({ out: { items: [] }, reads: [] });
  });
});
