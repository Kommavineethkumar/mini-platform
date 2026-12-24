// @vitest-environment happy-dom
// Polls and look backs while several people are at them in the same moment, on one real Portal (tools/e2e/two-people.ts): somebody
// answers what another closes, takes out what a third writes in, or presses in two windows at once. Nobody's words or answers may go.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/askedTogether.e2e.test.ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabScope, ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
/** `meanwhile`: what somebody else does just before this window's next write reaches the Portal. */
const as = vi.hoisted(() => ({ call: null as Call | null, meanwhile: null as (() => Promise<unknown>) | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    const first = method === "POST" && path.includes("/asked/ops") ? as.meanwhile : null;
    if (first) { as.meanwhile = null; await first(); }
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 502); throw new m.HostError(status, { code: status >= 500 ? "upstream_error" : "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import type { CoreOp } from "@mini/types/coreRoom";
import { lookValue, tooKey, tooRefs, tooValue, type LookBack } from "@mini/types/lookBacks";
import { pollPickId, pollPickValue, pollValue, type Poll } from "@mini/types/teamPolls";
import { askedRoom, loadAsked, resetAskedForTests, wireAsked } from "./askedRoom";
import { coreRoomPath } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { changeNote, closeLook, dropLook, dropNote, looksHere, newDraft, pressToo, reopenLook, resetLooksForTests, shareNotes, startLook } from "./lookBackStore";
import { answerPoll, askPoll, closePoll, dropPoll, pollsHere, reopenPoll, resetPollsForTests } from "./pollsStore";
import { apps, connection, contexts } from "./store";

describe.skipIf(!process.env.MINI_E2E_BINARY)("in the same moment", () => {
  type Team = Awaited<ReturnType<typeof team>>;
  type One = ReturnType<Team["of"]>;
  let t: Team, asha: One, ben: One, cy: One, dee: One;
  beforeAll(async () => {
    t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cy", "Dee"], apps: [] });
    [asha, ben, cy, dee] = ["Asha", "Ben", "Cy", "Dee"].map((n) => t.of(n));
    wireAsked();
  }, 120_000);
  afterAll(async () => { await t?.end(); });
  /** Each starts in an empty room, whatever the one before left. */
  beforeEach(async () => { as.meanwhile = null; await be(asha); const left = [...(askedRoom.value?.entries.keys() ?? [])]; if (left.length) await writes(asha, left.map((id) => ({ op: "del", id }))); });

  /** This window is now theirs. */
  const be = async (p: One): Promise<CollabScope> => {
    as.call = p.call as Call; localStorage.clear(); contexts.value = { active: {}, local: [], accounts: [] } as never; resetAskedForTests(); resetPollsForTests(); resetLooksForTests();
    connection.value = "online"; apps.value = [];
    contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
    const scope = activeTeamScope.value;
    if (!scope) throw new Error("no team");
    await loadAsked(scope);
    return scope;
  };
  /** What a window of theirs writes, while this one is somebody else's. */
  const writes = async (p: One, ops: CoreOp[]) => {
    const tree = (await p.call("GET", "/contexts")) as ContextsTree, at = tree.active, base = activeTeamScope.value;
    if (!base || !at) throw new Error("no team");
    const path = coreRoomPath({ ...base, account: at.account ?? "", workspaceId: at.workspace }, "asked", "/ops") ?? "";
    const r = (await p.call("POST", path.replace(/^\/api\/v1/, ""), { session: "e2e-other", ops })) as { applied: unknown[] };
    expect(r.applied).toHaveLength(ops.length);
  };
  const polls = async (scope: CollabScope) => { await loadAsked(scope); const p = pollsHere(scope); if (!p) throw new Error("not read"); return p; };
  const looks = async (scope: CollabScope) => { await loadAsked(scope); const l = looksHere(scope); if (!l) throw new Error("not read"); return l; };
  const aPoll = async (p: One, several = false) => { const scope = await be(p), key = await askPoll(scope, { text: `Which day ${Math.random()}?`, answers: ["Mon", "Tue", "Wed"], several }, p.name); return key; };
  const pollAt = async (scope: CollabScope, key: string) => { const p = await polls(scope), c = [...p.open, ...p.over].find((x) => x.poll.key === key); if (!c) throw new Error("no such poll"); return c; };
  const lookAt = async (scope: CollabScope, id: string) => { const l = await looks(scope), x = [...l.open, ...l.over].find((y) => y.look.id === id); if (!x) throw new Error("no such look back"); return x; };
  const wrote = (well: string, hard = "", change = "") => ({ ...newDraft(), text: { well, hard, change } });
  const closes = (p: One, poll: Poll, people: number) => writes(p, [{ op: "set", id: poll.key, value: pollValue({ ...poll, closed: { people } }) }]);
  const ends = (p: One, look: LookBack) => writes(p, [{ op: "set", id: look.key, value: lookValue({ ...look, closed: Date.now() }) }]);

  it("a poll taken out and put back has its answers, also when a teammate asks the next one in between", async () => {
    const key = await aPoll(asha);
    let scope = await be(ben);
    expect(await answerPoll(scope, (await pollAt(scope, key)).poll, [1])).toBeNull();
    scope = await be(asha);
    const { undo } = await dropPoll(scope, key);
    await aPoll(cy);
    scope = await be(asha);
    await undo();
    expect((await pollAt(scope, key)).tally.picked).toEqual([[], [ben.id], []]);
  }, 60_000);

  it("a look back taken out and put back has what everybody wrote, also when a teammate starts the next one in between", async () => {
    let scope = await be(asha);
    const id = await startLook(scope, "The spring launch", "Asha");
    scope = await be(ben);
    await shareNotes(scope, id, wrote("On time", "Too late"), "Ben");
    scope = await be(asha);
    const { undo } = await dropLook(scope, id);
    scope = await be(cy);
    await startLook(scope, "The summer launch", "Cy");
    scope = await be(asha);
    await undo();
    expect((await lookAt(scope, id)).notes.map((n) => n.text)).toEqual(["On time", "Too late"]);
  }, 60_000);

  it("another answer to a poll that has closed leaves the one that counted, and says so", async () => {
    const key = await aPoll(asha);
    let scope = await be(ben);
    const { poll } = await pollAt(scope, key);
    expect(await answerPoll(scope, poll, [1])).toBeNull();
    // Ben's window has not heard of the closing yet.
    await closes(asha, (await pollAt(scope, key)).poll, 1);
    expect(await answerPoll(scope, poll, [2])).toMatch(/closed/);
    expect((await pollAt(scope, key)).tally.picked).toEqual([[], [ben.id], []]);
    // In the very moment it is too late to keep it. He is told that it does not count.
    scope = await be(asha); await reopenPoll(scope, key);
    scope = await be(ben);
    const again = (await pollAt(scope, key)).poll;
    as.meanwhile = () => closes(asha, again, 1);
    expect(await answerPoll(scope, again, [2])).toMatch(/closed/);
  }, 60_000);

  it("answers pressed in two windows of one person both stand", async () => {
    const key = await aPoll(asha, true);
    const scope = await be(ben);
    const { poll } = await pollAt(scope, key);
    as.meanwhile = () => writes(ben, [{ op: "set", id: pollPickId(poll, ben.id), value: pollPickValue(poll, [0]) }]);
    expect(await answerPoll(scope, poll, [2])).toBeNull();
    expect((await pollAt(scope, key)).tally.picked).toEqual([[ben.id], [], [ben.id]]);
    // Taking one back leaves the other, and quick presses end as the last one.
    expect(await Promise.all([answerPoll(scope, poll, [0]), answerPoll(scope, poll, [0, 1]), answerPoll(scope, poll, [1])])).toEqual([null, null, null]);
    expect((await pollAt(scope, key)).tally.picked).toEqual([[], [ben.id], []]);
    // One pressed while the one before is looked up once more is not forgotten either.
    const presses: Promise<string | null>[] = [], call = as.call as Call;
    let wrote = false;
    as.call = async (method, path, body) => { const r = await call(method, path, body); if (method === "POST") wrote = true; else if (wrote && presses.length < 2) presses.push(answerPoll(scope, poll, [1, 2])); return r; };
    presses.push(answerPoll(scope, poll, []));
    await Promise.all(presses); await Promise.all(presses);
    as.call = call;
    expect((await pollAt(scope, key)).tally.picked).toEqual([[], [ben.id], [ben.id]]);
  }, 60_000);

  it("Me too pressed in two windows of one person stands for both notes", async () => {
    let scope = await be(asha);
    const id = await startLook(scope, "The beta", "Asha");
    await shareNotes(scope, id, wrote("One\nTwo\nThree"), "Asha");
    scope = await be(ben);
    const [one, two, three] = (await lookAt(scope, id)).notes.map((n) => n.ref);
    as.meanwhile = () => writes(ben, [{ op: "set", id: tooKey(id, ben.id), value: tooValue([one]) }]);
    expect(await pressToo(scope, id, two)).toBeNull();
    await loadAsked(scope);
    expect(tooRefs(askedRoom.value?.entries ?? new Map(), id, ben.id)).toEqual([one, two]);
    expect(await Promise.all([pressToo(scope, id, three), pressToo(scope, id, two), pressToo(scope, id, three)])).toEqual([null, null, null]);
    expect((await lookAt(scope, id)).notes.map((n) => n.too)).toEqual([[ben.id], [], []]);
  }, 60_000);

  it("a note with Me too that is changed in two windows stays one note", async () => {
    let scope = await be(ben);
    const id = await startLook(scope, "The office move", "Ben");
    await shareNotes(scope, id, wrote("Good plan"), "Ben");
    scope = await be(cy);
    expect(await pressToo(scope, id, (await lookAt(scope, id)).notes[0].ref)).toBeNull();
    scope = await be(ben);
    const [note] = (await lookAt(scope, id)).notes;
    as.meanwhile = () => writes(ben, [{ op: "set", id: note.key, value: { ...(note.value as object), text: "Better plan" } }]);
    await expect(changeNote(scope, id, note, "Best plan")).rejects.toThrow(/another window/);
    expect((await lookAt(scope, id)).notes.map((n) => n.text)).toEqual(["Better plan"]);
  }, 60_000);

  it("words shared in the moment a look back is taken out stay with who wrote them", async () => {
    let scope = await be(asha);
    const id = await startLook(scope, "The rename", "Asha"), { look } = await lookAt(scope, id);
    scope = await be(ben);
    const d = wrote("We agreed early");
    as.meanwhile = () => writes(asha, [{ op: "del", id: look.key }]);
    await expect(shareNotes(scope, id, d, "Ben")).rejects.toThrow(/not here any more/);
    // Asha puts it back: the same words sent once more are the same notes.
    await writes(asha, [{ op: "set", id: look.key, value: look.value, ifSeq: 0 }]);
    await shareNotes(scope, id, d, "Ben");
    expect((await lookAt(scope, id)).notes.map((n) => n.text)).toEqual(["We agreed early"]);
    // Closed in that moment, what was on its way still stands in it.
    as.meanwhile = () => ends(asha, look);
    await shareNotes(scope, id, wrote("And shipped early"), "Ben");
    const l = await lookAt(scope, id);
    expect([l.open, l.notes.map((n) => n.text)]).toEqual([false, ["We agreed early", "And shipped early"]]);
  }, 60_000);

  it("Undo still works for somebody who has gone on to another place", async () => {
    const key = await aPoll(asha), scope = activeTeamScope.value;
    if (!scope) throw new Error("no team");
    const id = await startLook(scope, "The audit", "Asha");
    await closePoll(scope, key); await closeLook(scope, id);
    const tree = contexts.value;
    contexts.value = { active: {}, local: [], accounts: tree?.accounts ?? [] } as never;
    expect(askedRoom.value).toBeNull();
    await reopenPoll(scope, key); await reopenLook(scope, id);
    contexts.value = tree;
    expect([(await pollAt(scope, key)).tally.open, (await lookAt(scope, id)).open]).toEqual([true, true]);
    contexts.value = { active: {}, local: [], accounts: tree?.accounts ?? [] } as never;
    await dropPoll(scope, key); await dropLook(scope, id);
    contexts.value = tree;
    expect([(await polls(scope)).open, (await looks(scope)).open]).toEqual([[], []]);
  }, 60_000);

  it("six at once: four write, one closes, one takes a note out, and all of it is there", async () => {
    let scope = await be(asha);
    const id = await startLook(scope, "The year", "Asha"), key = await askPoll(scope, { text: "Again next year?", answers: ["Yes", "No"], several: false }, "Asha");
    await shareNotes(scope, id, wrote("Mine\nMine too"), "Asha");
    const [mine] = (await lookAt(scope, id)).notes, { poll } = await pollAt(scope, key);
    const others = [ben, cy, dee];
    await Promise.all([
      ...others.map((p, i) => writes(p, [{ op: "set", id: `note:${id}:${p.id}:n1`, value: { v: 1, part: "hard", text: `Note ${i}`, name: p.name, asked: Date.now() + i }, ifSeq: 0 }, { op: "set", id: pollPickId(poll, p.id), value: pollPickValue(poll, [i % 2]) }])),
      dropNote(scope, mine).then((r) => r.undo()), closeLook(scope, id).then(() => reopenLook(scope, id)),
    ]);
    // Whoever closes a poll closes it with what was picked by then, and what came before the closing counts.
    await closePoll(scope, key);
    const l = await lookAt(scope, id), c = await pollAt(scope, key);
    expect([l.open, l.notes.map((n) => n.text).sort(), c.tally.people, c.tally.lost]).toEqual([true, ["Mine", "Mine too", "Note 0", "Note 1", "Note 2"], 3, false]);
    // Cy leaves the team: what they wrote and picked stays, and what they still write is refused with words.
    scope = await be(cy);
    await t.admin("DELETE", `/workspaces/${t.workspace}/members/${cy.id}`);
    await expect(shareNotes(scope, id, wrote("Late"), "Cy")).rejects.toThrow(/./);
    scope = await be(asha);
    expect([(await lookAt(scope, id)).people.length, (await pollAt(scope, key)).tally.people]).toEqual([4, 3]);
  }, 60_000);

  it("without a connection nothing is lost and it says so", async () => {
    let scope = await be(asha);
    const id = await startLook(scope, "The outage", "Asha"), key = await askPoll(scope, { text: "Did you see it?", answers: ["Yes", "No"], several: false }, "Asha");
    scope = await be(ben);
    const { poll } = await pollAt(scope, key), d = wrote("Fixed fast");
    await ben.offline();
    await expect(shareNotes(scope, id, d, "Ben")).rejects.toThrow(/cannot reach your team/);
    expect(await answerPoll(scope, poll, [0])).toMatch(/cannot reach your team/);
    expect((pollsHere(scope)?.open[0].tally.people)).toBe(0);
    await ben.online();
    await vi.waitFor(async () => { await shareNotes(scope, id, d, "Ben"); }, { timeout: 20_000, interval: 300 });
    expect(await answerPoll(scope, poll, [0])).toBeNull();
    expect([(await lookAt(scope, id)).notes.length, (await pollAt(scope, key)).tally.people]).toEqual([1, 1]);
  }, 60_000);
});
