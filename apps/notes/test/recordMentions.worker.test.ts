// Which records of a team's own apps the notes mention, through the worker: for Mini's window and nobody else.
import { mentionEntry, mentionsIn, parseMentions } from "@mini/types/recordMentions";
import { describe, expect, it } from "vitest";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const APP = "local.desk", KEY = "record:requests:r1", LINK = `mini://open?app=${APP}&item=${encodeURIComponent(KEY)}&ws=ws_1`, AT = { app: APP, key: KEY, workspace: "ws_1" };
type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const as = (ctx: Ctx, actor: unknown, task?: string) => ({ ...ctx, actor, ...(task ? { task } : {}) } as Ctx);
const create = async (ctx: Ctx, text: string) => (await worker["notes.create.v1"]({ text } as never, ctx)).note;
/** The answer, which the window must be able to take as it is. */
async function ask(ctx: Ctx, team?: { value: unknown }[]) {
  const out = await worker["notes.record.mentions.v1"](team ? { team } : {}, ctx);
  expect(parseMentions(JSON.parse(JSON.stringify(out)))).toEqual(out.notes);
  return out.notes;
}
const TEAM = "collab/v1/t/w:acct/acct/org/ws_1/notes", note = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 5, ...over });
const inTeam = () => {
  const f = fakeCtx();
  Object.assign(f.ctx.context, { account: "acct", org: "acct/org", workspace: "ws_1" });
  return f;
};

describe("a mention", () => {
  it("is a link to a record anywhere in the text, once, and not in code", () => {
    const text = `# Plan\nAsk [Acme](${LINK}), then ([again](${LINK})).\n${LINK.replace("r1", "r2")}\n- [x] [Third](${LINK.replace("r1", "r3")}), done`;
    expect(mentionsIn(text).map((r) => r.key)).toEqual([KEY, "record:requests:r2", "record:requests:r3"]);
    expect(mentionsIn(text)[0]).toEqual(AT);
    for (const none of [`\`${LINK}\``, `\`\`[a](${LINK})\`\``, `\`\`\`\n${LINK}\n\`\`\``, `~~~\n${LINK}`, "[t](mini://open?app=dev.mini.teamboard&item=task%3At1&ws=ws_1)", `x${LINK}`, `${LINK}#more`, "mini://open?app=local.desk"]) expect(mentionsIn(none), none).toEqual([]);
  });
  it("goes from the window to the worker with the note's name, and without what else it says", () => {
    const e = mentionEntry("n1", note("n1", `\n# Visit\n\n\`\`\`\ncode\n\`\`\`\nSecret plan\nwith [Acme](${LINK}).`)) as { value: Note };
    expect(e.value.text).toBe(`# Visit\n\n${LINK}`);
    expect(mentionEntry("n1", note("n1", "Nothing"))).toBeNull();
    for (const bad of [null, 1, {}, { text: 4 }]) expect(mentionEntry("n1", bad)).toBeNull();
  });
});

describe("notes.record.mentions.v1", () => {
  it("names the notes that mention records, newest first, without the Trash and without their text", async () => {
    const { ctx } = fakeCtx();
    const a = await create(ctx, `Visit to Acme\nWe met [Acme](${LINK}) today.`);
    await create(ctx, "Shopping");
    const old = await create(ctx, `Old\n${LINK}`);
    await worker["notes.delete.v1"]({ id: old.id }, ctx);
    expect(await ask(ctx)).toEqual([{ key: `mine:${a.id}`, title: "Visit to Acme", updatedAt: a.updatedAt, records: [AT] }]);
  });
  it("answers Mini's window alone, and reads nothing for anyone else", async () => {
    const { ctx, calls } = inTeam();
    await create(ctx, `Visit\n${LINK}`);
    calls.length = 0;
    for (const c of [as(ctx, { kind: "app", appId: APP }), as(ctx, { kind: "app", appId: "dev.mini.agent" }), as(ctx, { kind: "agent" }), as(ctx, { kind: "external" }), as(ctx, undefined), as(ctx, { kind: "user" }, "run_1")])
      await expect(worker["notes.record.mentions.v1"]({}, c)).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).toEqual([]);
  });
  it("adds the team's notes: those the window just read, else this device's copy, and none once access was taken away", async () => {
    const f = inTeam();
    f.store.set(`${TEAM}/e/n_old`, { value: note("n_old", `Kept\n${LINK}`), seq: 1 });
    expect(await ask(f.ctx)).toEqual([{ key: "n_old", title: "Kept", updatedAt: 5, team: true, records: [AT] }]);
    const live = [mentionEntry("n_new", note("n_new", `Now\n${LINK}`, { updatedAt: 9 })), mentionEntry("n_bin", note("n_bin", `Gone\n${LINK}`, { trashedAt: 3 })), { value: { id: "x", text: LINK } }, { value: null }].flatMap((e) => e ?? []);
    expect((await ask(f.ctx, live)).map((n) => n.key)).toEqual(["n_new"]);
    expect(await ask(f.ctx, [])).toEqual([]);
    f.store.set(`${TEAM}/access-removed`, true);
    expect(await ask(f.ctx)).toEqual([]);
  });
  it("takes no team's notes in a workspace that is only on this device", async () => {
    const { ctx } = fakeCtx();
    expect(await ask(ctx, [{ value: note("n", LINK) }])).toEqual([]);
  });
});
