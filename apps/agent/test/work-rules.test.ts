// A bot's work rules (docs/design/company-and-federation.md § 2, "One trust policy for every source"): one row per source,
// each start | ask | never with results post | hold, read by the one decision (`decideWork`). The defaults are today's
// behaviour; each row decides for its own senders, the least trusting party of a piece of work decides, an app may have a
// row of its own, the portal's notices are never work, and letting remote mail run unattended needs the owner's confirm.
import { describe, expect, it } from "vitest";
import { parseAddress, type Address, type BotAddress } from "@mini/types";
import { DEFAULT_RULES, WORK_SOURCES, checkRules, decideWork, mailGate, resolveRules, rulesKeptAcrossAudience, startsNow, taskGate, threadResults, workGate, type ResolvedRules, type WorkRule, type WorkSourceId, type WorkTask } from "../src/core/work";
import { runTask, startWaiting, type WorkHost, type WorkPortal, type WorkRunResult } from "../src/core/work-run";
import { mailSendPolicy } from "../src/core/mail";
import type { Conversation } from "../src/core/types";

const ME = "usr_me";
const BOT = `bot:${ME}/b1` as BotAddress;
const a = (s: string) => parseAddress(s)!;
const START: WorkRule = { start: "start", results: "post" };
const rules = (rows: Partial<Record<WorkSourceId, WorkRule>> = {}, apps: { app: string; start: WorkRule["start"]; results: WorkRule["results"] }[] = []): ResolvedRules =>
  resolveRules({ botWorkRules: { rows, apps } });
const task = (parties: unknown[], o: Partial<WorkTask> = {}) => ({ assignedBy: a(`user:${ME}`) as Address, trust: "other" as const, parties, ...o });
const NOW_FREE = { start: "now", results: "free" };
const WAIT_ASK = { start: "owner", results: "ask" };

describe("the rows and their defaults", () => {
  it("default to today's behaviour: the owner's work and schedules start and post, everyone else's waits", () => {
    expect(DEFAULT_RULES).toEqual({
      own: START, schedule: START,
      teammate: { start: "ask", results: "hold" }, colleague: { start: "ask", results: "hold" }, app: { start: "ask", results: "hold" },
      org_mail: { start: "ask", results: "hold" }, federated: { start: "ask", results: "hold" },
    });
    const d = rules();
    expect(taskGate(task([{ source: "own" }]), BOT, d)).toMatchObject({ ...NOW_FREE, from: "owner" });
    for (const p of ["teammate", "colleague", "app", "outside", "unknown"]) expect(taskGate(task([{ source: "own" }, { source: p }]), BOT, d), p).toMatchObject(WAIT_ASK);
    expect(workGate({ kind: "trigger" }, BOT, d)).toEqual({ ...NOW_FREE, from: "owner" });
  });

  it("keeps a bot that started on its own for its team or org (before rules) doing so, its results held", () => {
    for (const acceptsFrom of ["team", "org"] as const) {
      const r = resolveRules({ botAcceptsFrom: acceptsFrom });
      expect([r.rows.teammate, r.rows.colleague]).toEqual([{ start: "start", results: "hold" }, { start: "start", results: "hold" }]);
      expect(taskGate(task([{ source: "colleague" }], { assignedBy: a("user:usr_c") }), BOT, r)).toMatchObject({ start: "now", results: "ask" });
    }
    expect(resolveRules({ botAcceptsFrom: "owner" }).rows.colleague.start).toBe("ask");
    // choosing who sees it never changes what starts it: the rules as they stand are kept
    const kept = rulesKeptAcrossAudience({ botAcceptsFrom: "owner" });
    expect(resolveRules({ botAcceptsFrom: "team", botWorkRules: kept }).rows.teammate.start).toBe("ask");
    const legacy = rulesKeptAcrossAudience({ botAcceptsFrom: "team" });
    expect(resolveRules({ botAcceptsFrom: "owner", botWorkRules: legacy }).rows.colleague.start).toBe("start");
    // once set, the rules are what count
    expect(resolveRules({ botAcceptsFrom: "team", botWorkRules: { rows: { colleague: { start: "never", results: "hold" } } } }).rows.colleague.start).toBe("never");
  });
});

