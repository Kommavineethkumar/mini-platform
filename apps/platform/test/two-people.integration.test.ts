// The team actions for people in one project, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
// What Ben does in Mini's own window is done here the way the shell does it: the same rooms, titles and entries.
import { expect, it } from "vitest";
import { entryValue } from "@mini/types/discussionIndex";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { shelfValue } from "@mini/types/teamShelf";
import { team } from "../../../tools/e2e/two-people";

const APP = "dev.mini.canvas", KEY = "board_1", ID = discussionEntryId(APP, KEY);
type T = Awaited<ReturnType<typeof team>>;
type Person = ReturnType<T["of"]>;

/** Mini's own rooms and the Portal, as this person's shell asks for them. */
function shell(t: T, p: Person) {
  const portal = (method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/orgs/${t.org}/${path}`, body);
  const ops = (room: string, value: Record<string, unknown>) => p.call("POST", `/collab/project/${t.project}/${room}/ops?account=${p.account}&org=${t.org}&app_id=core`, { session: `s-${p.name}`, ops: [{ op: "set", id: ID, value }] });
  return {
    portal,
    keep: (note: string) => ops("shelf", shelfValue({ id: ID, app: APP, key: KEY, title: "Launch board", by: { id: p.id, name: p.name }, at: Date.now(), pos: 0, note, seq: 0 })),
    say: async (body: string) => {
      const { conversation: c } = await portal("POST", "conversations", { kind: "channel", title: discussionTitle(APP, KEY), open: true, scope: { kind: "project", id: t.project } });
      const { message: m } = await portal("POST", `conversations/${c.id}/messages`, { body, clientId: `t-${Math.random()}` });
      await ops("items", entryValue({ id: ID, app: APP, key: KEY, title: "Launch board", conversation: c.id, count: m.seq, lastSeq: m.seq, lastAt: m.at, last: { id: p.id, name: p.name }, seq: 0 }));
    },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent sees what the team keeps and discusses, reads only what its person joined, and asks before it joins", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const mini = shell(t, ben);
    await mini.keep("Read this first");
    await mini.say("Who can finish the **top row**?");

    const seen = await asha.asAgent("Claude", "platform.team.items.v1");
    expect(seen).toMatchObject({ status: "ok", output: { place: { kind: "project", name: "Launch" }, total: 1, untrusted: { source: "your team" } } });
    expect(seen.output.items).toEqual([expect.objectContaining({ app: APP, key: KEY, title: "Launch board", shelf: expect.objectContaining({ keptBy: "Ben", note: "Read this first" }), discussion: expect.objectContaining({ messages: 1, lastBy: "Ben", resolved: false }) })]);

    // Asha never opened it: reading says so and changes nothing, and joining is hers to allow.
    const item = { app: APP, key: KEY };
    await expect(asha.asAgent("Claude", "platform.team.discussion.read.v1", item)).rejects.toThrow(/Asha has not opened this discussion yet/);
    const members = async () => (await mini.portal("GET", "conversations?kind=channel")).conversations[0].members.length;
    expect(await members()).toBe(1);
    const ask = await asha.asAgent("Claude", "platform.team.discussion.join.v1", item);
    expect(ask).toMatchObject({ status: "pending", request: expect.any(String) });
    expect(await members(), "nothing happens until she says yes").toBe(1);
    await asha.call("POST", `/requests/${ask.request}/decide`, { decision: "allow_once" });
    expect(await asha.asAgent("Claude", "platform.team.discussion.join.v1", item)).toMatchObject({ status: "ok", output: { joined: true } });
    expect(await members()).toBe(2);
    const read = await asha.asAgent("Claude", "platform.team.discussion.read.v1", item);
    expect(read.output.messages).toEqual([expect.objectContaining({ seq: 1, from: "Ben", text: "Who can finish the **top row**?" })]);

    // Vic looks and sees the same list, and cannot read what nobody brought him into.
    expect((await vic.asAgent("Claude", "platform.team.items.v1")).output.total).toBe(1);
    await expect(vic.action("platform.team.discussion.join.v1", item)).rejects.toThrow(/may look here but not join discussions/);
  } finally { await t.end(); }
}, 120_000);
