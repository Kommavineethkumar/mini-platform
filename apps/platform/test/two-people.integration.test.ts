// The team actions for people in one project, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
// What Ben does in Mini's own window is done here the way the shell does it: the same rooms, titles and entries.
import { expect, it } from "vitest";
import { aboutValue } from "@mini/types/aboutPeople";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { entryValue } from "@mini/types/discussionIndex";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { itemLink } from "@mini/types/itemLink";
import { activityId } from "@mini/types/teamActivity";
import { shelfValue } from "@mini/types/teamShelf";
import { backId, backValue, dayAfter } from "@mini/types/teamStatus";
import { explained, findWords, parseWord, wordValue } from "@mini/types/teamWords";
import { askValue } from "@mini/types/whoToAsk";
import { team } from "../../../tools/e2e/two-people";

const APP = "dev.mini.canvas", KEY = "board_1", ID = discussionEntryId(APP, KEY);
type T = Awaited<ReturnType<typeof team>>;
type Person = ReturnType<T["of"]>;

/** An agent asks for what teammates will see, and the person allows it once: the card they read, and what came of it. */
const allowed = async (p: Person, action: string, input: Record<string, unknown> = {}) => {
  const { request } = await p.asAgent("Claude", action, input), card = (await p.call("GET", "/requests")).find((r: { id: string }) => r.id === request).detail.card;
  await p.call("POST", `/requests/${request}/decide`, { decision: "allow_once" });
  return { card, done: await p.asAgent("Claude", action, input).catch((e: Error) => ({ status: "failed", why: e.message })) };
};

