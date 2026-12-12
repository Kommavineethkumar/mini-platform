// Prompt 18 · skill versions: what a skill carries (version, portal scope), how the run records the skills that
// governed it, and how a recorded version compares with what is live later (superseded / retracted, never replaced).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { describe, expect, it } from "vitest";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { previewContext, reviewFrom } from "../src/core/context-preview";
import { runTurn } from "../src/core/loop";
import { findInterruptedRuns, resumeRun } from "../src/core/resume";
import { asSkillBody, asSkills, skillAttachment, sourceLabel } from "../src/core/skills";
import { matchesRunSkillRead, noteSkill, runSkillStatus, skillFromReadOutput, sortedRunSkills } from "../src/core/skillUse";
import { AgentStore, K } from "../src/core/store";
import type { Conversation, KvStore, Run, RunSkill, SkillInfo } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const team = (name: string, scope: "org" | "workspace" | "project", version: number, scopeId?: string, extra: Partial<SkillInfo> = {}): SkillInfo => ({
  id: scope === "org" ? `team:acme:${name}` : `team:acme:${scope}:${scopeId}:${name}`,
  name,
  description: `${name} at ${scope}`,
  source: "team:acme",
  version,
  scope,
  ...(scopeId ? { scopeId } : {}),
  ...extra,
});

describe("what a skill carries", () => {
  it("keeps the portal version and scope the host sends, and drops malformed ones", () => {
    const [a, b, c] = asSkills({
      skills: [
        { id: "team:acme:ws:ws_1:triage", name: "triage", description: "", source: "team:acme", version: 3, scope: "workspace", scopeId: "ws_1" },
        { id: "profile:notes", name: "notes", description: "", source: "profile" },
        { id: "team:acme:x", name: "x", description: "", source: "team:acme", version: 1.5, scope: "galaxy", scopeId: 7 },
      ],
    });
    expect(a).toMatchObject({ version: 3, scope: "workspace", scopeId: "ws_1" });
    expect(b.version).toBeUndefined();
    expect(b.scope).toBeUndefined();
    expect(c.version).toBeUndefined();
    expect(c.scope).toBeUndefined();
    expect(c.scopeId).toBeUndefined();
  });

  it("names the scope for people", () => {
    expect(sourceLabel("team:acme", "org")).toBe("your team (acme)");
    expect(sourceLabel("team:acme", "workspace")).toMatch(/workspace/);
    expect(sourceLabel("team:acme", "project")).toMatch(/project/);
  });

  it("a /name attachment carries the id, version and scope it was invoked at", () => {
    const att = skillAttachment({ ...team("triage", "project", 2, "p_a"), body: "Steps" });
    expect(att.skill).toMatchObject({ id: "team:acme:project:p_a:triage", version: 2, scope: "project", scopeId: "p_a" });
  });
});

describe("the run's record", () => {
  it("adds each use once and keeps the first version that governed", () => {
    const run: Pick<Run, "skills"> = {};
    const v2 = team("triage", "org", 2);
    noteSkill(run, v2, "listed");
    noteSkill(run, v2, "read");
    noteSkill(run, v2, "read");
    expect(run.skills).toEqual([{ id: v2.id, name: "triage", source: "team:acme", version: 2, scope: "org", uses: ["listed", "read"] }]);
    // republished mid-run: v3 is a separate entry, v2's record is untouched
    noteSkill(run, { ...v2, version: 3 }, "invoked");
    expect(run.skills!.map((s) => [s.version, s.uses])).toEqual([[2, ["listed", "read"]], [3, ["invoked"]]]);
  });

  it("reads the skill back from agent.skill.read.v1 output", () => {
    const listed = [team("triage", "workspace", 4, "ws_1")];
    expect(skillFromReadOutput({ id: listed[0].id, name: "triage", version: 4 }, listed)).toMatchObject({ id: listed[0].id, version: 4, scope: "workspace", scopeId: "ws_1" });
    expect(skillFromReadOutput({ name: "triage" }, listed)).toMatchObject({ id: listed[0].id, version: 4 });
    expect(skillFromReadOutput({ name: "ghost" }, listed)).toBeUndefined();
    expect(skillFromReadOutput("nope", listed)).toBeUndefined();
  });

  it("requires the listed team id and explicit version despite name fallback, while preserving profile reads", () => {
    const pinned = team("triage", "project", 4, "p_a");
    const fallback = team("triage", "org", 4, undefined, { shadowed: true });
    const request = { name: "triage" };
    expect(matchesRunSkillRead(request, { id: pinned.id, version: 4 }, [fallback, pinned])).toBe(true);
    expect(matchesRunSkillRead(request, { id: pinned.id }, [pinned])).toBe(false);
    expect(matchesRunSkillRead(request, { id: fallback.id, version: 4 }, [fallback, pinned])).toBe(false);
    expect(matchesRunSkillRead(request, { id: "profile:triage" }, [])).toBe(true);
  });

  it("orders invoked, then read, then only listed", () => {
    const mk = (name: string, uses: RunSkill["uses"]): RunSkill => ({ id: `profile:${name}`, name, source: "profile", uses });
    expect(sortedRunSkills([mk("b", ["listed"]), mk("a", ["listed"]), mk("c", ["read"]), mk("d", ["listed", "invoked"])]).map((s) => s.name)).toEqual(["d", "c", "a", "b"]);
  });
});

