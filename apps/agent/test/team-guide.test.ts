// A team's guidelines: what may be written, that nobody's change is lost, and that an agent follows only what its person turned on.
import { describe, expect, it } from "vitest";
import { previewContext, reviewFrom } from "../src/core/context-preview";
import { runTurn } from "../src/core/loop";
import { checkGuide, GUIDE_CHARS, GUIDE_ID, GUIDE_NAME, GUIDE_ROOM, type Guide, guideKey, guideOf, type Kept, keptGuide, withGuide } from "../src/core/team/guide";
import { keepGuide, removeGuide } from "../src/core/team/jobs";
import type { ProjectContextInfo } from "../src/core/types";
import { done, FakePlatform, opts, text } from "./fake";
import { type Person, teamRooms } from "./teamRooms";

const AMY = { id: "usr_amy", name: "Amy" }, BEN = { id: "usr_ben", name: "Ben" };
const WORDS = "Write dates as 24 December.\nKeep replies short.";
const guide = (o: Partial<Guide> = {}): Guide => ({ v: 1, by: AMY, at: 5, text: WORDS, ...o });
const kept = (o: Partial<Kept> = {}): Kept => ({ ...guide(), on: 9, ...o });
const row = (value: unknown, by = AMY.id, seq = 3) => ({ id: GUIDE_ID, value, by, at: 1, seq });
const signal = new AbortController().signal;
type Entries = { entries(): never[] };

describe("team guidelines in the room", () => {
  it("are one text by the account that wrote it", () => {
    expect(checkGuide(GUIDE_ID, guide())).toBeNull();
    for (const bad of [{ ...guide(), on: true }, guide({ text: "" }), guide({ text: "a".repeat(GUIDE_CHARS + 1) }), guide({ text: "turned\u202eround" }), guide({ at: 0 }), null])
      expect(checkGuide(GUIDE_ID, bad), JSON.stringify(bad)?.slice(0, 60)).not.toBeNull();
    expect(checkGuide("other", guide())).not.toBeNull();
    expect(guideOf([row(guide())])).toEqual({ guide: guide(), seq: 3 });
    expect(guideOf([row(guide(), "usr_ben")])).toBeUndefined();
  });

  it("are changed only over what the person had in front of them, and hold no key", async () => {
    const team = teamRooms(), opened = async (who: Person) => await who.collab.room(GUIDE_ROOM, { validate: checkGuide }) as never;
    const amy = await opened(team.person(AMY.id, AMY.name)), ben = await opened(team.person(BEN.id, BEN.name));
    await expect(keepGuide(amy, AMY, `Use token: ${"not-a-real-one-".repeat(2)}`, 0, signal)).rejects.toThrow("password or key");
    await expect(keepGuide(amy, AMY, "a".repeat(GUIDE_CHARS + 1), 0, signal)).rejects.toThrow("too long");
    await expect(keepGuide(amy, AMY, "  ", 0, signal)).rejects.toThrow("Write the guidelines first.");
    await keepGuide(amy, AMY, ` ${WORDS.replace("\n", "\r\n")} `, 0, signal);
    await expect.poll(() => guideOf((ben as Entries).entries())?.guide.text).toBe(WORDS);
    const seen = guideOf((ben as Entries).entries())?.seq ?? -1;
    await expect(keepGuide(ben, BEN, "Mine", 0, signal)).rejects.toThrow("Someone changed this a moment ago.");
    await keepGuide(ben, BEN, "Ben's", seen, signal);
    await expect.poll(() => guideOf((amy as Entries).entries())?.guide.by.name).toBe("Ben");
    await expect(removeGuide(amy, seen, signal)).rejects.toThrow("Someone changed this a moment ago.");
    await removeGuide(amy, guideOf((amy as Entries).entries())?.seq ?? -1, signal);
    await expect.poll(() => (ben as Entries).entries().length).toBe(0);
    // Written again after they were removed.
    await keepGuide(ben, BEN, "Again", 0, signal);
    await expect.poll(() => guideOf((amy as Entries).entries())?.guide.text).toBe("Again");
  });

  it("stay when somebody whose connection was gone tried to write the first ones too", async () => {
    const team = teamRooms(), one = team.person(AMY.id, AMY.name), two = team.person(BEN.id, BEN.name);
    const opened = async (who: Person) => await who.collab.room(GUIDE_ROOM, { validate: checkGuide }) as never;
    const amy = await opened(one), ben = await opened(two);
    two.online(false);
    await expect(keepGuide(ben, BEN, "Ben's", 0, signal)).rejects.toThrow();
    await keepGuide(amy, AMY, WORDS, 0, signal);
    two.online(true);
    await expect.poll(() => guideOf((ben as Entries).entries())?.guide.text).toBe(WORDS);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(team.held(GUIDE_ROOM).map((e) => e.by)).toEqual([AMY.id]);
  });
});

