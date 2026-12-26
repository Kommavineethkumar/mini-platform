// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import { hitVerbs, type HitDo, type HitVerb } from "./hitActions";

// Thursday, 24 December 2026, 14:00.
const now = new Date(2026, 11, 24, 14).getTime();
const set = { id: "platform.reminder.set.v1", appId: "dev.mini.platform", title: "Set a reminder", sideEffect: "local", input: { type: "object", properties: { at: {}, about: {} } } } as unknown as ActionInfo;
const note = { id: "note:n1", kind: "note", title: "Budget", appId: "dev.mini.notes", ref: "n1", workspace: "ws_1" } as CrossHit;
const verb = (h: CrossHit, actions = [set]): HitVerb | undefined => hitVerbs(h, { actions, installed: () => true, now }).find((v) => v.id === "remind");
const times = (v: HitVerb | undefined): HitVerb[] => (v?.does.do === "pick" ? v.does.from : []);
const input = (d: HitDo | string | undefined) => (typeof d === "object" && d.do === "run" ? d.input : null);
const typed = (h: CrossHit, words: string) => { const f = times(verb(h)).find((x) => x.id === "remind:when")?.does; return f?.do === "form" ? f.next(words) : undefined; };

describe("a reminder about a found thing", () => {
  it("offers a few times, each of which opens the thing again", () => {
    expect(times(verb(note)).map((x) => x.title)).toEqual(["In an hour", "This evening at 6:00 PM", "Tomorrow at 9:00 AM", "Monday at 9:00 AM", "Another time…"]);
    expect(input(times(verb(note))[2]?.does)).toEqual({ text: "Budget", at: new Date(2026, 11, 25, 9).toISOString(), about: { app: "dev.mini.notes", params: { noteId: "n1" }, workspace: "ws_1" } });
  });
  it("reads another time as search does, a repeating one too, and asks again for one it cannot read", () => {
    expect(input(typed(note, "friday at 3pm"))).toMatchObject({ text: "Budget", at: new Date(2026, 11, 25, 15).toISOString() });
    expect(input(typed(note, "every monday at 9"))).toMatchObject({ daily: "09:00", days: [1], about: { app: "dev.mini.notes" } });
    expect(input(typed(note, "in 2 hours"))).toMatchObject({ at: new Date(2026, 11, 24, 16).toISOString() });
    for (const words of ["soon", "blue", ""]) expect(typed(note, words)).toMatch(/^Say when/);
  });
  it("keeps a web page by its address, since its tab may be gone", () => {
    const tab = { id: "tab:1", kind: "tab", title: "Fares", appId: "dev.mini.browser", ref: "t1", url: "https://example.com/fares" } as CrossHit;
    expect(input(times(verb(tab))[0]?.does)?.about).toEqual({ app: "dev.mini.browser", url: "https://example.com/fares" });
  });
  it("is not offered for a private page, a thing that runs, or by a Platform tools that cannot keep it", () => {
    expect(verb({ ...note, kind: "history", url: "https://example.com", facts: { private: true } } as CrossHit)).toBeUndefined();
    expect(verb({ ...note, kind: "bot" } as CrossHit)).toBeUndefined();
    expect(verb(note, [{ ...set, input: { properties: { at: {} } } } as unknown as ActionInfo])).toBeUndefined();
    expect(verb(note, [])).toBeUndefined();
  });
  it("can be taken back by what the answer names", () => {
    const d = times(verb(note))[0]?.does;
    expect(d?.do === "run" && d.backFrom?.({ id: "r1" })).toEqual({ action: "platform.reminder.remove.v1", input: { id: "r1" }, said: "Took the reminder off." });
  });
});