describe("a past run against what is live now", () => {
  const rec: RunSkill = { id: "team:acme:triage", name: "triage", source: "team:acme", version: 2, scope: "org", uses: ["read"] };

  it("current, superseded, retracted, unversioned, unknown", () => {
    expect(runSkillStatus(rec, [team("triage", "org", 2)])).toBe("current");
    expect(runSkillStatus(rec, [team("triage", "org", 3)])).toBe("superseded");
    // v2 retracted, v1 still live: the run followed a retracted version, not v1
    expect(runSkillStatus(rec, [team("triage", "org", 1)])).toBe("retracted");
    // every version retracted
    expect(runSkillStatus(rec, [])).toBe("retracted");
    expect(runSkillStatus({ ...rec, version: undefined, id: "profile:triage", source: "profile" }, [])).toBe("unversioned");
    expect(runSkillStatus(rec, undefined)).toBe("unknown");
  });

  it("the recorded version is never rewritten by a later check", () => {
    const copy = { ...rec };
    runSkillStatus(copy, [team("triage", "org", 9)]);
    expect(copy).toEqual(rec);
  });
});

describe("through the loop", () => {
  const read = { ...action("agent.skill.read.v1", "none", "agent"), appId: "dev.mini.agent" };

  it("lists skills for the run's own workspace and project and records what was offered and read", async () => {
    const skill = { ...team("triage", "project", 5, "p_a"), body: "1. Sort." };
    const p = new FakePlatform({
      actions: [read],
      script: [[tool("t1", "agent__skill__read__v1", { name: "triage" }), done("tool_use")], [text("ok"), done()]],
      invoke: (a) => (a === "agent.skill.read.v1" ? { status: "ok", output: { id: skill.id, name: "triage", version: 5, instructions: "1. Sort." } } : { status: "ok", output: {} }),
    });
    p.skills = [skill];
    const r = await runTurn(p, { text: "hi", options: opts({ scope: { workspace: "ws_1", project: "p_a" } }) });
    expect(p.skillContexts[0]).toEqual({ workspace: "ws_1", project: "p_a" });
    expect(r.run.skillsContext).toEqual({ workspace: "ws_1", project: "p_a" });
    expect(r.run.skills).toEqual([{ id: skill.id, name: "triage", source: "team:acme", version: 5, scope: "project", scopeId: "p_a", uses: ["listed", "read"] }]);
  });

  it("records a /name invocation with the version it was sent at", async () => {
    const skill = { ...team("weekly", "workspace", 2, "ws_1"), body: "Write it." };
    const p = new FakePlatform({ actions: [read], script: [[text("ok"), done()]] });
    p.skills = [skill];
    const r = await runTurn(p, { text: "go", attachments: [skillAttachment(skill)], options: opts() });
    expect(r.run.skills?.find((s) => s.id === skill.id)).toMatchObject({ version: 2, scope: "workspace", uses: expect.arrayContaining(["listed", "invoked"]) });
  });

  it("records nothing when the agent cannot read skills", async () => {
    const p = new FakePlatform({ actions: [], script: [[text("ok"), done()]] });
    p.skills = [{ ...team("triage", "org", 1), body: "x" }];
    const r = await runTurn(p, { text: "hi", options: opts() });
    expect(r.run.skills ?? []).toEqual([]);
  });
});