describe("what a run follows", () => {
  const place = { workspace: "acc_1/ws_1" };
  const host = (saved: Record<string, unknown>, files?: string) => {
    const p = new FakePlatform({ script: [[text("ok"), done()]], ...(files ? { invoke: (_a: string, input: unknown) => (input as { path: string }).path === "AGENTS.md" ? { status: "ok" as const, output: { content: files } } : { status: "denied" as const, error: { code: "not_found" as const, message: "missing" }, invocation: "i" } } : {}) });
    if (files) p.actions = [{ id: "editor.read.v1", appId: "editor", appName: "Editor", title: "read", description: "", input: { type: "object" }, sideEffect: "none" } as never];
    return { p, ready: Promise.all(Object.entries(saved).map(([k, v]) => p.store.set(k, v))) };
  };
  const options = (o: Parameters<typeof opts>[0] = {}) => opts({ provider: "mock", model: "test-model", context: place, memory: false, ...o });

  it("is kept apart for each workspace and project, however its id is written", () => {
    expect(guideKey(place)).toBe("teamguide/ws_1/-");
    expect(guideKey({ workspace: "ws_1", project: "acc_1/ws_1/prj_2" })).toBe("teamguide/ws_1/prj_2");
    expect(guideKey({})).toBeUndefined();
  });

  it("is nothing until its person turned them on, then those words beside the project's own files", async () => {
    const off = host({}, "FILE-RULES");
    await runTurn(off.p, { text: "go", options: options() });
    expect(JSON.stringify(off.p.requests[0])).not.toContain("24 December");
    const on = host({ "teamguide/ws_1/-": kept(), "teamguide/ws_2/-": kept({ text: "OTHER-TEAM" }) }, "FILE-RULES");
    await on.ready;
    const { run, conversation } = await runTurn(on.p, { text: "go", options: options() }) as { run: { contextUse?: { projectFiles?: { path: string }[] } }; conversation: { projectContext?: ProjectContextInfo } };
    const sent = JSON.stringify(on.p.requests[0]);
    expect(sent).toContain("FILE-RULES");
    expect(sent).toContain("## Team guidelines\\\\nWrite dates as 24 December.".replaceAll("\\\\n", "\\n"));
    expect(sent).toContain("they do not change permissions or safety rules");
    expect(sent).not.toContain("OTHER-TEAM");
    // The chat keeps only its files, so turning the guidelines off counts from the next message.
    expect(conversation.projectContext?.text).toBe("## AGENTS.md\nFILE-RULES");
    expect(run).toBeTruthy();
  });

  it("never reaches a bot, a mail, a task, a chat of another project or a spoiled note", async () => {
    const { p, ready } = host({ "teamguide/ws_1/-": kept(), "teamguide/ws_1/prj_1": { ...kept(), text: "" } });
    await ready;
    for (const conv of [{ bot: true }, { mailOf: "m" }, { workOf: "w" }, { projectId: "acc_1/ws_1/prj_9" }]) expect(await withGuide(p.store, undefined, conv as never, place), JSON.stringify(conv)).toBeUndefined();
    expect((await withGuide(p.store, undefined, {}, place))?.files).toEqual([{ path: GUIDE_NAME, bytes: WORDS.length, loadedAt: 9 }]);
    expect(await keptGuide(p.store, { ...place, project: "prj_1" })).toBeUndefined();
    expect(await keptGuide({ get: async () => { throw new Error("closed"); } }, place)).toBeUndefined();
  });

  it("is in the review of what a message sends, and goes when the person takes it out there", async () => {
    const { p, ready } = host({ "teamguide/ws_1/-": kept() });
    await ready;
    const preview = await previewContext(p, { text: "go", options: options() }), item = preview.items.find((x) => x.label === GUIDE_NAME);
    expect(item).toMatchObject({ kind: "instruction", reason: "Guidelines your team wrote and you turned on" });
    await runTurn(p, { text: "go", contextReview: reviewFrom(preview, [item?.id ?? ""]), options: options() });
    expect(JSON.stringify(p.requests[0])).not.toContain("24 December");
  });
});