describe("each row decides for its own senders", () => {
  const colleague = (parties: unknown[], o: Partial<WorkTask> = {}) => task(parties, { assignedBy: a("user:usr_c"), ...o });

  it("own: the owner's own tasks, their bots and their personal board", () => {
    for (const r of ["ask", "never"] as const) {
      const set = rules({ own: { start: r, results: "post" } });
      expect(taskGate(task([{ source: "own" }]), BOT, set).start).toBe(r === "ask" ? "owner" : "never");
      expect(workGate({ kind: "mail", from: a(`bot:${ME}/other`) }, BOT, set).start).toBe(r === "ask" ? "owner" : "never");
      expect(workGate({ kind: "personal", writers: ["me"], assignedVia: "me" }, BOT, set).start).toBe(r === "ask" ? "owner" : "never");
    }
  });

  it("teammate: a task the owner gave that someone else wrote or edited", () => {
    const parties = [{ source: "own" }, { source: "teammate" }];
    expect(taskGate(task(parties), BOT, rules({ teammate: START }))).toMatchObject(NOW_FREE);
    expect(taskGate(task(parties), BOT, rules({ teammate: { start: "start", results: "hold" } }))).toMatchObject({ start: "now", results: "ask" });
    expect(taskGate(task(parties), BOT, rules({ teammate: { start: "never", results: "hold" } })).start).toBe("never");
  });

  it("colleague: only while the org shares bots", () => {
    const set = rules({ colleague: START });
    expect(taskGate(colleague([{ source: "colleague" }]), BOT, set)).toMatchObject(NOW_FREE);
    expect(taskGate(colleague([{ source: "colleague" }], { sharedBots: false }), BOT, set)).toMatchObject(WAIT_ASK);
    // a colleague the bot's accepts_from does not cover, or anyone else on the board: always waits
    expect(taskGate(colleague([{ source: "outside" }]), BOT, rules({ colleague: START, teammate: START }))).toMatchObject(WAIT_ASK);
  });

  it("app: an app or agent writing for someone, and an app's own row in its place, never above the person's", () => {
    const capital = [{ source: "app", app: "dev.mini.capital" }];
    expect(taskGate(task(capital), BOT, rules())).toMatchObject(WAIT_ASK);
    const set = rules({}, [{ app: "dev.mini.capital", ...START }]);
    expect(taskGate(task(capital), BOT, set)).toMatchObject(NOW_FREE);
    // another app, an agent (no id), or the same app writing for a teammate the owner's rules hold
    expect(taskGate(task([{ source: "app", app: "dev.acme.other" }]), BOT, set)).toMatchObject(WAIT_ASK);
    expect(taskGate(task([{ source: "app" }]), BOT, set)).toMatchObject(WAIT_ASK);
    expect(taskGate(task([...capital, { source: "teammate" }]), BOT, set)).toMatchObject(WAIT_ASK);
    // on a personal board: Team board names the app that wrote and assigned it
    expect(workGate({ kind: "personal", writers: ["app:dev.mini.capital"], assignedVia: "app:dev.mini.capital" }, BOT, set)).toMatchObject(NOW_FREE);
    expect(workGate({ kind: "personal", writers: ["external:dev.mini.capital"], assignedVia: "me" }, BOT, set)).toMatchObject(WAIT_ASK);
    // mail a person's agent wrote for them
    expect(mailGate({ from: a("user:usr_c"), via: "Mini agent" }, BOT, undefined, rules({ org_mail: START }))).toMatchObject(WAIT_ASK);
    expect(mailGate({ from: a("user:usr_c"), via: "Mini agent" }, BOT, undefined, rules({ org_mail: START, app: START }))).toMatchObject(NOW_FREE);
    // the owner's own address with an app or agent writing for them is not the owner's own work
    expect(mailGate({ from: a(`user:${ME}`) }, BOT, undefined, rules())).toMatchObject({ ...NOW_FREE, from: "owner" });
    expect(mailGate({ from: a(`user:${ME}`), via: "dev.acme.tasker" }, BOT, undefined, rules())).toMatchObject(WAIT_ASK);
    expect(mailGate({ from: a(`user:${ME}`), via: "Mini agent" }, BOT, undefined, rules({ app: START }))).toMatchObject({ ...NOW_FREE, from: "trusted" });
  });

  it("org_mail and federated: mail from people in the org, and from other orgs and portals", () => {
    expect(mailGate({ from: a("user:usr_c") }, BOT, undefined, rules({ org_mail: START }))).toMatchObject(NOW_FREE);
    // another org on this portal, or another portal: federated, whatever "Also accept mail from" says for a remote address
    expect(mailGate({ from: a("user:usr_c"), origin: "local" }, BOT, undefined, rules({ org_mail: START }))).toMatchObject(WAIT_ASK);
    expect(mailGate({ from: a("user:alice@other.test") }, BOT, [a("user:alice@other.test")], rules({ org_mail: START }))).toMatchObject(WAIT_ASK);
    const fed = rules({ federated: { start: "start", results: "hold" } });
    expect(mailGate({ from: a("user:alice@other.test") }, BOT, undefined, fed)).toMatchObject({ start: "now", results: "ask" });
    expect(mailGate({ from: a("user:usr_c"), origin: "local" }, BOT, undefined, fed)).toMatchObject({ start: "now", results: "ask" });
    expect(mailGate({ from: a("user:alice@other.test") }, BOT, undefined, rules({ federated: { start: "never", results: "hold" } })).start).toBe("never");
    // "Also accept mail from" starts a local sender; its results follow the row
    expect(mailGate({ from: a("user:usr_c") }, BOT, [a("user:usr_c")], rules({ org_mail: { start: "ask", results: "post" } }))).toMatchObject(NOW_FREE);
  });

  it("schedule: the bot's schedules and triggers", () => {
    expect(workGate({ kind: "trigger" }, BOT, rules({ schedule: { start: "ask", results: "post" } })).start).toBe("owner");
    expect(workGate({ kind: "trigger" }, BOT, rules({ schedule: { start: "never", results: "post" } })).start).toBe("never");
  });

  it("the portal's own notice is never work, whatever the rules say", () => {
    const all = rules(Object.fromEntries(WORK_SOURCES.map((k) => [k, START])));
    const d = mailGate({ from: "system:federation", notice: { code: "not_delivered" } }, BOT, undefined, all);
    expect(d.start).toBe("never");
    expect(startsNow(d, true)).toBe(false);
  });

  it("never lets a portal make someone else's assignment the owner's", () => {
    const all = rules(Object.fromEntries(WORK_SOURCES.map((k) => [k, { start: "start", results: "post" }])));
    expect(taskGate(task([{ source: "own" }], { assignedBy: a("user:usr_c") }), BOT, all)).toMatchObject(WAIT_ASK);
    expect(taskGate(task([{ source: "own" }], { assignedBy: a("user:alice@other.test") }), BOT, rules({ federated: { start: "ask", results: "hold" } }))).toMatchObject(WAIT_ASK);
    expect(taskGate(task([{ source: "made-up" }]), BOT, all)).toMatchObject(WAIT_ASK);
  });

  it("takes the least trusting party of all", () => {
    expect(decideWork([{ kind: "own" }, { kind: "teammate" }, { kind: "colleague" }], rules({ teammate: START, colleague: { start: "never", results: "post" } })).start).toBe("never");
    expect(decideWork([], rules()).start).toBe("owner");
  });
});