it("P18 does not pass a replacement team skill body to an active run", async () => {
  const old = { ...team("triage", "project", 1, "p_a"), body: "FIXTURE-v1-guidance" };
  const updated = { ...old, version: 2, body: "FIXTURE-v2-guidance" };
  const read = action("agent.skill.read.v1", "none", "agent");
  const scripts = [
    [tool("first", "agent__skill__read__v1", { name: "triage" }), done("tool_use")],
    [tool("after-update", "agent__skill__read__v1", { name: "triage" }), done("tool_use")],
    [text("Finished using known guidance."), done()],
  ];
  let calls = 0;
  const p = new FakePlatform({ actions: [read], script: scripts, invoke: () => {
    const current = ++calls === 1 ? old : updated;
    return { status: "ok", output: { id: current.id, name: current.name, version: current.version, instructions: current.body } };
  } });
  p.skills = [old];
  const result = await runTurn(p, { text: "Use the project guidance", options: opts({ scope: { workspace: "ws_1", project: "p_a" } }) });
  expect(result.run.skills).toEqual([expect.objectContaining({ id: old.id, version: 1, uses: ["listed", "read"] })]);
  expect(result.run.steps.find(s => s.toolUseId === "after-update")).toMatchObject({ status: "error" });
  expect(JSON.stringify(p.requests)).toContain(old.body);
  expect(JSON.stringify(p.requests)).not.toContain(updated.body);
  expect(JSON.stringify(result.run)).not.toContain(updated.body);
});

it.each(["changed", "unchanged", "unlisted"] as const)("P18 checks the team skill before delegating: %s", async scenario => {
  const original = { ...team("triage", "project", 1, "p_a"), body: "DELEGATE-ORIGINAL-GUIDANCE" };
  const updated = { ...original, version: 2, body: "DELEGATE-REPLACEMENT-GUIDANCE" };
  const scope = { workspace: "ws_1", project: "p_a" };
  const p = new FakePlatform({ actions: [action("agent.skill.read.v1", "none", "agent")], script: [
    [tool("guided-delegate", "delegate", { task: "Sort the synthetic work items", skill: "/triage" }), done("tool_use")],
    [text("Finished."), done()],
    [text("Handled the delegation."), done()],
  ] });
  const listed = scenario === "unlisted" ? [] : [original];
  let lists = 0;
  p.listSkills = async () => (++lists === 1 ? listed : [updated]);
  p.readSkill = async (id, context) => {
    expect(id).toBe(original.id);
    expect(context).toEqual(scope);
    return scenario === "unchanged" ? original : updated;
  };
  const result = await runTurn(p, { text: "Use the project guidance", options: opts({ scope }) });
  const step = result.run.steps.find(s => s.toolUseId === "guided-delegate");
  expect(lists).toBe(1);
  if (scenario === "unchanged") {
    expect(step).toMatchObject({ status: "ok", subRunId: expect.any(String) });
    expect(p.requests[1].messages[0].content).toContain(original.body);
    expect(result.run.skills).toEqual([expect.objectContaining({ version: 1, uses: ["listed", "read"] })]);
  } else {
    expect(step?.subRunId).toBeUndefined();
    expect(p.requests).toHaveLength(2);
    expect(JSON.stringify(p.requests[1].messages)).toContain(
      scenario === "changed" ? "delegated team skill changed" : "No readable skill named triage",
    );
    expect(JSON.stringify(p.requests)).not.toContain(updated.body);
    expect(JSON.stringify(result.run)).not.toContain(updated.body);
    expect(result.run.skills?.some(skill => skill.uses.includes("read"))).not.toBe(true);
  }
});

const botForSkill = (name: string, project: string, workspace = "ws_1"): Conversation => ({
  id: "skill-fixture-bot", title: "Fixture Bot", bot: true, projectId: project, projectWorkspace: workspace, botSkills: [name],
  createdAt: 1, updatedAt: 1, items: [], history: [],
});

