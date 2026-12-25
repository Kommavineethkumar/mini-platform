// @vitest-environment happy-dom
// Team rules while several people are at the same task or the same rules in one moment, on one real Portal (tools/e2e/two-people.ts):
// a rule does its work once, and what a teammate does between its look and its write stays.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/teamRulesTogether.e2e.test.ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabScope, ContextsTree } from "@mini/types";
import type { Rule, Step, When } from "@mini/types/teamRules";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
/** `meanwhile`: what somebody else does just before this window's next change to a task, a poll or a look back reaches the Portal. */
const as = vi.hoisted(() => ({ call: null as Call | null, meanwhile: null as (() => Promise<unknown>) | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    const first = method === "PATCH" || path.includes("/asked/ops") ? as.meanwhile : null;
    if (first) { as.meanwhile = null; await first(); }
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) {
      const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 502);
      throw new m.HostError(status, { code: status >= 500 ? "upstream_error" : "failed", message: String(e), ...(String(e).includes('"field_conflict"') ? { detail: { reason: "field_conflict" } } : {}) } as never);
    }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { looksOf, noteKey, noteValue } from "@mini/types/lookBacks";
import { pollPickId, pollPickValue, pollsOf } from "@mini/types/teamPolls";
import { coreRoomPath, readCoreRoom } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { apps, connection, contexts } from "./store";
import { takeRules } from "./ruleElsewhere";
import { handQuietly, newClientId } from "./itemThread";
import { momentTaps } from "./sharedItems";
import { readTask, resetRulesForTests, runRule, undoRun } from "./teamRulesRun";
import { dropRule, keepRule, readRules } from "./teamRulesStore";

describe.skipIf(!process.env.MINI_E2E_BINARY)("in the same moment", () => {
  type Team = Awaited<ReturnType<typeof team>>;
  type One = ReturnType<Team["of"]>;
  let t: Team, asha: One, ben: One, cy: One, scope: CollabScope, n = 0;
  beforeAll(async () => { t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cy"], apps: [] }); [asha, ben, cy] = ["Asha", "Ben", "Cy"].map((x) => t.of(x)) as [One, One, One]; }, 120_000);
  afterAll(async () => { await t?.end(); });
  beforeEach(async () => { as.meanwhile = null; scope = await be(ben); for (const r of (await readRules(scope)).rules) await dropRule(scope, r); });

  /** This window is now theirs. */
  const be = async (p: One): Promise<CollabScope> => {
    as.call = p.call as Call; localStorage.clear(); resetRulesForTests(); connection.value = "online"; apps.value = [];
    contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
    const s = activeTeamScope.value;
    if (!s) throw new Error("no team");
    return s;
  };
  const board = (p: One) => `/portal/${p.account}/workspaces/${scope.workspaceId?.split("/")[1]}`;
  const titles = async () => ((await asha.call("GET", `${board(asha)}/board`)) as { tasks: { title: string }[] }).tasks.map((x) => x.title);
  const task = async (title: string, more: object = {}) => ((await asha.call("POST", `${board(asha)}/tasks`, { title, ...more })) as { task: { id: string } }).task.id;
  const changes = (p: One, id: string, patch: object) => p.call("PATCH", `/portal/${p.account}/tasks/${id}`, patch);
  /** What a task looks like to Asha. */
  const seen = async (id: string) => ((await asha.call("GET", `/portal/${asha.account}/tasks/${id}`)) as { task: { assignee: string | null; column: string; labels: string[] } }).task;
  const ruleOn = async (when: When, ...does: Step[]): Promise<Rule> => { const { id } = await keepRule(scope, { when, does }, null), r = (await readRules(scope)).rules.find((x) => x.id === id); if (!r) throw new Error("no rule"); return r; };
  const rule = (...does: Step[]): Promise<Rule> => ruleOn({ on: "added" }, ...does);
  const runs = async (r: Rule, id: string) => { const now = await readTask(ben.account, id); if (!now) throw new Error("no task"); return runRule(scope, r, `e2e ${id}`, { item: { app: "dev.mini.teamboard", key: id, title: now.title }, words: now.title, now }, true); };
  const did = async (id: string) => { const r = (await readRules(scope)).runs.find((x) => x.item.key === id); if (!r) throw new Error("nothing was done"); return r; };
  const to = (p: One) => ({ id: p.id, name: p.name });

  it("what a rule hands over starts no rule about things that are handed over", async () => {
    const heard: unknown[] = [], tap = (_: unknown, m: unknown) => { heard.push(m); };
    momentTaps.add(tap);
    try {
      const plan = (key: string) => ({ scope, appId: "dev.mini.notes", key, title: "Offsite plan" });
      expect(await handQuietly(plan("n-1"), to(cy), "A rule of the team did this.", newClientId(), "Team rule")).toMatchObject({ ok: true });
      expect(heard).toEqual([]);
      expect(await handQuietly(plan("n-2"), to(cy), "Please finish it", newClientId())).toMatchObject({ ok: true });
      expect(heard).toEqual([{ m: "handed", to: to(cy) }]);
    } finally { momentTaps.delete(tap); }
  });
  it("two computers of one person that hear of the same task do it once", async () => {
    const r = await rule({ do: "task", title: "Check it", to: "none" }), id = await task(`Page ${++n}`);
    expect((await Promise.all([runs(r, id), runs(r, id), runs(r, id)])).filter(Boolean)).toHaveLength(1);
    expect((await titles()).filter((x) => x === `Check it: Page ${n}`)).toHaveLength(1);
  });

  it("two people who add the same rule at once have it once", async () => {
    const words = { when: { on: "done" as const }, does: [{ do: "shelf" as const }] };
    const both = await Promise.allSettled([keepRule(scope, words, null), keepRule(scope, words, null), takeRules(scope, [words])]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(both.flatMap((x) => (x.status === "rejected" ? [(x.reason as Error).message] : [])).every((m) => /^Your team has (this rule|these rules) already\.$/.test(m))).toBe(true);
    expect((await readRules(scope)).rules).toHaveLength(1);
  });

  it("a label a teammate puts on in that moment stays, beside the rule's", async () => {
    const r = await rule({ do: "label", label: "Urgent" }), id = await task(`Page ${++n}`, { labels: ["Web"] });
    as.meanwhile = () => changes(cy, id, { labels: ["Web", "Client"] });
    await runs(r, id);
    expect((await seen(id)).labels).toEqual(["Web", "Client", "Urgent"]);
    as.meanwhile = () => changes(cy, id, { labels: ["Web", "Client", "Urgent", "Paid"] });
    expect(await undoRun(scope, await did(id))).toBe("What the rule did is taken back");
    expect((await seen(id)).labels).toEqual(["Web", "Client", "Paid"]);
  });

  it("whoever a teammate gives the task to in that moment keeps it, from the rule and from its Undo", async () => {
    const r = await rule({ do: "give", to: to(asha) }), one = await task(`Page ${++n}`), two = await task(`Page ${++n}`);
    as.meanwhile = () => changes(cy, one, { assignee: `user:${cy.id}` });
    await runs(r, one);
    expect([(await seen(one)).assignee, (await did(one)).steps[0]?.words]).toEqual([`user:${cy.id}`, "Not given to Asha: somebody else passed it on meanwhile"]);
    await runs(r, two);
    expect((await seen(two)).assignee).toBe(`user:${asha.id}`);
    as.meanwhile = () => changes(asha, two, { assignee: `user:${cy.id}` });
    expect(await undoRun(scope, await did(two))).toBe("Nothing was taken back: somebody has changed it since");
    expect([(await seen(two)).assignee, (await did(two)).state]).toEqual([`user:${cy.id}`, "done"]);
  });

  it("a task a teammate moves on in that moment stays where they put it", async () => {
    const { place } = await readRules(scope), [first, second, third] = place.columns;
    if (!first || !second || !third) throw new Error("columns");
    const r = await rule({ do: "move", column: second }), one = await task(`Page ${++n}`), two = await task(`Page ${++n}`);
    as.meanwhile = () => changes(cy, one, { column: third.id });
    await runs(r, one);
    expect((await seen(one)).column).toBe(third.id);
    await runs(r, two);
    expect((await seen(two)).column).toBe(second.id);
    as.meanwhile = () => changes(cy, two, { column: third.id });
    expect(await undoRun(scope, await did(two))).toMatch(/^Nothing was taken back/);
    expect((await seen(two)).column).toBe(third.id);
  });

  it("a question of a rule stays with its answer when a teammate answers while it is taken back, and so does a look back", async () => {
    /** What Cy's window writes into the room of polls and look backs. */
    const says = async (id: string, value: unknown) => {
      const at = ((await cy.call("GET", "/contexts")) as ContextsTree).active, path = coreRoomPath({ ...scope, account: at?.account ?? "", workspaceId: at?.workspace ?? "" }, "asked", "/ops") ?? "";
      expect(((await cy.call("POST", path.replace(/^\/api\/v1/, ""), { session: "e2e-cy", ops: [{ op: "set", id, value }] })) as { applied: unknown[] }).applied).toHaveLength(1);
    };
    const asked = async () => (await readCoreRoom(scope, "asked"))?.entries ?? [], polls = async () => pollsOf(await asked(), Date.now()).open, looks = async () => looksOf(await asked(), Date.now()).open;
    const q = await ruleOn({ on: "time", each: "week", day: 1 }, { do: "ask", text: "Which day?", answers: ["Mon", "Tue"], days: 2 }), one = await task(`Page ${++n}`), two = await task(`Page ${++n}`);
    await runs(q, one);
    const [poll] = await polls();
    if (!poll) throw new Error("nobody was asked");
    as.meanwhile = () => says(pollPickId(poll.poll, cy.id), pollPickValue(poll.poll, [1]));
    expect(await undoRun(scope, await did(one))).toBe("Nothing was taken back: somebody has changed it since");
    expect((await polls()).map((c) => c.tally.picked)).toEqual([[[], [cy.id]]]);

    const l = await ruleOn({ on: "done" }, { do: "look" });
    await runs(l, two);
    const [look] = await looks();
    if (!look) throw new Error("no look back");
    as.meanwhile = () => says(noteKey(look.look.id, cy.id, "n1"), noteValue({ part: "well", text: "The page", byName: "Cy", asked: Date.now() }));
    expect(await undoRun(scope, await did(two))).toBe("Nothing was taken back: somebody has changed it since");
    expect((await looks()).map((x) => x.notes.map((y) => y.text))).toEqual([["The page"]]);
  });
});