describe("setting the rules", () => {
  const before = resolveRules(undefined);
  it("asks the owner to confirm before remote mail may run unattended, and says why", () => {
    const risky = { rows: { federated: START } };
    const refused = checkRules(risky, before);
    expect(refused).toMatchObject({ ok: false, code: "confirm_required", risk: ["federated"] });
    expect(refused.ok ? "" : refused.error).toMatch(/other organisations and portals/);
    expect(checkRules(risky, before, { confirm: true })).toMatchObject({ ok: true, rules: { rows: { federated: START } } });
    // results going out once the owner starts it, or for an address they allowed: the same risk, the same confirm
    expect(checkRules({ rows: { federated: { start: "ask", results: "post" } } }, before)).toMatchObject({ ok: false, code: "confirm_required" });
    expect(checkRules({ rows: { federated: { start: "never", results: "post" } } }, before).ok).toBe(true);
    // starting with results held, or a change that leaves an allowed row allowed, needs no confirm
    expect(checkRules({ rows: { federated: { start: "start", results: "hold" } } }, before).ok).toBe(true);
    expect(checkRules({ rows: { federated: START, own: { start: "ask", results: "post" } } }, rules({ federated: START })).ok).toBe(true);
    // a local row needs none
    expect(checkRules({ rows: { colleague: START, app: START } }, before).ok).toBe(true);
  });

  it("refuses rules that are not rules", () => {
    for (const bad of [null, [], { rows: { nobody: START } }, { rows: { own: { start: "go", results: "post" } } }, { apps: [{ app: "Not An App", ...START }] }, { apps: "x" }]) {
      expect(checkRules(bad, before), JSON.stringify(bad)).toMatchObject({ ok: false, code: "invalid_input" });
    }
    expect(checkRules({ apps: Array.from({ length: 21 }, (_, i) => ({ app: `dev.x.a${i}`, ...START })) }, before).ok).toBe(false);
  });
});