it.each(["changed", "unchanged", "retracted"] as const)("P18 checks a bot’s startup team skill: %s", async scenario => {
  const original = { ...team("triage", "project", 1, "p_a"), body: "BOT-ORIGINAL-GUIDANCE" };
  const updated = { ...original, version: 2, body: "BOT-REPLACEMENT-GUIDANCE" };
  const scope = { workspace: "ws_1", project: "p_a" };
  const p = new FakePlatform({ actions: [action("agent.skill.read.v1", "none", "agent")], script: [[text("Done."), done()]] });
  p.skills = [original];
  p.readSkill = async (id, context) => {
    expect(id).toBe(original.id);
    expect(context).toEqual(scope);
    return scenario === "retracted" ? undefined : scenario === "changed" ? updated : original;
  };
  const bot = botForSkill("triage", "p_a");
  await new AgentStore(p.store).saveConversation(bot);
  const result = await runTurn(p, { conversationId: bot.id, text: "Use bot guidance", options: opts({ scope }) });
  if (scenario === "unchanged") {
    expect(result.run.status).toBe("done");
    expect(p.requests[0].system).toContain(original.body);
    expect(result.run.skills).toEqual([expect.objectContaining({ version: 1, uses: ["listed", "read"] })]);
  } else {
    expect(result.run.status).toBe("error");
    expect(result.text).toMatch(/could not verify.*team skill/i);
    expect(p.requests).toEqual([]);
    expect(p.invocations).toEqual([]);
    expect(result.run.skills?.some(skill => skill.uses.includes("read"))).not.toBe(true);
    expect(JSON.stringify(result.run)).not.toContain(updated.body);
  }
});

it("P18 never previews replacement guidance and honors a reviewed instruction to omit it", async () => {
  const original = { ...team("triage", "project", 1, "p_a"), body: "BOT-REVIEWED-GUIDANCE" };
  const updated = { ...original, version: 2, body: "BOT-NOT-REVIEWED" };
  const p = new FakePlatform({ script: [[text("Done."), done()]] });
  const bot = botForSkill("triage", "p_a");
  const options = opts({ scope: { workspace: "ws_1", project: "p_a" } });
  p.skills = [original];
  await new AgentStore(p.store).saveConversation(bot);
  const preview = () => previewContext(p, { text: "Use what I approved", conversation: bot, options });
  const before = await preview();
  const skill = before.items.find(item => item.kind === "skill");
  expect(skill?.label).toBe("triage");
  p.readSkill = async () => updated;
  const after = await preview();
  expect(after.items.some(item => item.kind === "skill")).toBe(false);
  expect(after.denied).toContainEqual({ id: skill?.id, kind: "skill", label: "triage" });

  const result = await runTurn(p, { conversationId: bot.id, text: "Use what I approved", options, contextReview: reviewFrom(before, [], "omit") });
  expect(result.run.status).toBe("done");
  expect(result.run.consumedContext?.leftOut).toContainEqual({ id: skill?.id, label: "triage", reason: "denied" });
  expect(JSON.stringify(p.requests)).not.toContain(updated.body);
});