/** Mini's own rooms and the Portal, as this person's shell asks for them. */
function shell(t: T, p: Person) {
  const portal = (method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/orgs/${t.org}/${path}`, body);
  const ops = (room: string, value: Record<string, unknown>) => p.call("POST", `/collab/project/${t.project}/${room}/ops?account=${p.account}&org=${t.org}&app_id=core`, { session: `s-${p.name}`, ops: [{ op: "set", id: ID, value }] });
  return {
    portal,
    keep: (note: string) => ops("shelf", shelfValue({ id: ID, app: APP, key: KEY, title: "Launch board", by: { id: p.id, name: p.name }, at: Date.now(), pos: 0, note, seq: 0 })),
    /** What an app told Mini that this person did, as ui/shell/src/state/teamActivity.ts writes it. */
    did: (words: string) => p.call("POST", `/collab/project/${t.project}/activity/ops?account=${p.account}&org=${t.org}&app_id=core`, { session: `s-${p.name}`, ops: [{ op: "set", id: activityId(APP, KEY, p.id), value: { v: 1, app: APP, key: KEY, title: "Launch board", by: p.id, byName: p.name, did: [words, "put it on the team shelf"] } }] }),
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

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent answers, keeps and hands over for its person: each is asked first, and the teammate sees whose agent it was", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const mini = shell(t, ben), item = { app: APP, key: KEY, title: "Launch board" };
    await mini.say("Who can finish the top row?");
    const room = async (name: string) => (await ben.call("GET", `/collab/project/${t.project}/${name}?account=${ben.account}&org=${t.org}&app_id=core`));
    const messages = async () => { const c = (await mini.portal("GET", "conversations?kind=channel")).conversations[0]; return (await mini.portal("GET", `conversations/${c.id}/messages`)).messages; };
    /** Claude asks, its person says yes to the card they see, and Claude asks again, as an agent does. */
    const allowed = async (action: string, input: Record<string, unknown>, who = asha) => {
      const ask = await who.asAgent("Claude", action, input);
      expect(ask).toMatchObject({ status: "pending", request: expect.any(String) });
      const request = (await who.call("GET", "/requests")).find((r: { id: string }) => r.id === ask.request);
      await who.call("POST", `/requests/${ask.request}/decide`, { decision: "allow_once" });
      return { card: request.detail.card, done: await who.asAgent("Claude", action, input) };
    };

    const said = await allowed("platform.team.discussion.reply.v1", { ...item, text: "I can. @Ben, by Friday?", mention: ["Ben"] });
    expect(said.card).toMatchObject({ kind: "other", what: { text: "Comment on a team item: 'Launch board'" }, preview: { text: "I can. @Ben, by Friday?" }, undo: { state: "partly" } });
    expect(said.done).toMatchObject({ status: "ok", output: { sent: true, seq: 2 } });
    // The host names the writer: the agent, as the app that carried it is Mini's own (`writer_stamp` in crates/mini-host/src/portal.rs).
    expect((await messages()).at(-1)).toMatchObject({ from: `user:${asha.id}`, body: `I can. @{user:${ben.id}}, by Friday?`, via: "Claude" });
    expect((await mini.portal("GET", "notifications")).notifications.length, "Ben is told he was mentioned").toBeGreaterThan(0);

    // Asha is in the discussion now. Her agent puts its own words right, and answers Ben's comment and not only the talk.
    const beside = { app: APP, key: KEY, to: "Launch board" };
    const right = await allowed("platform.team.message.correct.v1", { ...beside, seq: 2, was: "I can. @Ben, by Friday?", text: "I can. @Ben, by Monday?" });
    expect(right).toMatchObject({ card: { preview: { text: "Instead of “I can. @Ben, by Friday?”:\nI can. @Ben, by Monday?" } }, done: { status: "ok", output: { changed: true, seq: 2 } } });
    expect(JSON.stringify(right.card)).toMatch(/Launch board/);
    const answered = await allowed("platform.team.discussion.reply.v1", { ...item, text: "Asha can", replyTo: 1, answering: "Who can finish the top row?" });
    expect(answered).toMatchObject({ card: { preview: { text: "Answers “Who can finish the top row?”:\nAsha can" } }, done: { status: "ok", output: { sent: true, seq: 3 } } });
    const talk = await messages();
    expect(talk[1]).toMatchObject({ body: `I can. @{user:${ben.id}}, by Monday?`, edited: expect.anything() });
    expect(talk[2]).toMatchObject({ body: "Asha can", replyTo: talk[0].id, via: "Claude" });
    expect((await allowed("platform.team.message.takeback.v1", { ...beside, seq: 3, was: "Asha can" })).done).toMatchObject({ output: { changed: true } });
    expect((await messages())[2].body).not.toMatch(/Asha can/);

    const kept = await allowed("platform.team.shelf.keep.v1", { ...item, note: "For Friday" });
    expect(kept).toMatchObject({ card: { what: { text: "Keep an item on the team shelf: 'Launch board'" }, preview: { text: "For Friday" }, undo: { state: "undoable" } }, done: { output: { kept: true } } });
    expect((await room("shelf")).entries[ID].value).toMatchObject({ title: "Launch board", byName: "Asha", via: "Claude", note: "For Friday" });

    const handed = await allowed("platform.team.item.handover.v1", { ...item, to: "Ben", note: "The top row is left" });
    expect(handed.card).toMatchObject({ what: { text: "Hand over a team item: 'Launch board'" }, where: { text: expect.stringContaining("Ben") }, preview: { text: "The top row is left" } });
    expect(handed.done).toMatchObject({ output: { to: "Ben", told: true } });
    expect((await room("items")).entries[ID].value).toMatchObject({ count: 4, with: { to: ben.id, byName: "Asha", via: "Claude" } });

    // Ben's own agent sees it is his, and from whom.
    const his = await ben.asAgent("Claude", "platform.team.items.v1", { show: "with_me" });
    expect(his.output.items).toEqual([expect.objectContaining({ key: KEY, discussion: expect.objectContaining({ with: expect.objectContaining({ to: "You", from: "Asha", via: "Claude", me: true }) }) })]);

    // Ben's agent says he is done: Asha reads what he did, and it is with nobody.
    const finished = await allowed("platform.team.item.done.v1", { ...item, note: "The top row is done" }, ben);
    expect(finished.card).toMatchObject({ what: { text: "Mark a team item as done: 'Launch board'" }, preview: { text: "The top row is done" }, undo: { state: "partly" } });
    expect(finished.done).toMatchObject({ output: { changed: true } });
    expect((await messages()).at(-1)).toMatchObject({ from: `user:${ben.id}`, body: "The top row is done" });
    expect((await room("items")).entries[ID].value).not.toHaveProperty("with");
    // What Ben said there is marked as decided by Asha's agent, and what they agreed on the phone is written and marked in one go.
    const agreed = await allowed("platform.team.discussion.decide.v1", { ...item, seq: 5, text: "The top row is done" });
    expect(agreed).toMatchObject({ card: { what: { text: "Note a decision on a team item: 'Launch board'" }, preview: { text: "The top row is done" } }, done: { output: { changed: true, seq: 5 } } });
    expect((await allowed("platform.team.discussion.decide.v1", { ...item, text: "Release on Friday" })).done).toMatchObject({ output: { changed: true, seq: 6 } });
    const lines = async (p: typeof ben) => (await p.asAgent("Claude", "platform.team.items.v1", { show: "decisions" })).output.items[0]?.decided.map((d: Record<string, unknown>) => [d.text, d.decidedBy, d.via]);
    expect(await lines(ben)).toEqual([["Release on Friday", "Asha", "Claude"], ["The top row is done", "Asha", "Claude"]]);
    const off = await allowed("platform.team.discussion.undecide.v1", { ...item, seq: 5, text: "The top row is done" }, ben);
    expect(off).toMatchObject({ card: { what: { text: "Take a decision off: 'Launch board'" }, preview: { text: "The top row is done" } }, done: { output: { changed: true } } });
    expect(await lines(vic), "a viewer sees what was decided too").toEqual([["Release on Friday", "Asha", "Claude"]]);
    await expect(vic.action("platform.team.discussion.undecide.v1", { ...item, seq: 6, text: "Release on Friday" })).rejects.toThrow(/Vic may look here but not change it/);
    // Plans change: the new decision takes the old one's place, and the card shows both.
    const changed = await allowed("platform.team.discussion.decide.v1", { ...item, text: "Release on Monday", was: "Release on Friday" });
    expect(changed).toMatchObject({ card: { preview: { text: "Instead of “Release on Friday”:\nRelease on Monday" } }, done: { output: { changed: true, seq: 7 } } });
    expect((await ben.asAgent("Claude", "platform.team.items.v1", { show: "decisions" })).output.items[0].decided).toEqual([expect.objectContaining({ text: "Release on Monday", before: expect.objectContaining({ text: "Release on Friday", decidedBy: "Asha", seq: 6 }) })]);
    // And Asha's closes it, for both, with its name on it.
    const closed = await allowed("platform.team.discussion.resolve.v1", item);
    expect(closed).toMatchObject({ card: { what: { text: "Resolve a discussion: 'Launch board'" } }, done: { output: { changed: true } } });
    expect((await room("items")).entries[ID].value).toMatchObject({ count: 7, decided: [{ seq: 7, via: "Claude", was: { seq: 6 } }], resolved: { by: asha.id, byName: "Asha", via: "Claude" } });

    // Vic may only look, and what an agent calls by another title is nobody's yes.
    await expect(vic.action("platform.team.discussion.reply.v1", { ...item, text: "Hi" })).rejects.toThrow(/Vic may look here but not write/);
    await expect(vic.action("platform.team.shelf.remove.v1", item)).rejects.toThrow(/may look at this shelf but not change it/);
    await expect(asha.action("platform.team.shelf.remove.v1", { ...item, title: "Old notes" })).rejects.toThrow(/is called “Launch board” here/);
    expect(await asha.action("platform.team.shelf.remove.v1", item)).toMatchObject({ removed: true });
    expect((await room("shelf")).entries[ID]?.tomb ?? true).toBe(true);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("“hand this to Ben” means what is on her screen, though nobody shared it before", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const agent = async (p: Person, input: unknown) => (await p.asAgent("Claude", "platform.team.items.v1", input)).output;
    expect((await agent(asha, { show: "on_screen" })).note).toMatch(/has not said what it shows/);
    // Mini's window tells the host, as ui/shell/src/state/remoteSync.ts does.
    const here = { account: asha.account, org: t.org, workspace: asha.context.workspace };
    await asha.call("PUT", "/remote/shell-state", { activeAppId: APP, focusedItemId: "p1", openViews: [], activities: [], statusItems: [], presenting: false, shared: [
      { app: APP, view: "main", key: KEY, title: "Launch board", front: true, ...here, project: t.project }, { app: APP, view: "main", key: "elsewhere", title: "Other project", ...here, project: "prj_other" },
    ] });
    const { items: [it0], total } = await agent(asha, { show: "on_screen" });
    expect([total, it0]).toEqual([1, { app: APP, key: KEY, title: "Launch board", front: true, link: expect.stringContaining("mini://open?") }]);
    expect((await agent(asha, {})).total, "looking shares nothing").toBe(0);
    expect((await agent(ben, { show: "on_screen" })).items, "what is on her screen is told to her own agents only").toEqual([]);
    const input = { app: it0.app, key: it0.key, title: it0.title, to: "Ben" };
    const ask = await asha.asAgent("Claude", "platform.team.item.handover.v1", input);
    await asha.call("POST", `/requests/${ask.request}/decide`, { decision: "allow_once" });
    expect((await asha.asAgent("Claude", "platform.team.item.handover.v1", input)).output).toMatchObject({ to: "Ben", told: true });
    expect((await agent(ben, { show: "with_me" })).items).toEqual([expect.objectContaining({ key: KEY, title: "Launch board" })]);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent says what the team did while its person was away, with where each thing is from", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const mini = shell(t, ben), hers = shell(t, asha);
    const board = (p: Person, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const mine = (await board(asha, "POST", `projects/${t.project}/tasks`, { title: "Asha's own" })).task;
    await hers.say("I left the top row");
    const away = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 20));

    await mini.keep("Read this first");
    await mini.say(`@{user:${asha.id}} the top row is done`);
    await mini.did("added 3 shapes");
    const task = (await board(ben, "POST", `projects/${t.project}/tasks`, { title: "Write the notes", assignee: `user:${asha.id}` })).task;
    const doing = (await board(ben, "GET", `projects/${t.project}/board`)).board.columns[1];
    await board(ben, "POST", `tasks/${task.id}/move`, { column: doing.id });
    await board(ben, "POST", `tasks/${mine.id}/comments`, { body: "Nice" });
    await board(asha, "PATCH", `tasks/${mine.id}`, { notes: "Her own change" });

    const read = async () => (await hers.portal("GET", "conversations?kind=channel")).conversations.map((c: { unread: unknown }) => c.unread);
    const before = await read();
    const r = await asha.asAgent("Claude", "platform.team.recap.v1", { since: away });
    expect(r.status).toBe("ok");
    expect(r.output).toMatchObject({ place: { name: "Launch" }, gaps: [], untrusted: { source: "your team" } });
    expect(r.output.discussions).toEqual([expect.objectContaining({ app: APP, key: KEY, title: "Launch board", messages: [expect.objectContaining({ from: "Ben", text: "@Asha the top row is done" })] })]);
    expect(r.output.shelf).toEqual([expect.objectContaining({ key: KEY, keptBy: "Ben", note: "Read this first" })]);
    expect(r.output.changes).toEqual([expect.objectContaining({ key: KEY, title: "Launch board", link: expect.stringContaining("mini://open?"), did: [expect.objectContaining({ who: "Ben", what: "added 3 shapes" })] })]);
    expect((await asha.asAgent("Claude", "platform.team.item.v1", { app: APP, key: KEY })).output.changed).toEqual([expect.objectContaining({ who: "Ben", what: "added 3 shapes and put it on the team shelf" })]);
    const did = Object.fromEntries(r.output.tasks.map((x: { title: string; did: { who: string; what: string }[] }) => [x.title, x.did.map((d) => `${d.who} ${d.what}`)]));
    expect(did).toEqual({ "Write the notes": ["Ben added it", "Ben gave it to you", `Ben moved it from To do to ${doing.name}`], "Asha's own": ["Ben commented on it"] });
    expect(r.output.forYou).toEqual([expect.objectContaining({ who: "Ben", what: "assigned you", title: "Write the notes", taskId: task.id, read: false })]);
    expect(await read(), "her read mark stays where it was").toEqual(before);

    // Vic was never in the discussion: he hears that Ben wrote, not what.
    const v = (await vic.asAgent("Claude", "platform.team.recap.v1", { since: away })).output;
    expect(v.discussions).toEqual([expect.objectContaining({ key: KEY, lastBy: "Ben", notOpened: true })]);
    expect(JSON.stringify(v)).not.toContain("top row is done");
    // Ben's own doings are not news to him, except what Asha did.
    const b = (await ben.asAgent("Claude", "platform.team.recap.v1", { since: away })).output;
    expect(b.changes).toEqual([]);
    expect([b.shelf, b.discussions, b.tasks.map((x: { title: string }) => x.title)]).toEqual([[], [], ["Asha's own"]]);
    // By person: Asha asks what Ben did, Ben what he did himself, and Asha what she did.
    const by = async (p: Person, person: string) => (await p.asAgent("Claude", "platform.team.recap.v1", { since: away, person })).output;
    const his = await by(asha, "Ben"), own = await by(ben, "me"), hersOwn = await by(asha, "me");
    expect([his.person, own.person]).toEqual(["Ben", "You"]);
    for (const x of [his, own]) expect([x.shelf.length, x.tasks.map((t: { title: string }) => t.title).sort()]).toEqual([1, ["Asha's own", "Write the notes"]]);
    expect(own.discussions[0].messages.at(-1).mine).toBe(true);
    expect([hersOwn.shelf, hersOwn.discussions, hersOwn.tasks.map((t: { title: string }) => t.title)]).toEqual([[], [], ["Asha's own"]]);
    expect((await asha.asAgent("Claude", "platform.team.items.v1", { person: "Ben" })).output.items).toHaveLength(1);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent finds where the team decided something, and says what it could not search", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const mini = shell(t, ben), hers = shell(t, asha);
    await mini.keep("The plan for the Friday release");
    await mini.say("Should the release wait for Monday?");
    await hers.say(`No, @{user:${ben.id}}: we RELEASE on Friday`);
    await ben.call("POST", `/portal/${ben.account}/projects/${t.project}/tasks`, { title: "Release notes", notes: "Out on Friday" });
    // Ben marks what Asha said as decided, as the menu on a comment does (ui/shell/src/state/itemThread.ts).
    const { entries } = await ben.call("GET", `/collab/project/${t.project}/items?account=${ben.account}&org=${t.org}&app_id=core`);
    const chat = (await mini.portal("GET", "conversations?kind=channel")).conversations[0], m = (await mini.portal("GET", `conversations/${chat.id}/messages`)).messages.at(-1);
    await ben.call("POST", `/collab/project/${t.project}/items/ops?account=${ben.account}&org=${t.org}&app_id=core`, { session: "s-Ben", ops: [{ op: "set", id: ID, value: { ...entries[ID].value, decided: [{ id: m.id, seq: m.seq, text: "No, @Ben: we RELEASE on Friday", by: ben.id, byName: "Ben", at: Date.now() }] } }] });

    const find = async (p: Person, input: Record<string, unknown>) => { const r = await p.asAgent("Claude", "platform.team.search.v1", input); expect(r.status).toBe("ok"); return r.output; };
    const unread = async () => (await mini.portal("GET", "conversations?kind=channel")).conversations.map((c: { unread: unknown }) => c.unread);
    const before = await unread(), r = await find(ben, { query: "friday release" });
    const item = { app: APP, key: KEY, title: "Launch board", link: expect.stringContaining("mini://open?") };
    expect(r).toMatchObject({ place: { name: "Launch" }, gaps: [], untrusted: { source: "your team" } });
    expect(r.decisions).toEqual([{ text: "No, @Ben: we RELEASE on Friday", decidedBy: "You", at: expect.any(String), seq: 2, item }]);
    expect(r.messages).toEqual([{ text: "No, @Ben: we RELEASE on Friday", from: "Asha", at: expect.any(String), seq: 2, decided: true, item }]);
    expect(r.items.map((i: { key: string }) => i.key), "by its shelf note").toEqual([KEY]);
    expect(r.tasks).toEqual([expect.objectContaining({ title: "Release notes", notes: "Out on Friday" })]);
    expect(await unread(), "searching marks nothing as read").toEqual(before);
    // The same in Mini's launcher, as the person: a row for each, opened by its link.
    const rows = (await asha.action("platform.team.screen.v1", { query: "friday release" })).sections;
    expect(rows.map((s: { title: string; items: { title: string }[] }) => [s.title, s.items.map((i) => i.title)])).toEqual([["Decided", ["No, @Ben: we RELEASE on Friday"]], ["Items", ["Launch board"]], ["Tasks", ["Release notes"]]]);
    // What one person said: the message, and not who else did what.
    const said = await find(asha, { query: "release", person: "Ben" });
    expect([said.messages.map((x: { from: string }) => x.from), said.items, said.tasks]).toEqual([["Ben"], [], []]);
    expect((await find(asha, { query: "nobody wrote this" })).note).toMatch(/Try fewer/);
    // Vic was never in the discussion: he is told that it was not searched, and none of its messages.
    const v = await find(vic, { query: "release" });
    expect([v.messages, v.gaps]).toEqual([[], [expect.stringMatching(/never opened by Vic.*“Launch board”/)]]);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent says who is here now and what they show, and that someone left", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    /** What this person's window tells of itself, as ui/shell/src/state/peopleHere.ts sends it. */
    const beat = (p: Person, live?: Record<string, unknown>) => p.call("POST", `/collab/project/${t.project}/people/presence?account=${p.account}&org=${t.org}&app_id=core`, { session: `s-${p.name}`, ...(live ? { live: { v: 1, since: Date.now(), ...live } } : { bye: true }) });
    const ask = async (p: Person) => {
      const r = await p.asAgent("Claude", "platform.team.people.v1");
      expect(r.status).toBe("ok");
      return Object.fromEntries(r.output.people.map(({ name, ...rest }: { name: string }) => [name, rest]));
    };
    const until = async (p: Person, ok: (r: Record<string, { here?: boolean }>) => boolean) => {
      for (let i = 0; i < 50; i++) { const r = await ask(p); if (ok(r)) return r; await new Promise((x) => setTimeout(x, 100)); }
      throw new Error(`never: ${JSON.stringify(await ask(p))}`);
    };

    await beat(ben, { app: APP, view: "main", key: KEY, title: "Launch board" });
    await beat(vic, {});
    const seen = await until(asha, (r) => !!r.Ben?.here && !!r.Vic?.here);
    expect(seen.Ben).toMatchObject({ here: true, app: APP, item: { app: APP, key: KEY, title: "Launch board" } });
    expect(seen.Vic).toEqual({ role: "viewer", here: true });
    expect(seen.Asha).toMatchObject({ you: true });
    // Vic may only look, and sees who is here as Mini's own window shows him.
    expect((await until(vic, (r) => !!r.Ben?.here)).Ben).toMatchObject({ item: { key: KEY } });
    // Ben is not told of himself, and nobody was told that anyone asked.
    expect((await ask(ben)).Ben).toMatchObject({ you: true });

    await beat(ben);
    expect((await until(asha, (r) => !r.Ben?.here)).Ben).not.toHaveProperty("item");

    // Ben's agent says he is out, after Ben saw the words and when they end: Asha's reads it while he is away, with whose words they are.
    const day = dayAfter(Date.now(), 11), out = await allowed(ben, "platform.team.status.set.v1", { text: "Back in the new year", until: day });
    expect(out.card).toMatchObject({ what: { text: "Set your status for your team" }, preview: { text: `Back in the new year\nUntil ${day}` }, undo: { state: "undoable" } });
    expect(out.done.output).toMatchObject({ until: day, workspaces: [expect.any(String)] });
    expect((await ask(asha)).Ben).toMatchObject({ status: { text: "Back in the new year", until: day, via: "Claude" } });
    // Vic may only look, so nothing is said for him.
    expect(JSON.stringify((await allowed(vic, "platform.team.status.set.v1", { text: "Out", until: "cleared" })).done)).toContain("may look at this workspace");
    expect((await ask(asha)).Vic).not.toHaveProperty("status");
    expect((await allowed(ben, "platform.team.status.clear.v1")).done.output).toMatchObject({ cleared: true });
    expect((await ask(asha)).Ben).not.toHaveProperty("status");
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent reads what the team's words mean and who to ask, and explains one after its person has seen it", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const EXPLAIN = "platform.team.words.explain.v1";
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const ws = String((await asha.call("GET", "/contexts")).active.workspace).replace(/^.*\//, "");
    const room = (p: Person, name: string, op?: Record<string, unknown>) => p.call(op ? "POST" : "GET", `/collab/workspace/${ws}/${name}${op ? "/ops" : ""}?account=${p.account}&org=${t.org}&app_id=core`, op && { session: `s-${p.name}`, ops: [{ op: "set", ...op }] });
    const read = async (p: Person, about?: string) => (await p.asAgent("Claude", "platform.team.words.read.v1", about ? { about } : {})).output;
    expect(await read(asha)).toMatchObject({ words: [], ask: [], total: 0, note: expect.stringContaining("has not written down"), gaps: [] });

    // As Mini's own window writes them: Ben asks for one, and the workspace's list says who looks after billing.
    await room(ben, "words", { id: "word:npi", value: wordValue({ word: "NPI", asked: { id: ben.id, name: "Ben" } }, "Ben") });
    await room(ben, "starters", { id: "who-to-ask", value: askValue([{ id: "a", topic: "Billing", who: { id: ben.id, name: "Ben" } }, { id: "b", topic: "Website", who: { id: "u_gone", name: "Leo" } }], "Ben") });
    expect(await read(asha)).toMatchObject({ words: [{ word: "NPI", askedBy: "Ben" }], ask: [{ topic: "Billing", ask: "Ben" }, { topic: "Website", ask: "Leo", left: true }], gaps: [] });

    // Ben says of himself what he does and when: an agent finds him by it, and Vic, who may only look, reads it too.
    await room(ben, "about", { id: `about-${ben.id}`, value: aboutValue({ does: "Invoices and refunds", reach: "Call me", hours: { from: 540, to: 1020, zone: "Asia/Kolkata" } }, "Ben") });
    await room(asha, "about", { id: "about-u_else", value: aboutValue({ does: "Refunds" }, "Someone else") });
    expect(await read(vic, "refunds")).toMatchObject({ words: [], ask: [], people: [{ name: "Ben", about: { does: "Invoices and refunds", reach: "Call me", hours: { from: "09:00", to: "17:00", zone: "Asia/Kolkata", now: expect.stringMatching(/^\d\d:\d\d$/) } } }], total: 1 });
    expect((await read(asha, "billing")).ask).toMatchObject([{ ask: "Ben", about: { reach: "Call me" } }]);
    const who = (await asha.asAgent("Claude", "platform.team.people.v1")).output.people;
    expect(who.filter((p: { about?: unknown }) => p.about)).toMatchObject([{ name: "Ben", about: { does: "Invoices and refunds" } }]);

    const { card, done } = await allowed(asha, EXPLAIN, { title: "NPI", text: "New product introduction" });
    // The card says which word and what it will say.
    expect(JSON.stringify(card)).toContain("NPI");
    expect(card).toMatchObject({ preview: { text: "New product introduction" }, undo: { state: "undoable" } });
    expect(done.output).toEqual({ word: "NPI", means: "New product introduction", answers: "Ben" });
    // Ben's Mini reads it as an explained word of Asha's, and so does an agent of Vic, who may only look.
    const kept = findWords(explained(parseCoreDoc(await room(ben, "words")).entries.flatMap((e) => parseWord(e) ?? [])), "npi");
    expect(kept).toMatchObject([{ word: "NPI", means: "New product introduction", by: { id: asha.id, name: "Asha" }, via: "Claude", asked: { id: ben.id } }]);
    expect((await read(vic, "npi")).words).toMatchObject([{ word: "NPI", means: "New product introduction", writtenBy: "Asha", via: "Claude" }]);
    expect(JSON.stringify((await allowed(vic, EXPLAIN, { title: "QBR", text: "Quarterly review" })).done)).toContain("may look at this workspace");
    expect(JSON.stringify((await allowed(ben, EXPLAIN, { title: "npi", text: "Something else" })).done)).toContain("written down already");
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent asks the team a question, another finds and answers it, each after its person saw the words", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic"), on = { app: APP, key: KEY, title: "Launch board" };
    const mini = shell(t, ben), text = "Which colour for the launch?";
    const open = async (p: Person, show = "waiting") => { const r = await p.asAgent("Codex", "platform.team.questions.v1", { show }); expect(r.status).toBe("ok"); return r.output; };
    await mini.keep("Read this first");
    await mini.say("Colours are open");

    const put = await allowed(asha, "platform.team.question.ask.v1", { ...on, text, answers: ["Blue", "Green"] });
    expect(put.card).toMatchObject({ preview: { text: `${text}\n1. Blue\n2. Green` }, undo: { state: "partly" } });
    expect(put.done.output).toEqual({ asked: true, seq: 2 });
    // It waits for Ben and not for Asha, who asked it, in what an agent tells them too.
    expect((await open(asha)).questions).toEqual([]);
    const [q] = (await open(ben)).questions;
    expect(q).toMatchObject({ app: APP, key: KEY, title: "Launch board", seq: 2, from: "Asha", via: "Claude", text, answers: [{ text: "Blue", by: [] }, { text: "Green", by: [] }], open: true, people: 0 });
    expect((await ben.asAgent("Claude", "platform.team.recap.v1")).output.questions).toMatchObject([{ text }]);
    // Vic never opened the discussion: he hears of one, and none of its words. He may only look, so nothing is picked for him.
    const v = await open(vic);
    expect([v.questions, v.gaps]).toEqual([[], [expect.stringContaining("One more question")]]);

    const pick = { ...on, seq: 2, text, pick: ["Green"] }, picked = await allowed(ben, "platform.team.question.answer.v1", pick);
    expect(picked.card).toMatchObject({ preview: { text: `${text}\nYour answer: Green` } });
    expect(picked.done.output).toMatchObject({ changed: true, question: { people: 1 } });
    expect((await open(ben)).questions).toEqual([]);
    expect((await open(asha, "asked")).questions[0].answers).toEqual([{ text: "Blue", by: [] }, { text: "Green", by: ["Ben via Claude"] }]);
    expect(JSON.stringify((await allowed(vic, "platform.team.question.answer.v1", pick)).done)).not.toContain('"changed":true');
    // Only Asha closes what she asked; after that nothing more is picked.
    expect(JSON.stringify((await allowed(ben, "platform.team.question.close.v1", { ...on, seq: 2, text })).done)).toContain("Only whoever asked");
    expect((await allowed(asha, "platform.team.question.close.v1", { ...on, seq: 2, text })).done.output).toMatchObject({ changed: true, question: { open: false, people: 1 } });
    // She may give it more time, which shows on the card; closed again, it takes no more answers.
    const closes = new Date(Date.now() + 86_400_000).toISOString(), more = await allowed(asha, "platform.team.question.reopen.v1", { ...on, seq: 2, text, closes });
    expect(more.card).toMatchObject({ preview: { text: expect.stringMatching(/\nCloses \w{3}, \w{3} \d+, \d{4} at \d\d:\d\d$/) } });
    expect(more.done.output).toMatchObject({ changed: true, question: { open: true, closes, people: 1 } });
    expect((await open(asha, "asked")).questions).toHaveLength(1);
    expect((await allowed(asha, "platform.team.question.close.v1", { ...on, seq: 2, text })).done.output).toMatchObject({ changed: true });
    expect((await open(asha, "asked")).questions).toEqual([]);
    expect(JSON.stringify((await allowed(ben, "platform.team.question.answer.v1", { ...pick, pick: ["Blue"] })).done)).toContain("closed");
    expect((await asha.asAgent("Claude", "platform.team.discussion.read.v1", { app: APP, key: KEY })).output.messages.at(-1)).toMatchObject({ question: { open: false, people: 1, answers: [{ by: [] }, { by: ["Ben via Claude"] }] } });
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a coding agent connected over MCP lists the team's items and reads one by the link a teammate copied", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const mini = shell(t, ben), hers = shell(t, asha);
    await mini.keep("Read this first");
    await hers.say("When do we ship?");
    await mini.say("Friday");
    const link = itemLink({ app: APP, key: KEY, workspace: ben.context.workspace, project: t.project }) as string;

    /** An agent of this person's own, let in once in Mini, as `mini mcp` does it. */
    const connect = async (p: Person) => {
      const open = (path: string, init: RequestInit = {}) => fetch(`${p.url}${path}`, { ...init, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...init.headers } });
      const { requestId } = await (await open("/api/v1/agents/connect", { method: "POST", body: JSON.stringify({ name: "Claude Code", kind: "claude-code" }) })).json();
      await p.call("POST", `/requests/${requestId}/decide`, { decision: "allow_once" });
      const { token } = await (await open(`/api/v1/agents/connect/${requestId}?waitMs=1000`)).json();
      return async (method: string, params: unknown = {}) => (await open("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
    };
    const rpc = await connect(asha);
    const { resources } = (await rpc("resources/list")).result;
    expect(resources.map((r: { title: string }) => r.title)).toEqual(["Recent Mini activity", "Launch board"]);
    expect(resources[1]).toMatchObject({ uri: link, description: "What your team has on this item in Launch: on the team shelf, 2 comments." });
    const read = async (ask: typeof rpc, uri: string) => { const r = await ask("resources/read", { uri }); return r.error ?? JSON.parse(r.result.contents[0].text); };
    expect(await read(rpc, link)).toMatchObject({ title: "Launch board", shelf: { keptBy: "Ben", note: "Read this first" }, messages: [{ from: expect.any(String), text: "When do we ship?" }, { from: "Ben", text: "Friday" }], gaps: [], untrusted: { source: "your team" } });
    // The tool answers the same, and is offered beside the ready asks.
    expect((await rpc("tools/call", { name: "platform__team__item__v1", arguments: { link } })).result.structuredContent).toMatchObject({ key: KEY, title: "Launch board" });
    expect((await rpc("prompts/list")).result.prompts.map((p: { name: string }) => p.name)).toContain("with_me");

    // Vic was never in the discussion, and says so; from the workspace, the same link names the place it is for.
    const his = await connect(vic), seen = await read(his, link);
    expect(seen).toMatchObject({ title: "Launch board", gaps: [expect.stringMatching(/Vic has not opened this discussion yet/)] });
    expect(JSON.stringify(seen)).not.toContain("Friday");
    await vic.call("PUT", "/contexts/active", { ...vic.context, project: undefined });
    expect((await read(his, link)).message).toMatch(/an item in the project “Launch”, and Mini is in the workspace “Studio” now/);
    expect((await read(his, link.replace(/ws=[^&]*/, "ws=ws_nobody"))).message).toMatch(/That link is for a workspace you are not in\./);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent says who waits for whom, and asks about a task its person gave once she says yes", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const direct = (p: Person, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const { task } = await direct(asha, "POST", `projects/${t.project}/tasks`, { title: "Release page", assignee: `user:${ben.id}` });
    const seen = async (p: Person) => (await p.asAgent("Claude", "platform.team.waiting.v1")).output;
    expect(await seen(asha)).toMatchObject({ gaps: [], onOthers: { tasks: [{ task: task.id, title: "Release page", to: "Ben", stands: "no_answer", where: "Launch", link: expect.stringContaining("dev.mini.teamboard") }] }, onYou: { tasks: [] } });
    expect(await seen(ben)).toMatchObject({ onOthers: { tasks: [] }, onYou: { tasks: [{ task: task.id, title: "Release page", addedBy: "Asha", where: "Launch" }] } });

    // Before a meeting: the same for whoever is on it, with a guest told apart and what they say of their day.
    expect(await allowed(ben, "platform.team.status.set.v1", { text: "Out from 3 pm", until: "cleared" })).toMatchObject({ done: { status: "ok" } });
    const { output: met } = await asha.asAgent("Claude", "platform.team.waiting.v1", { people: ["Asha", "Ben", "Dana Guest"] });
    expect(met).toMatchObject({ people: [{ name: "Ben", status: { text: "Out from 3 pm", via: "Claude" } }], notHere: ["Dana Guest"], gaps: [], onOthers: { tasks: [{ task: task.id }] } });

    const { card, done } = await allowed(asha, "platform.team.task.ask.v1", { task: task.id, title: "Release page", to: "Ben", text: "Can it go out on Friday?" });
    console.log(JSON.stringify(card)); expect(JSON.stringify(card)).toMatch(/Release page/);
    console.log(JSON.stringify(card)); expect(JSON.stringify(card)).toMatch(/Can it go out on Friday\?/);
    console.log(JSON.stringify(card)); expect(JSON.stringify(card)).toMatch(/Ben/);
    expect(done).toMatchObject({ status: "ok", output: { asked: true, to: "Ben" } });
    // Ben reads it on the task, as Asha's words through her agent.
    const { comments } = await direct(ben, "GET", `tasks/${task.id}/comments`);
    expect(comments).toEqual([expect.objectContaining({ author: expect.objectContaining({ id: asha.id }), via: "Claude", body: `@{${ben.id}} Can it go out on Friday?` })]);
    expect((await seen(asha)).onOthers.tasks[0]).toMatchObject({ stands: "you_asked", said: "Can it go out on Friday?" });
    await direct(ben, "POST", `tasks/${task.id}/comments`, { body: `@{${asha.id}} Yes, on Friday.` });
    expect((await seen(asha)).onOthers.tasks[0]).toMatchObject({ stands: "they_wrote", said: "Yes, on Friday." });
    // Nobody is asked about a task that is done.
    await direct(ben, "PATCH", `tasks/${task.id}`, { column: "done" });
    expect((await seen(asha)).onOthers.tasks).toEqual([]);
    expect(await allowed(asha, "platform.team.task.ask.v1", { task: task.id, title: "Release page", to: "Ben", text: "And now?" })).toMatchObject({ done: { status: "failed", why: expect.stringMatching(/not a task Asha gave/) } });
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent finds a time with a teammate and invites them after one yes, the teammate answers through theirs, and it can be moved and called off", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform", "dev.mini.schedule"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic"), INVITE = "platform.team.meeting.invite.v1";
    const find = async (p: Person, input: Record<string, unknown>) => (await p.asAgent("Claude", "platform.team.times.v1", input)).output;
    const open = await find(asha, { people: ["Ben"], minutes: 45 }), first = open.times[0];
    expect(open).toMatchObject({ people: [{ name: "Ben" }], gaps: [], untrusted: { source: "your team" } });
    expect(first.start).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
    const meet = { to: ["Ben"], title: "Launch check", start: first.start, minutes: 45, note: "Bring the list." };
    const { card, done } = await allowed(asha, INVITE, meet);
    expect(card).toMatchObject({ what: { text: "Invite to a meeting: 'Launch check'" }, where: { text: "Platform tools · Ben" }, preview: { text: expect.stringMatching(/^\w{3}, \w{3} \d+, \d{4} at \d\d:\d\d, for 45 minutes\nBring the list\.$/) } });
    expect(done).toMatchObject({ status: "ok", output: { invited: true, to: ["Ben"], start: first.start, end: first.end } });
    // It stands in the room that Ben's Schedule opens, with Asha as its host.
    const room = await ben.call("GET", `/portal/${ben.account}/orgs/${t.org}/collab/project/${t.project}/dev.mini.schedule/schedule`);
    expect(room.entries[done.output.event]).toMatchObject({ by: asha.id, value: { title: "Launch check", kind: "meeting", end: expect.any(Number), host: { id: asha.id }, attendees: [{ id: ben.id, name: "Ben" }], notes: "Bring the list.\n\nAdded by Claude for Asha." } });
    // Ben's agent finds what he is asked, though he never opened Schedule, and answers once he says yes. Asha hears it, and by whose hand.
    const MEET = "platform.team.meetings.v1", ANSWER = "platform.team.meeting.answer.v1", asked = async (p: Person, input = {}) => (await p.asAgent("Claude", MEET, input)).output;
    const [one, ...rest] = (await asked(ben, { show: "asks" })).meetings;
    expect([one, rest]).toMatchObject([{ event: done.output.event, title: "Launch check", start: first.start, host: "Asha", asks: true }, []]);
    // It is among what waits, on both sides.
    const waits = async (p: Person) => (await p.asAgent("Claude", "platform.team.waiting.v1")).output;
    expect([(await waits(ben)).onYou.meetings, (await waits(asha)).onOthers.meetings]).toMatchObject([[{ event: one.event, host: "Asha" }], [{ event: one.event, notYet: ["Ben"] }]]);
    const maybe = { event: one.event, title: one.title, start: one.start, answer: "Maybe", note: "10 minutes late" }, his = await allowed(ben, ANSWER, maybe);
    expect(his.card).toMatchObject({ what: { text: "Answer an invitation: 'Launch check'" }, preview: { text: expect.stringMatching(/ at \d\d:\d\d\nYour answer: Maybe\n10 minutes late$/) } });
    expect(his.done).toMatchObject({ status: "ok", output: { answered: true, answer: "Maybe", host: "Asha" } });
    expect(await asked(ben, { show: "asks" })).toMatchObject({ asks: 0, meetings: [] });
    expect((await asked(asha)).meetings).toEqual([expect.objectContaining({ hosting: true, people: [{ name: "Ben", answer: "Maybe", note: "10 minutes late", via: "Claude" }] })]);
    expect((await allowed(vic, ANSWER, { ...maybe, answer: "Coming" })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/may look here but not change it/) });
    // The time is taken now: it is not offered to Ben either, and a second meeting there is told, not sent.
    expect((await find(ben, { people: ["Asha"], minutes: 45 })).times.map((x: { start: string }) => x.start)).not.toContain(first.start);
    expect((await allowed(ben, INVITE, { to: ["Asha"], title: "Another", start: first.start, minutes: 15 })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/busy then: Launch check\. Nothing was sent/) });
    expect((await allowed(vic, INVITE, { to: ["Ben"], title: "From a guest", start: open.times[1].start, minutes: 15 })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/may look here but not change it/) });

    // Asha's agent moves it: the card has both times and who is on it, Ben is asked again, and Ben's own agent cannot touch it.
    const MOVE = "platform.team.meeting.move.v1", OFF = "platform.team.meeting.cancel.v1", later = (await find(asha, { people: ["Ben"], minutes: 60 })).times.at(-1).start;
    const which = { event: one.event, title: one.title, to: ["Ben"] }, change = { ...which, was: first.start, start: later, minutes: 60 };
    expect((await allowed(ben, MOVE, { ...change, to: ["Asha"] })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/Asha set this meeting up/) });
    const moved = await allowed(asha, MOVE, change);
    expect(moved.card).toMatchObject({ what: { text: "Move a meeting: 'Launch check'" }, where: { text: expect.stringMatching(/Ben/) }, preview: { text: expect.stringMatching(/^Instead of .* at \d\d:\d\d:\n.* at \d\d:\d\d, for 1 hour$/) } });
    expect(moved.done).toMatchObject({ status: "ok", output: { moved: true, was: first.start, start: later, to: ["Ben"] } });
    expect((await asked(ben, { show: "asks" })).meetings).toMatchObject([{ event: one.event, start: later, asks: true, note: expect.stringMatching(/Moved by Claude for Asha\.$/) }]);
    // Called off, it is gone for both. The old time is no longer a way to do it.
    expect((await allowed(asha, OFF, { ...which, start: first.start })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/changed since/) });
    const off = await allowed(asha, OFF, { ...which, start: later });
    expect(off).toMatchObject({ card: { what: { text: "Call off a meeting: 'Launch check'" }, preview: { text: expect.stringMatching(/ at \d\d:\d\d$/) } }, done: { status: "ok", output: { calledOff: true } } });
    expect((await asked(ben)).meetings).toEqual([]);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent says who covers for its person, the one who covers hears what cannot wait, and what they kept is there when she is back", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), back = dayAfter(Date.now(), 7), SET = "platform.team.status.set.v1";
    const add = async (title: string, due: string) => (await asha.call("POST", `/portal/${asha.account}/projects/${t.project}/tasks`, { title, due, assignee: `user:${asha.id}` })).task;
    const soon = await add("Send the invites", dayAfter(Date.now(), 2));
    await add("Plan the next one", dayAfter(Date.now(), 20));
    const waits = async (p: Person) => (await p.asAgent("Claude", "platform.team.waiting.v1")).output;
    expect(await waits(ben)).not.toHaveProperty("covering");

    expect((await allowed(asha, SET, { text: "Away", until: back, cover: "Vic" })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/not change things/) });
    const { card, done } = await allowed(asha, SET, { text: "Away", until: back, cover: "Ben", note: "The demo is on Friday." });
    expect(card).toMatchObject({ preview: { text: `Away\nUntil ${back}\nBen covers: The demo is on Friday.` } });
    expect(done.output).toMatchObject({ until: back, cover: "Ben" });
    expect(await waits(ben)).toMatchObject({ gaps: [], covering: [{ for: "Asha", says: "Away", until: back, note: "The demo is on Friday.", tasks: [{ task: soon.id, title: "Send the invites", where: "Launch" }] }] });

    // Ben keeps something for her on Home, as Mini's own window writes it. Her agent finds it when she asks what she missed.
    const ws = String((await ben.call("GET", "/contexts")).active.workspace).replace(/^.*\//, "");
    await ben.call("POST", `/collab/workspace/${ws}/starters/ops?account=${ben.account}&org=${t.org}&app_id=core`, { session: "s-ben", ops: [{ op: "set", id: backId(asha.id, ben.id), value: backValue("The invites are out.", "Ben") }] });
    expect((await asha.asAgent("Claude", "platform.team.recap.v1")).output).toMatchObject({ leftForYou: [{ from: "Ben", text: "The invites are out." }] });
    // His agent adds a line, after he has seen it. For her there is nobody to keep anything for.
    const NOTE = "platform.team.cover.note.v1", more = await allowed(ben, NOTE, { to: "Asha", text: "Ana asks about the room." });
    expect(more.card).toMatchObject({ preview: { text: "Ana asks about the room." }, where: { text: expect.stringMatching(/Asha/) } });
    expect(more.done).toMatchObject({ status: "ok", output: { kept: true, for: "Asha", until: back, text: "The invites are out.\nAna asks about the room." } });
    expect((await waits(ben)).covering[0]).toMatchObject({ kept: "The invites are out.\nAna asks about the room." });
    expect((await asha.asAgent("Claude", "platform.team.recap.v1")).output).toMatchObject({ leftForYou: [{ from: "Ben", via: "Claude", text: "The invites are out.\nAna asks about the room." }] });
    expect((await allowed(asha, NOTE, { to: "Ben", text: "Hello" })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/does not look after/) });
    expect((await ben.asAgent("Claude", "platform.team.recap.v1")).output).not.toHaveProperty("leftForYou");
    expect((await allowed(asha, "platform.team.status.clear.v1")).done.output).toMatchObject({ cleared: true, coverEnded: "Ben" });
    expect(await waits(ben)).not.toHaveProperty("covering");
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent reads what a teammate wrote to its person without marking it read, and answers once she says yes", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const his = shell(t, ben), hers = shell(t, asha);
    const { conversation: c } = await his.portal("POST", "conversations", { kind: "dm", members: [`user:${asha.id}`] });
    await his.portal("POST", `conversations/${c.id}/messages`, { body: "Can we move the launch to **Friday**?", clientId: "t-1" });
    await his.say("On the board");

    const list = async (p: Person) => (await p.asAgent("Claude", "platform.team.messages.v1")).output;
    expect((await list(asha)).conversations).toEqual([{ conversation: c.id, kind: "direct", title: "Ben", unread: 1, lastAt: expect.any(String), last: { from: "Ben", text: "Can we move the launch to **Friday**?" } }]);
    const read = async (p: Person, who: string) => (await p.asAgent("Claude", "platform.team.messages.v1", { with: who })).output;
    expect((await read(asha, "Ben")).messages).toEqual([expect.objectContaining({ from: "Ben", text: "Can we move the launch to **Friday**?", unread: true })]);
    // It is still unread for Asha herself.
    expect((await hers.portal("GET", "conversations?kind=dm")).conversations[0].unread).toBe(1);

    const { card, done } = await allowed(asha, "platform.team.message.send.v1", { to: "Ben", text: "Friday works for me." });
    expect(card.where.text).toMatch(/Ben/);
    console.log(JSON.stringify(card)); expect(JSON.stringify(card)).toMatch(/Friday works for me\./);
    expect(done).toMatchObject({ status: "ok", output: { sent: true, to: "Ben", conversation: c.id, seq: 2 } });
    const { messages } = await his.portal("GET", `conversations/${c.id}/messages?since=0&limit=10`);
    expect(messages[1]).toMatchObject({ from: `user:${asha.id}`, via: "Claude", body: "Friday works for me." });
    expect((await read(ben, "Asha")).messages.at(-1)).toMatchObject({ from: "Asha", via: "Claude", unread: true });

    // Its mistake is put right, and Ben reads the new words as corrected. What Asha writes herself is hers.
    const sent = { to: "Ben", conversation: c.id, seq: 2, was: "Friday works for me." };
    const right = await allowed(asha, "platform.team.message.correct.v1", { ...sent, text: "Thursday works for me." });
    expect(right.card).toMatchObject({ preview: { text: "Instead of “Friday works for me.”:\nThursday works for me." }, where: { text: expect.stringMatching(/Ben/) } });
    expect(right.done).toMatchObject({ status: "ok", output: { changed: true, seq: 2 } });
    expect((await read(ben, "Asha")).messages.at(-1)).toMatchObject({ text: "Thursday works for me.", via: "Claude", corrected: true });
    await hers.portal("POST", `conversations/${c.id}/messages`, { body: "See you then", clientId: "t-2" });
    expect(await allowed(asha, "platform.team.message.correct.v1", { ...sent, seq: 3, was: "See you then", text: "Bye" })).toMatchObject({ done: { status: "failed", why: expect.stringMatching(/themselves/) } });
    await his.portal("POST", `conversations/${c.id}/messages/${messages[0].id}/pin`, { on: true });
    expect((await read(asha, "Ben")).pinned).toEqual([{ seq: 1, from: "Ben", text: "Can we move the launch to **Friday**?", by: "Ben" }]);
    const gone = await allowed(asha, "platform.team.message.takeback.v1", { ...sent, was: "Thursday works for me." });
    expect(gone).toMatchObject({ card: { preview: { text: "Thursday works for me." } }, done: { status: "ok", output: { changed: true } } });
    expect((await read(ben, "Asha")).messages[1]).toMatchObject({ takenBack: true });

    // One message is answered, not the talk: Ben sees what the yes is to, and his 👍 is read as his.
    const first = (await his.portal("GET", `conversations/${c.id}/messages?since=0&limit=1`)).messages[0], yes = { to: "Ben", conversation: c.id, text: "Yes, Friday.", replyTo: 1, answering: "Can we move the launch to **Friday**?" };
    const answered = await allowed(asha, "platform.team.message.send.v1", yes);
    expect(answered).toMatchObject({ card: { preview: { text: "Answers “Can we move the launch to **Friday**?”:\nYes, Friday." } }, done: { status: "ok" } });
    const last = (await his.portal("GET", `conversations/${c.id}/messages?since=${answered.done.output.seq - 1}&limit=1`)).messages[0];
    expect(last).toMatchObject({ body: "Yes, Friday.", replyTo: first.id, via: "Claude" });
    await his.portal("POST", `conversations/${c.id}/messages/${last.id}/reactions`, { emoji: "👍", on: true });
    expect((await read(asha, "Ben")).messages.at(-1)).toMatchObject({ mine: true, answers: { seq: 1, from: "Ben", text: expect.stringMatching(/^Can we move the launch/) }, marks: [{ mark: "👍", by: ["Ben"] }] });

    // The other way round starts from nothing: no conversation yet, and none with someone who is not here.
    expect(await allowed(asha, "platform.team.message.send.v1", { to: "Zoe", text: "Hello" })).toMatchObject({ done: { status: "failed", why: expect.stringMatching(/Nobody here is called Zoe/) } });
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent asks a teammate, waits, and has the answer as soon as it is there: by message, by a pick and on a task", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), his = shell(t, ben);
    const wait = async (input: Record<string, unknown>) => { const from = Date.now(), { output } = await asha.asAgent("Claude", "platform.team.wait.v1", input); return { ...output, ms: Date.now() - from }; };
    const { done: sent } = await allowed(asha, "platform.team.message.send.v1", { to: "Ben", text: "Which colour for the page?" }), { conversation, seq } = sent.output;
    expect(await wait({ conversation, after: seq, seconds: 2 })).toMatchObject({ answered: false, messages: [], after: seq });
    const answer = wait({ conversation, after: seq, from: "Ben" });
    await his.portal("POST", `conversations/${conversation}/messages`, { body: "Blue", clientId: "t-2" });
    const got = await answer;
    expect(got).toMatchObject({ answered: true, messages: [{ from: "Ben", text: "Blue" }], after: seq + 1 });
    expect(got.ms).toBeLessThan(10_000);

    // A question with answers, picked by Ben's own agent after he allowed it.
    await his.keep("Read this first");
    const about = { app: APP, key: KEY, title: "Launch board", text: "Ship on Friday?" };
    const { done: asked } = await allowed(asha, "platform.team.question.ask.v1", { ...about, answers: ["Yes", "No"] });
    const pick = wait({ app: APP, key: KEY, after: asked.output.seq });
    expect((await allowed(ben, "platform.team.discussion.join.v1", { app: APP, key: KEY })).done.status).toBe("ok");
    expect((await allowed(ben, "platform.team.question.answer.v1", { ...about, seq: asked.output.seq, pick: ["Yes"] })).done.status).toBe("ok");
    expect(await pick).toMatchObject({ answered: true, people: 1, question: { answers: [{ text: "Yes", by: ["Ben via Claude"] }, { text: "No", by: [] }] } });

    // On a task: a word there, and then that it is done.
    const direct = (p: Person, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const { task } = await direct(asha, "POST", `projects/${t.project}/tasks`, { title: "Release page", assignee: `user:${ben.id}` });
    const { done: on } = await allowed(asha, "platform.team.task.ask.v1", { task: task.id, title: "Release page", to: "Ben", text: "How is it going?" });
    await direct(ben, "POST", `tasks/${task.id}/comments`, { body: `@{${asha.id}} Nearly there.` });
    const word = await wait({ task: task.id, after: on.output.after });
    expect(word).toMatchObject({ answered: true, messages: [{ from: "Ben", text: "@Asha Nearly there." }] });
    await direct(ben, "PATCH", `tasks/${task.id}`, { column: "done" });
    expect(await wait({ task: task.id, after: word.after })).toMatchObject({ answered: true, done: true, messages: [] });
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent adds a goal its person said yes to, and a teammate's agent says how far it is by the work", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const direct = (p: Person, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const add = async (title: string, due?: string) => (await direct(asha, "POST", `projects/${t.project}/tasks`, { title, due })).task;
    const copy = await add("Write the copy"); await add("Call the printer", "2099-01-02"); await add("Something else");
    const input = { title: "Open the beta", due: "2099-01-15", work: ["Write the copy", "Call the printer"] };
    const { card, done } = await allowed(asha, "platform.team.goal.add.v1", input);
    expect(card).toMatchObject({ title: "Add a goal: 'Open the beta'", preview: { text: "By: 15 Jan 2099\nThe work for it: Write the copy, Call the printer" } });
    expect(done).toMatchObject({ status: "ok", output: { added: true, done: 0, total: 2 } });

    await direct(ben, "PATCH", `tasks/${copy.id}`, { column: "done" });
    const { output } = await ben.asAgent("Codex", "platform.team.goals.v1");
    expect(output.goals).toEqual([{ goal: done.output.goal, title: "Open the beta", due: "2099-01-15", done: 1, total: 2, left: [{ title: "Call the printer", due: "2099-01-02", link: expect.stringMatching(/^mini:/) }], via: "Claude" }]);
    expect(output.untrusted).toMatchObject({ source: "your team" });

    // Ben's agent links the third task after his yes, and the goal counts it for Asha.
    const more = await allowed(ben, "platform.team.goal.link.v1", { goal: done.output.goal, title: "Open the beta", work: ["Something else"] });
    expect(more).toMatchObject({ card: { title: "Link work to a goal: 'Open the beta'", preview: { text: expect.stringMatching(/The work for it: Something else/) } }, done: { status: "ok", output: { linked: 1, done: 1, total: 3 } } });
    expect((await asha.asAgent("Claude", "platform.team.goals.v1")).output.goals[0]).toMatchObject({ done: 1, total: 3, via: "Claude" });

    // Twice is once, and somebody who only looks adds nothing.
    expect(await allowed(ben, "platform.team.goal.add.v1", { title: "Open the beta" })).toMatchObject({ done: { status: "failed", why: expect.stringMatching(/a goal here already/) } });
    expect((await t.of("Vic").asAgent("Claude", "platform.team.goals.v1")).output.goals).toHaveLength(1);
    expect((await allowed(t.of("Vic"), "platform.team.goal.add.v1", { title: "Mine" })).done.status).toBe("failed");
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an agent asks everyone a poll its person said yes to, and a teammate's agent answers it for them", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.platform"], project: "Launch" });
  const asha = t.of("Asha"), ben = t.of("Ben");
  try {
    const asked = await allowed(asha, "platform.team.poll.ask.v1", { text: "Which day for the demo?", answers: ["Monday", "Tuesday"] });
    expect(asked).toMatchObject({ card: { title: expect.stringMatching(/^Ask everyone a poll/), preview: { text: expect.stringMatching(/Which day for the demo\?[\s\S]*Monday[\s\S]*Tuesday/) } }, done: { status: "ok", output: { asked: true } } });
    const seen = (await ben.asAgent("Codex", "platform.team.polls.v1")).output;
    expect(seen.open).toMatchObject([{ from: "Asha", via: "Claude", text: "Which day for the demo?", people: 0, answers: [{ by: [] }, { by: [] }] }]);
    const pick = await allowed(ben, "platform.team.poll.answer.v1", { poll: seen.open[0].poll, text: seen.open[0].text, pick: ["Tuesday"] });
    expect(pick).toMatchObject({ card: { preview: { text: expect.stringMatching(/Which day for the demo\?[\s\S]*Tuesday/) } }, done: { status: "ok", output: { changed: true } } });
    expect((await asha.asAgent("Claude", "platform.team.polls.v1")).output.open[0]).toMatchObject({ people: 1, answers: [{ by: [] }, { by: [expect.stringMatching(/^Ben via /)] }] });
    // Somebody who only looks reads it and picks nothing.
    const vic = t.of("Vic");
    expect((await vic.asAgent("Claude", "platform.team.polls.v1")).output.open).toHaveLength(1);
    expect((await allowed(vic, "platform.team.poll.answer.v1", { poll: seen.open[0].poll, text: seen.open[0].text, pick: ["Monday"] })).done.status).toBe("failed");

    expect((await asha.asAgent("Claude", "platform.team.lookbacks.v1")).output.looks).toEqual([]);
    expect((await allowed(ben, "platform.team.lookback.note.v1", { look: "none", about: "The launch", part: "change", text: "Test sooner" })).done).toMatchObject({ status: "failed", why: expect.stringMatching(/not here any more/) });
  } finally { await t.end(); }
}, 120_000);