describe("a task's run under the rules", () => {
  function host(t: WorkTask, bot: Partial<Conversation>) {
    const log: string[] = [];
    const ran: string[] = [];
    const portal: WorkPortal = {
      task: async () => JSON.parse(JSON.stringify(t)),
      queue: async () => [t],
      move: async (_id, m) => {
        if (t.work!.state !== m.from) throw Object.assign(new Error("moved"), { code: "conflict" });
        t.work = { state: m.to, wait: m.to === "waiting_owner" ? m.wait ?? "start" : null, host: m.host, claimedAt: 1, error: null, errorCode: m.to === "failed" ? m.code ?? null : null, held: m.run ? { run: m.run, hash: m.reportHash! } : null };
        log.push(`${m.from}>${m.to}${m.code ? `:${m.code}` : m.wait ? `:${m.wait}` : ""}`);
        return JSON.parse(JSON.stringify(t));
      },
      renew: async () => {},
      column: async () => {},
    };
    const m = new Map<string, unknown>();
    const kv = { get: async <T,>(k: string) => m.get(k) as T | undefined, set: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => void m.delete(k) };
    const conv = { id: "b1", title: "Triage", bot: true, createdAt: 0, updatedAt: 0, items: [], history: [], ...bot } as unknown as Conversation;
    const h: WorkHost = {
      portal, kv, owner: ME, bot: async () => conv,
      run: async (_b, prompt): Promise<WorkRunResult> => { ran.push(prompt); return { runId: "run_1", status: "done", text: "Planned." }; },
    };
    return { h, log, ran };
  }
  const capitalTask = (): WorkTask => ({
    id: "t1", title: "Plan the hour", notes: "", assignee: BOT, assignedBy: a(`user:${ME}`), trust: "other", parties: [{ source: "app", app: "dev.mini.capital" }],
    workspaceId: "ws1", projectId: null, column: "todo", depth: 0, work: { state: "claimed", wait: null, host: "h1", claimedAt: 1, error: null },
    bot: { address: BOT, name: "Triage", acceptsFrom: "owner", workspaceId: "ws1" },
  });

  it("runs what an app the owner let start wrote, without their Start, and posts its report", async () => {
    const x = host(capitalTask(), { botWorkRules: { apps: [{ app: "dev.mini.capital", ...START }] } });
    expect(await runTask(x.h, "t1", "h1")).toMatchObject({ outcome: "done" });
    expect(x.log).toEqual(["claimed>running", "running>done"]);
    expect(x.ran).toHaveLength(1);
  });

  it("waits for the owner on that app's task by default", async () => {
    const x = host(capitalTask(), {});
    expect(await runTask(x.h, "t1", "h1")).toEqual({ outcome: "waiting", wait: "start" });
    expect(x.ran).toHaveLength(0);
  });

  it("never runs work its rules never take, its owner's Start included", async () => {
    const x = host(capitalTask(), { botWorkRules: { rows: { app: { start: "never", results: "hold" } } } });
    expect(await runTask(x.h, "t1", "h1")).toMatchObject({ outcome: "failed" });
    expect(x.log).toEqual(["claimed>failed:not_accepted"]);
    const t = capitalTask();
    t.work = { state: "waiting_owner", wait: "start", host: "h1", claimedAt: 1, error: null };
    const y = host(t, { botWorkRules: { rows: { app: { start: "never", results: "hold" } } } });
    expect(await startWaiting(y.h, "t1", "h2")).toMatchObject({ outcome: "failed" });
    expect(y.ran).toHaveLength(0);
  });
});