it.skipIf(!process.env.MINI_P18_HOST)("P18 keeps team skill versions stable through a live Portal update", async () => {
  const { MINI_P18_HOST: binary, MINI_P18_HOST_SHA256: hostHash, MINI_P18_APP_SHA256: appHash,
    MINI_P18_PORTAL: portal, MINI_P18_OPERATOR: operator, MINI_P18_ORG: org, MINI_P18_WORKSPACE: workspace,
    MINI_P18_PROJECT: project, MINI_P18_OTHER_PROJECT: otherProject } = process.env;
  const url = new URL(portal ?? "");
  if (!binary || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash ||
    !/^[0-9a-f]{64}$/.test(appHash ?? "") || !operator || !org || !workspace || !project || !otherProject ||
    url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) {
    throw new Error("Expected a pinned Agent package and disposable Portal.");
  }
  const publish = async (body: string, name = "triage") => {
    const reply = await fetch(`${url.origin}/portal/v1/projects/${project}/skills`, {
      method: "POST", signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${operator}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, description: "Synthetic project instructions", body }),
    });
    expect(reply.ok).toBe(true);
    return (await reply.json()).skill.version;
  };
  const original = "P18_SYNTHETIC_GUIDANCE_ONE", replacement = "P18_SYNTHETIC_GUIDANCE_TWO";
  expect(await publish(original)).toBe(1);
  const app = "dev.mini.agent";
  const open = () => guardedHostFixture(binary, app, (code, message, status) => Object.assign(new Error(message), { code, status }));
  const first = await open(), neighbor = await open();
  type Running = Awaited<ReturnType<typeof first.open>>;
  const verify = async (host: Running) => expect(await host.shell("GET", `/apps/${app}`))
    .toMatchObject({ id: app, sha256: appHash, firstParty: true, enabled: true });
  const connect = async (instance: typeof first, email: string, selected: string, portalOrigin = url.origin) => {
    const host = await instance.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: portalOrigin, email, password: "correct horse" });
    const active = { account, org, workspace: `${account}/${workspace}`, project: selected };
    await host.shell("PUT", "/contexts/active", active);
    const installed = await host.shell("POST", "/apps/install", {
      source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true,
    });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", {
      reviewId: installed.review.id, grants: installed.review.capabilities
        .filter((c: { id: string; autoGranted: boolean }) => !c.autoGranted && ["actions.invoke", "storage.kv"].includes(c.id))
        .map((c: { id: string }) => c.id),
    });
    await verify(host);
    return { host, active };
  };
  const storeOf = async (host: Running, expectedWorkspace: string): Promise<KvStore> => {
    const kv = await host.appKv();
    const write = (op: string, body: object) => host.appRequest("POST", `/cap/storage.kv/${op}`, { ...body, expectedWorkspace });
    return {
      get: key => kv.get(key, expectedWorkspace),
      set: async (key, value) => { await write("setGuarded", { key, value }); },
      compareExchange: (key, before, after) => kv.compareExchange(key, before, after, expectedWorkspace),
      delete: async key => { await write("deleteGuarded", { key }); },
    };
  };
  const list = async (host: Running, context: { workspace: string; project: string }) =>
    asSkills(await host.appRequest("POST", "/cap/actions.invoke/skills", { context }));
  let offline = false;
  let offlineProbes = 0;
  const relay = createServer((incoming, outgoing) => {
    if (offline) {
      offlineProbes++;
      incoming.socket.destroy();
      return;
    }
    const upstream = request({ hostname: url.hostname, port: url.port, path: incoming.url,
      method: incoming.method, headers: { ...incoming.headers, host: url.host } }, reply => {
      outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(outgoing);
    });
    upstream.on("error", () => outgoing.destroy());
    incoming.pipe(upstream);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      relay.once("error", reject);
      relay.listen(0, "127.0.0.1", resolve);
    });
    const address = relay.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture relay.");
    const relayOrigin = `http://127.0.0.1:${address.port}`;
    const author = await connect(first, "rahul@acme.test", project, relayOrigin);
    const other = await connect(neighbor, "priya@acme.test", otherProject);
    const scope = { workspace: author.active.workspace, project };
    const otherScope = { workspace: other.active.workspace, project: otherProject };
    expect((await list(other.host, otherScope)).some(s => s.name === "triage")).toBe(false);
    expect((await list(author.host, scope)).find(s => s.name === "triage")).toMatchObject({ version: 1, scope: "project", scopeId: project });

    const read = action("agent.skill.read.v1", "none", "agent");
    const scripts = [
      [tool("first-read", "agent__skill__read__v1", { name: "triage" }), done("tool_use")],
      [tool("changed-read", "agent__skill__read__v1", { name: "triage" }), done("tool_use")],
      [tool("changed-delegate", "delegate", { task: "Sort the fixture items", skill: "/triage" }), done("tool_use")],
      [text("The active run used only its listed skill."), done()],
      [tool("new-read", "agent__skill__read__v1", { name: "triage" }), done("tool_use")],
      [text("A new run can use its own listed skill."), done()],
    ];
    let calls = 0;
    const realVersions: number[] = [];
    const vault = await storeOf(author.host, scope.workspace);
    const p = Object.assign(new FakePlatform({ actions: [read], script: scripts, invoke: async (_id, input) => {
      if (++calls === 2) {
        expect(await publish(replacement)).toBe(2);
        await author.host.shell("POST", `/accounts/${author.active.account}/refresh`, {});
      }
      // Scripted model and Worker response shape; the actual skill body/version comes from Mini's app capability.
      const body = asSkillBody(await author.host.appRequest("POST", "/cap/actions.invoke/skill", {
        id: (input as { name: string }).name, context: scope,
      }));
      if (!body?.version) throw new Error("Mini did not return the current Portal skill.");
      realVersions.push(body.version);
      return { status: "ok", output: { ...body, instructions: body.body } };
    } }), { store: vault, listSkills: () => list(author.host, scope),
      readSkill: async (id: string) => {
        const body = asSkillBody(await author.host.appRequest("POST", "/cap/actions.invoke/skill", { id, context: scope }));
        expect(body?.version).toBe(2);
        return body;
      },
    });
    const firstRun = await runTurn(p, { text: "Follow the scoped fixture skill.", options: opts({ scope }) });
    expect(firstRun.run.skills).toEqual([expect.objectContaining({ version: 1, scopeId: project, uses: ["listed", "read"] })]);
    expect(firstRun.run.steps.find(s => s.toolUseId === "changed-read")).toMatchObject({ status: "error" });
    const refusedDelegate = firstRun.run.steps.find(s => s.toolUseId === "changed-delegate");
    expect(refusedDelegate?.subRunId).toBeUndefined();
    expect(p.requests).toHaveLength(4);
    expect(JSON.stringify(p.requests[3].messages)).toContain("delegated team skill changed");
    expect(JSON.stringify(p.requests)).toContain(original);
    expect(JSON.stringify(p.requests)).not.toContain(replacement);
    expect(JSON.stringify(firstRun.run)).not.toContain(replacement);
    await other.host.shell("POST", `/accounts/${other.active.account}/refresh`, {});
    expect((await list(other.host, otherScope)).some(s => s.name === "triage")).toBe(false);

    const beforeFresh = p.requests.length;
    const fresh = await runTurn(p, { text: "Use the current scoped fixture skill.", options: opts({ scope }) });
    expect(fresh.run.skills).toEqual([expect.objectContaining({ version: 2, scopeId: project, uses: ["listed", "read"] })]);
    expect(realVersions).toEqual([1, 2, 2]);
    expect(JSON.stringify(p.requests.slice(beforeFresh))).toContain(replacement);
    const restarted = await first.restart();
    expect(restarted.pid).not.toBe(author.host.pid);
    await verify(restarted);
    expect((await restarted.shell("GET", "/contexts")).active).toEqual(author.active);
    const persisted = new AgentStore(await storeOf(restarted, scope.workspace));
    const saved = await persisted.getRun(firstRun.run.id);
    expect(saved?.skills).toEqual(firstRun.run.skills);
    expect(JSON.stringify(saved)).not.toContain(replacement);
    expect((await persisted.getRun(fresh.run.id))?.skills).toEqual(fresh.run.skills);

    const abort = new AbortController();
    let entered = () => {}, release = () => {}, interruptedId = "", seq = 0;
    const paused = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const runningModel = Object.assign(new FakePlatform({
      actions: [read],
      script: [[tool("before-retraction", "agent__skill__read__v1", { name: "triage" }), done("tool_use")], [text("Not dispatched after restart."), done()]],
      invoke: async () => {
        const body = asSkillBody(await restarted.appRequest("POST", "/cap/actions.invoke/skill", { id: "triage", context: scope }));
        expect(body?.version).toBe(2);
        return { status: "ok", output: { ...body, instructions: body?.body } };
      },
    }), { store: await storeOf(restarted, scope.workspace), listSkills: () => list(restarted, scope),
      newId: (prefix: string) => `fixture-resume-${prefix}-${++seq}` });
    runningModel.gate = async () => {
      if (runningModel.requests.length === 2) { entered(); await hold; }
    };
    const inFlight = runTurn(runningModel, { text: "Use the fixture skill before interruption.", signal: abort.signal,
      options: opts({ scope }), onRun: run => { interruptedId = run.id; } }).catch((error: unknown) => error);
    try {
      await Promise.race([paused, inFlight.then(() => { throw new Error("The run did not reach its persisted pause."); })]);
      const checkpoint = await persisted.getRun(interruptedId);
      expect(checkpoint?.resume).toBeDefined();
      expect(checkpoint?.skills).toEqual([expect.objectContaining({ version: 2, uses: ["listed", "read"] })]);
      const reopened = await first.restart();
      expect(reopened.pid).not.toBe(restarted.pid);
      abort.abort();
      release();
      await inFlight;
      await verify(reopened);
      const disk = await storeOf(reopened, scope.workspace);
      const interrupted = new AgentStore(disk);
      const found = await findInterruptedRuns(interrupted, Date.now() + 31_000);
      expect(found.some(run => run.id === interruptedId)).toBe(true);
      const before = await interrupted.getRun(interruptedId);
      expect(before?.status).toBe("interrupted");

      const fresh = async () => asSkills(await reopened.appRequest("POST", "/cap/actions.invoke/skillsForResume", { context: scope }));
      const resumer = Object.assign(new FakePlatform({ actions: [read] }), {
        store: disk, listSkills: () => list(reopened, scope), listSkillsForResume: fresh,
      });
      expect(await fresh()).toEqual(expect.arrayContaining([expect.objectContaining({ name: "triage", version: 2 })]));

      offline = true;
      try {
        expect((await list(reopened, scope)).some(skill => skill.name === "triage" && skill.version === 2)).toBe(true);
        await expect(resumeRun(resumer, interruptedId)).rejects.toThrow(/Start a new run/);
        expect(offlineProbes).toBeGreaterThan(0);
        expect(await interrupted.getRun(interruptedId)).toEqual(before);
        expect(resumer.requests).toEqual([]);
        expect(resumer.invocations).toEqual([]);
      } finally {
        offline = false;
      }
      expect(await fresh()).toEqual(expect.arrayContaining([expect.objectContaining({ name: "triage", version: 2 })]));

      const retraction = await fetch(`${url.origin}/portal/v1/projects/${project}/skills/triage`, {
        method: "DELETE", signal: AbortSignal.timeout(5000), headers: { Authorization: `Bearer ${operator}` },
      });
      expect(retraction.ok).toBe(true);
      // Normal browsing still shows v2 from cache; Resume must not trust it.
      expect((await list(reopened, scope)).some(skill => skill.name === "triage" && skill.version === 2)).toBe(true);
      expect((await fresh()).some(skill => skill.name === "triage")).toBe(false);
      await expect(resumeRun(resumer, interruptedId)).rejects.toThrow(/Start a new run/);
      expect(await interrupted.getRun(interruptedId)).toEqual(before);
      expect(resumer.requests).toEqual([]);
      expect(resumer.invocations).toEqual([]);

      const name = "startup-check";
      const firstGuide = "P18_SYNTHETIC_BOT_START_ONE";
      const secondGuide = "P18_SYNTHETIC_BOT_START_TWO";
      expect(await publish(firstGuide, name)).toBe(1);
      await reopened.shell("POST", `/accounts/${author.active.account}/refresh`, {});
      const bot = botForSkill(name, project, scope.workspace);
      await interrupted.saveConversation(bot);
      let v2Published = false;
      const launch = Object.assign(new FakePlatform({ actions: [read], script: [[text("Fixture done."), done()]] }), {
        store: disk, listSkills: () => list(reopened, scope), newId: (prefix: string) => `fixture-bot-${prefix}-${++seq}`,
        readSkill: async (id: string) => {
          if (!v2Published) {
            expect(await publish(secondGuide, name)).toBe(2);
            await reopened.shell("POST", `/accounts/${author.active.account}/refresh`, {});
            v2Published = true;
          }
          const body = asSkillBody(await reopened.appRequest("POST", "/cap/actions.invoke/skill", { id, context: scope }));
          expect(body).toMatchObject({ version: 2, body: secondGuide });
          return body;
        },
      });
      const launchRun = () => runTurn(launch, { conversationId: bot.id, text: "Start fixture bot.", options: opts({ scope }) });
      const blocked = await launchRun();
      expect(blocked.run).toMatchObject({ status: "error", reason: "context_blocked" });
      expect(launch.requests).toEqual([]);
      expect(launch.invocations).toEqual([]);
      expect(JSON.stringify(await interrupted.getRun(blocked.run.id))).not.toContain(secondGuide);
      // Re-use the normal explicit recovery for a failed bot turn. The held claim must name this ended run.
      const claim = await disk.get(K.lock(bot.id));
      expect(claim).toMatchObject({ id: blocked.run.id, sealed: expect.anything() });
      expect(await interrupted.recoverBotLock(bot.id, claim)).toBe(true);
      const current = await launchRun();
      expect(current.run.status).toBe("done");
      expect(launch.requests).toHaveLength(1);
      expect(launch.requests[0].system).toContain(secondGuide);
      expect(current.run.skills?.some(s => s.name === name && s.version === 2 && s.uses.includes("read"))).toBe(true);
    } finally {
      abort.abort();
      release();
      await inFlight;
    }
  } finally {
    await Promise.all([first.close(), neighbor.close()]);
    relay.closeAllConnections();
    await new Promise<void>(resolve => relay.close(() => resolve()));
  }
}, 25000);