describe("mail results under the rules", () => {
  it("decides over everyone in the thread: the owner's mail in a thread with a colleague still asks", () => {
    const me = a(`user:${ME}`), colleague = a("user:usr_c"), remote = a("user:alice@other.test");
    expect(threadResults({ from: me }, [me, BOT], BOT, undefined, rules())).toBe("free");
    expect(threadResults({ from: me }, [me, colleague, BOT], BOT, undefined, rules())).toBe("ask");
    const post = rules({ org_mail: { start: "ask", results: "post" } });
    expect(threadResults({ from: me }, [me, colleague, BOT], BOT, undefined, post, { [colleague]: "org" })).toBe("free");
    expect(threadResults({ from: me }, [me, colleague, remote, BOT], BOT, undefined, post, { [colleague]: "org", [remote]: "other.test" })).toBe("ask");
  });

  it("classifies the thread's members by where the portal says they are: another org here, or no word, is outside", () => {
    const me = a(`user:${ME}`), neighbour = a("user:usr_n");
    const post = rules({ org_mail: { start: "ask", results: "post" } });
    // a person of another org on this portal has a local-looking address: the portal's `local` says so
    expect(threadResults({ from: me }, [me, neighbour, BOT], BOT, undefined, post, { [neighbour]: "local" })).toBe("ask");
    // an older portal says nothing, or nothing of this member: outside
    expect(threadResults({ from: me }, [me, neighbour, BOT], BOT, undefined, post)).toBe("ask");
    expect(threadResults({ from: me }, [me, neighbour, BOT], BOT, undefined, post, {})).toBe("ask");
    // letting other orgs' answers go is the federated row's say
    expect(threadResults({ from: me }, [me, neighbour, BOT], BOT, undefined, rules({ org_mail: { start: "ask", results: "post" }, federated: { start: "ask", results: "post" } }), { [neighbour]: "local" })).toBe("free");
  });

  it("lets the answer in the thread go on its own only where the rules let results go", () => {
    const trigger = { messageId: "m1", conversation: "c1", from: a("user:usr_c"), to: BOT, hops: 0, members: [a("user:usr_c"), BOT] };
    const reply = { to: [], subject: "", body: "Hi", replyTo: "m1" };
    expect(mailSendPolicy({ mode: "ask", trigger, input: reply })).toMatchObject({ kind: "reply", ask: true });
    expect(mailSendPolicy({ mode: "ask", trigger: { ...trigger, results: "ask" }, input: reply })).toMatchObject({ kind: "reply", ask: true });
    expect(mailSendPolicy({ mode: "ask", trigger: { ...trigger, results: "free" }, input: reply })).toMatchObject({ kind: "reply", ask: false });
    // new mail is the owner's to approve, whatever the rules say
    expect(mailSendPolicy({ mode: "ask", trigger: { ...trigger, results: "free" }, input: { to: [a("user:usr_x")], subject: "S", body: "B" } })).toEqual({ kind: "ask" });
  });
});
