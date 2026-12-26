// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { PortalError } from "./host";
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { agentRehearsalConfig } from "@mini/types";
import { clearPortalGetCache, setAccount, type ManagedAgentService } from "./portal";
import { PrepareRehearsalShare } from "./sections/PrepareRehearsalShare";
import { AgentRehearsalReview } from "./sections/AgentRehearsalReview";
import { suite } from "./strategyRehearsal";

// Untyped JSON as decoded from the portal wire (JSON.parse's own return type).
type Wire = ReturnType<typeof JSON.parse>;

function need<T>(v: T | null | undefined, what: string): T {
	if (v == null) throw new Error(`missing ${what}`);
	return v;
}

const fx = vi.hoisted(() => {
  const receipts = new Map<string, unknown>();
  const context = { workspace:"fixture-host" };
  const device: {
    lastKey?:string;
    host?: {
      get: (key:string, workspace?:string) => Promise<Wire>;
      compareExchange: (key:string, expected:unknown, next:unknown, workspace?:string) => Promise<boolean>;
    };
  } = {};
  return { request:vi.fn(), receipts, context, device, kv:{
    get:vi.fn(async (key: string, workspace?:string) => device.host ? device.host.get(key,workspace) : receipts.get(key)),
    compareExchange:vi.fn(async (key: string, expected:unknown, next:unknown, workspace?:string) => {
      device.lastKey = key;
      if (device.host) return device.host.compareExchange(key,expected,next,workspace);
      if (JSON.stringify(receipts.get(key)) !== JSON.stringify(expected)) return false;
      if (next === undefined) receipts.delete(key); else receipts.set(key, structuredClone(next));
      return true;
    }),
  }};
});
vi.mock("@mini/sdk", async orig => ({ ...(await orig<object>()), mini: { context:fx.context, kv:fx.kv, portal: { request: fx.request } } }));
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); setAccount(""); clearPortalGetCache(); fx.request.mockReset(); fx.receipts.clear(); fx.device.host = undefined; fx.device.lastKey = undefined; fx.context.workspace = "fixture-host"; });
const text = () => root.textContent ?? "";
const click = async (label: string | RegExp) => {
  const find = () => [...root.querySelectorAll("button")].find(b => label instanceof RegExp ? label.test(b.textContent ?? "") : b.textContent?.trim() === label);
  await vi.waitFor(() => expect(find()?.disabled, text()).toBe(false));
  await act(async () => { find()?.click(); });
};
const show = async (account: string, person: string, workspace: string, canReceive: boolean,
  renderFollowUp?: Parameters<typeof AgentRehearsalReview>[0]["renderFollowUp"]) => {
  setAccount(account);
  await act(async () => { render(h(AgentRehearsalReview, { key:[account,workspace,person].join("/"), account, person, workspace,
    workspaceName: workspace, canReceive, renderFollowUp, onClose: vi.fn() }), root); });
};
const evidence = () => root.querySelector('[aria-label="Opened rehearsal"]');
const editor = () => root.querySelector<HTMLTextAreaElement>("textarea");
const typeFeedback = async (value: string) => {
  const field = await vi.waitFor(() => { expect(editor()).not.toBeNull(); return need(editor(), "editor()"); });
  await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
};
const buttonInEvidence = (title: string) => [...(evidence()?.querySelectorAll("button") ?? [])].some(b => b.textContent === title);

it("does not show a previously opened comparison after the selected actor changes during a read", async () => {
  const row = { id: "asr_fixture", service: { id: "svc", name: "Old private rehearsal", revision: 1 }, decision: null, publishedAt: 1, otherWorkspaceName: "Other" };
  let giveLate!: (result: unknown) => void;
  fx.request.mockImplementation((account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/asr_fixture")) return new Promise(resolve => { giveLate = resolve; });
    return Promise.resolve({ rehearsals: account === "a" ? [row] : [], nextBefore: null });
  });
  await show("a", "a-person", "workspace-a", true);
  await click(/Open Old private rehearsal/);
  await vi.waitFor(() => expect(giveLate).toBeTypeOf("function"));
  await show("b", "b-person", "workspace-b", true);
  await act(async () => { giveLate({ publication: { ...row, reviewer: { id:"a-person" }, reviewerWorkspace: { id:"workspace-a" } }, decision:null }); });
  await vi.waitFor(() => expect(text()).toContain("No rehearsals in this list."));
  expect(text()).not.toContain("Old private rehearsal");
  expect(evidence()).toBeNull();
});

it("does not record a pilot recommendation from a cancelled confirmation", async () => {
  const row = { id:"asr_pilot_fixture", service:{ id:"svc", name:"Pilot rehearsal", revision:2 }, decision:null, publishedAt:1 };
  const configs = { current:agentRehearsalConfig("standard"), candidate:agentRehearsalConfig("codex-wire") };
  const publication = { ...row, published:true, portalVerifiedReplay:false, failed:false, incomplete:false,
    author:{ id:"author", name:"Author" }, reviewer:{ id:"reviewer", name:"Reviewer" },
    providerWorkspace:{ id:"eng", name:"Engineering" }, reviewerWorkspace:{ id:"ops", name:"Operations" },
    comparisonDigest:"a".repeat(64), reviewBinding:"b".repeat(64),
    comparison:{ fixtureDigest:"c".repeat(64), names:{ current:"standard", candidate:"codex-wire" }, configs, rows:[] } };
  const plan = { kind:"mini.agent.synthetic-pilot-plan.v1", state:"draft_only", publicationId:row.id, serviceId:"svc", serviceRevision:2,
    comparisonDigest:publication.comparisonDigest, fixtureDigest:publication.comparison.fixtureDigest, reviewBinding:publication.reviewBinding,
    planDigest:"d".repeat(64), acknowledgmentRecordedAt:2, people:{ owner:{ userId:"author", workspaceId:"eng" },
      independentReviewer:{ userId:"reviewer", workspaceId:"ops" } }, cases:[], lanes:configs,
    limits:{ mode:"offline_fixtures_only", attemptsPerCasePerLane:1, maxFixtureAttempts:0, liveProviderCalls:0, productionTraffic:0, workspaceWrites:0 },
    stopWhen:["service_or_participant_changed","required_check_failed","unexpected_unconfirmed_usage","fixture_limits_exceeded","live_access_required"],
    onStop:"leave_current_configuration_unchanged", requiresSeparateDecisions:["owner","independentReviewer"], portalVerifiedReplay:false };
  const saved = { plan, sharedAt:3, current:true, executionAuthorized:false, yourRole:"independentReviewer", state:"awaiting_decisions" };
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { ...saved, canDecide:false, decisions:[{ role:"independentReviewer", choice:"recommend", recordedAt:4 }] };
    if (path.endsWith("/pilot-plan")) return { ...saved, canDecide:true, decisions:[] };
    if (path.endsWith(row.id)) return { publication, decision:null, pilotPlanVersion:1 };
    return { rehearsals:[row], nextBefore:null };
  });
  const posts = () => fx.request.mock.calls.filter(call => call[1] === "POST");
  await show("recipient", "reviewer", "ops", true);
  await click(/Open Pilot rehearsal/);
  await click("Check saved pilot plan");
  await click("Recommend this pilot plan");
  const fieldset = need(root.querySelector('[aria-label="Confirm pilot plan action"]'), "pilot confirmation");
  const button = (label: string) => need([...fieldset.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  await act(async () => { button("Cancel").click(); button("Confirm pilot Recommend").click(); });
  expect(posts()).toEqual([]);
  await click("Recommend this pilot plan");
  await click("Confirm pilot Recommend");
  await vi.waitFor(() => expect(text()).toContain("Reviewer: Recommend"));
  expect(posts()).toEqual([["recipient", "POST", `/agent-service-rehearsals/${row.id}/pilot-plan-decision`, { planDigest:plan.planDigest, choice:"recommend" }]]);
});

it.each(["Cancel decision", "Close"])("retires a rehearsal decision after %s before repaint and posts only the latest fresh feedback", async (dismiss) => {
  const row = { id: "asr_current", service: { id: "svc", name: "Current rehearsal", revision: 2 },
    decision: null, publishedAt: 1, otherWorkspaceName: "Engineering" };
  const publication = { ...row, published: true, portalVerifiedReplay: false, failed: false, incomplete: false,
    author: { id: "author", name: "Author" }, reviewer: { id: "reviewer", name: "Reviewer" },
    providerWorkspace: { id: "eng", name: "Engineering" }, reviewerWorkspace: { id: "ops", name: "Operations" },
    comparisonDigest: "a".repeat(64), reviewBinding: "b".repeat(64),
    comparison: { fixtureDigest: "c".repeat(64), names: { current: "standard", candidate: "codex-wire" },
      configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") }, rows: [] },
  };
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (method === "POST") return { decision: { publicationId: row.id, reviewBinding: publication.reviewBinding,
      reviewer: publication.reviewer, decision: "request_changes", feedback: body.feedback, recordedAt: 2 } };
    if (path.endsWith(`/${row.id}`)) return { publication, decision: null, feedbackVersion: 1 };
    return { rehearsals: [row], nextBefore: null };
  });
  const button = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  const posts = () => fx.request.mock.calls.filter(c => c[1] === "POST");
  await show("receiver", "reviewer", "ops", true);
  await click(/Open Current rehearsal/);
  await click("Request changes");
  await typeFeedback("Discard this private note.");
  const oldConfirm = button("Confirm decision");
  await act(async () => {
    button(dismiss).click();
    oldConfirm.click();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  });
  expect(posts()).toHaveLength(0);
  expect(fx.receipts.size).toBe(0);
  if (dismiss === "Close") {
    await act(async () => { render(null, root); });
    await show("receiver", "reviewer", "ops", true);
    await click(/Open Current rehearsal/);
  }
  await click("Request changes");
  expect(editor()?.value).toBe("");
  await typeFeedback("Earlier words");
  await act(() => {
    const field = need(editor(), "feedback");
    field.value = "Confirm the pilot evidence first.";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const confirm = button("Confirm decision");
    confirm.click(); confirm.click();
  });
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[2]).toBe(`/agent-service-rehearsals/${row.id}/decision`);
  expect(posts()[0]?.[3]).toMatchObject({ decision: "request_changes", feedback: "Confirm the pilot evidence first." });
});

it("keeps an unconfirmed reviewer decision locked across reopening and reads back a late receipt before dismissing", async () => {
  const row = { id: "asr_saved", service: { id: "svc", name: "Saved release rehearsal", revision: 2 },
    decision: null, publishedAt: 1, otherWorkspaceName: "Engineering" };
  const publication = { ...row, published: true, portalVerifiedReplay: false, failed: false, incomplete: false,
    author: { id: "author", name: "Author" }, reviewer: { id: "reviewer", name: "Reviewer" },
    providerWorkspace: { id: "eng", name: "Engineering" }, reviewerWorkspace: { id: "ops", name: "Operations" },
    comparisonDigest: "a".repeat(64), reviewBinding: "b".repeat(64),
    comparison: { fixtureDigest: "c".repeat(64), names: { current: "standard", candidate: "codex-wire" },
      configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") }, rows: [] },
  };
  let recorded = false;
  const decision = { publicationId: row.id, reviewBinding: publication.reviewBinding, reviewer: publication.reviewer,
    decision: "request_changes", recordedAt: 2 };
  fx.request.mockImplementation((_account, method, path) => {
    if (method === "POST") return Promise.reject({ code: "network_error", status: 0, message: "Fixture lost reply before receipt visible" });
    if (path.endsWith(`/${row.id}`)) return Promise.resolve({ publication, decision: recorded ? decision : null });
    return Promise.resolve({ rehearsals: [row], nextBefore: null });
  });
  const reopen = async () => {
    await act(async () => { render(null, root); });
    await show("receiver", "reviewer", "ops", true);
    await click(/Open Saved release rehearsal/);
  };
  await reopen();
  await click("Request changes");
  expect(editor()).toBeNull(); // A legacy Portal still accepts a note-free decision.
  await click("Confirm decision");
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Decision not confirmed"));
  expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(1);
  await reopen();
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Decision not confirmed"));
  expect(buttonInEvidence("Acknowledge")).toBe(false);
  await click("Check whether the decision was saved");
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Stop checking this decision"));
  expect(text()).toContain("The original request might still arrive.");
  recorded = true;
  await click("Stop checking this decision");
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Changes requested"));
  expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(1);
  await vi.waitFor(() => expect(fx.receipts.size).toBe(0));
});

const select = async (title: string, value: string) => {
  const find = () => [...root.querySelectorAll("label")].find(el => el.textContent?.startsWith(title))?.querySelector("select");
  await vi.waitFor(() => expect([...find()?.options ?? []].some(o => o.value === value)).toBe(true));
  await act(async () => { const el = need(find(), "find()"); el.value = value; el.dispatchEvent(new Event("change", { bubbles:true })); });
};
const ownerService = (author: string, workspace: string, teams: {id:string;name:string}[], id = "svc_fixture"): ManagedAgentService => ({
  id, name:"Release review", revision:2, team:{id:workspace,name:"Engineering"}, owner:{id:author,name:"Priya"},
  leadTimeDays:2, requiredInputs:"Release", output:"Review", excludes:"Deployment", retired:false, canRevise:true,
  requesterWorkspaceIds:teams.map(t => t.id),
});
const showPrepare = async (account: string, person: string, workspace: string, service: ManagedAgentService, teams: {id:string;name:string}[]) => {
  setAccount(account);
  await act(async () => { render(h(PrepareRehearsalShare, { key:[account,person,workspace,service.id,service.revision].join("/"),
    account, person, workspace, service, teams, onClose: vi.fn() }), root); });
};
const loadFile = async (contents: string) => {
  const input = need(root.querySelector<HTMLInputElement>('input[type="file"]'), "root.querySelector<HTMLInputElement>('input[type=\"");
  Object.defineProperty(input, "files", { configurable:true, value:{ item:() => ({
    size:Buffer.byteLength(contents), text:() => Promise.resolve(contents),
  }) } });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles:true })); });
};

it.each(["late failure", "late success", "retired view"] as const)(
  "shows local file progress for only the current rehearsal selection (%s)", async mode => {
    const team = {id:"support", name:"Support"};
    const service = ownerService("owner", "eng", [team]);
    const contents = JSON.stringify({
      kind: "mini.agent.shadow-rehearsal.v1", fixtureDigest: "a".repeat(64),
      names: { current: "standard", candidate: "codex-wire" },
      configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") },
      rows: suite.map(row => ({ id:row.id, team:row.team })),
    });
    const mutations = fx.kv.compareExchange.mock.calls.length;
    let resolve!: (value: string) => void;
    let reject!: (error: Error) => void;
    const earlier = new Promise<string>((ok, fail) => { resolve = ok; reject = fail; });
    const pick = async (name: string, read: () => Promise<string>) => {
      const picker = need(root.querySelector<HTMLInputElement>('input[type=file]'), "local file picker");
      const file = new File([contents], name, { type:"application/json" });
      Object.defineProperty(file, "text", { value: read });
      Object.defineProperty(picker, "files", { configurable:true, value:[file] });
      await act(() => { picker.dispatchEvent(new Event("change", { bubbles:true })); });
    };
    const caption = () => root.querySelector(".mini-file-n")?.textContent;
    await showPrepare("author", "owner", "eng", service, [team]);
    expect(caption()).toBe("No file chosen");
    await pick("private-first-comparison.json", () => earlier);
    expect.soft(caption()).toBe("Reading file on this device…");
    expect(text()).not.toContain("private-first-comparison.json");
    expect(fx.request).not.toHaveBeenCalled();

    if (mode === "late failure") {
      let currentRead!: (value: string) => void;
      const second = new Promise<string>(ok => { currentRead = ok; });
      await pick("private-second-comparison.json", () => second);
      expect.soft(caption()).toBe("Reading file on this device…");
      await act(async () => { reject(new Error("Old local read failed")); await earlier.catch(() => {}); });
      expect.soft(caption()).toBe("Reading file on this device…");
      expect(text()).not.toContain("Old local read failed");
      await act(async () => { currentRead(contents); await second; });
      expect(caption()).toBe("Offline rehearsal loaded. Nothing shared.");
    } else if (mode === "late success") {
      await pick("private-invalid-comparison.json", () => Promise.resolve("not json"));
      expect.soft(caption()).toBe("File not loaded");
      await act(async () => { resolve(contents); await earlier; });
      expect(caption()).toBe("File not loaded");
      expect(text()).not.toContain("Offline rehearsal loaded. Nothing shared.");
    } else {
      await showPrepare("other", "another-owner", "another-team", ownerService("another-owner", "another-team", [team]), [team]);
      await act(async () => { resolve(contents); await earlier; });
      expect(caption()).toBe("No file chosen");
      expect(text()).not.toContain("Offline rehearsal loaded. Nothing shared.");
    }
    expect(text()).not.toContain("private-second-comparison.json");
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.kv.compareExchange.mock.calls).toHaveLength(mutations);
  },
);

it("never replaces the selected team's reviewers with a delayed earlier team response", async () => {
  const teams = [{id:"first",name:"First team"},{id:"second",name:"Second team"}];
  const service = ownerService("owner", "eng", teams);
  let giveLate!: (page: unknown) => void;
  const page = (id:string, name:string) => ({service, reviewerWorkspace:{id,name}, reviewers:[{id:`${id}-reviewer`,name}], nextAfter:null});
  fx.request.mockImplementation((_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("first")) return new Promise(resolve => { giveLate = resolve; });
    return Promise.resolve(page("second", "Current reviewer"));
  });
  await showPrepare("author", "owner", "eng", service, teams);
  expect(fx.request).not.toHaveBeenCalled();
  await select("Receiving team", "first");
  await vi.waitFor(() => expect(giveLate).toBeTypeOf("function"));
  await select("Receiving team", "second");
  await vi.waitFor(() => expect(text()).toContain("Current reviewer"));
  await act(async () => { giveLate(page("first", "Retired selection")); });
  expect(text()).not.toContain("Retired selection");
  await select("Named reviewer", "second-reviewer");
  expect(fx.request.mock.calls.map(call => call[1])).toEqual(["GET","GET"]);
});

it("cannot share a comparison with the previous reviewer after changing the selection", async () => {
  const team = { id: "support", name: "Support" };
  const service = ownerService("owner", "eng", [team]);
  const people = [{ id: "first", name: "First reviewer" }, { id: "second", name: "Second reviewer" }];
  const report = { kind: "mini.agent.shadow-rehearsal.v1", fixtureDigest: "a".repeat(64),
    names: { current: "standard", candidate: "codex-wire" },
    configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") },
    rows: suite.map(row => ({ id: row.id, team: row.team })) };
  const preview = (body: Wire) => ({
    service, reviewerWorkspace: team, providerWorkspace: service.team, author: service.owner,
    reviewer: people.find(person => person.id === body.reviewerId), comparison: body.comparison,
    comparisonDigest: "b".repeat(64), reviewBinding: "c".repeat(64), portalVerifiedReplay: false,
    published: false, failed: false, incomplete: true,
  });
  const writes = vi.fn();
  fx.request.mockImplementation(async (_account, method, path, body) => {
    if (method === "GET" && path.includes("/rehearsal-reviewers")) return { service, reviewerWorkspace: team, reviewers: people, nextAfter: null };
    if (path.endsWith("/rehearsal-preview")) return preview(body);
    if (path.endsWith("/rehearsals")) {
      writes(body.preview.reviewerId);
      return { publication: { ...preview(body.preview), published: true, id: "asr_fixture_publication", publishedAt: 1 } };
    }
    throw new Error("Unexpected fixture request");
  });

  await showPrepare("author", "owner", "eng", service, [team]);
  const picker = need(root.querySelector<HTMLInputElement>('input[type="file"]'), "rehearsal file picker");
  const contents = JSON.stringify(report);
  const file = new File([contents], "fixture.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => contents });
  Object.defineProperty(picker, "files", { configurable: true, value: [file] });
  await act(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
  await select("Receiving team", team.id);
  await select("Named reviewer", "first");
  await click("Preview for reviewer");
  await click("Share with reviewer");
  const reviewer = [...root.querySelectorAll("label")].find(label => label.textContent?.includes("Named reviewer"))?.querySelector("select");
  const stale = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Confirm share");
  if (!reviewer || !stale) throw new Error("Missing review selection or confirmation");
  await act(async () => { reviewer.value = "second"; reviewer.dispatchEvent(new Event("change", { bubbles: true })); stale.click(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  expect(writes).not.toHaveBeenCalled();

  await click("Preview for reviewer");
  await click("Share with reviewer");
  await click("Confirm share");
  await vi.waitFor(() => expect(writes).toHaveBeenCalledExactlyOnceWith("second"));
});

const base = process.env.MINI_P106_REVIEW_PORTAL;
function local(portal: URL, token: string, method: string, path: string, body?: unknown): Promise<Wire> {
  if (portal.protocol !== "http:" || portal.hostname !== "127.0.0.1" || !path.startsWith("/") || path.startsWith("//")) {
    throw new Error("The rehearsal test requires its disposable loopback Portal.");
  }
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const request = httpRequest(portal.origin + portal.pathname.replace(/\/$/, "") + path, {
      method, headers: { Authorization: `Bearer ${token}`, ...(payload === undefined ? {} : { "Content-Type":"application/json", "Content-Length": Buffer.byteLength(payload) }) }
    }, response => {
      const pieces: Buffer[] = [];
      response.on("data", (b: Buffer) => pieces.push(b));
      response.on("end", () => {
        try {
          const result = JSON.parse(Buffer.concat(pieces).toString());
          if ((response.statusCode ?? 500) >= 400) reject({ ...result.error, status: response.statusCode });
          else resolve(result);
        } catch (e) { reject(e); }
      });
    });
    request.setTimeout(2000, () => request.destroy(new Error("Fixture timed out")));
    request.on("error", reject);
    request.end(payload);
  });
}
if (base) it("keeps the preview private and shares once after exact confirmation across reopen", async () => {
  const portal = new URL(base);
  const sender = need(process.env.MINI_P106_REVIEW_AUTHOR, "process.env.MINI_P106_REVIEW_AUTHOR");
  const reviewer = need(process.env.MINI_P106_REVIEW_RECIPIENT, "process.env.MINI_P106_REVIEW_RECIPIENT");
  const team = need(process.env.MINI_P106_REVIEW_RECEIVER_WS, "process.env.MINI_P106_REVIEW_RECEIVER_WS");
  const workspace = need(process.env.MINI_P106_REVIEW_PROVIDER_WS, "process.env.MINI_P106_REVIEW_PROVIDER_WS");
  const authorId = need(process.env.MINI_P106_REVIEW_AUTHOR_ID, "process.env.MINI_P106_REVIEW_AUTHOR_ID");
  const reviewerId = need(process.env.MINI_P106_REVIEW_RECIPIENT_ID, "process.env.MINI_P106_REVIEW_RECIPIENT_ID");
  const serviceId = need(process.env.MINI_P106_REVIEW_SERVICE, "process.env.MINI_P106_REVIEW_SERVICE");
  const otherTeams = [{id:team,name:"Support"}];
  const service = ownerService(authorId,workspace,otherTeams,serviceId);
  const binary = process.env.MINI_P106_HOST;
  const packageDigest = process.env.MINI_P106_PORTAL_SHA256;
  const appId = "dev.mini.portal";
  if (binary) {
    // This opt-in path must be a separately prepared, provider-disabled fixture, never production Mini.
    expect(process.env.MINI_P106_HOST_SHA256).toMatch(/^[a-f0-9]{64}$/);
    expect(createHash("sha256").update(readFileSync(binary)).digest("hex")).toBe(process.env.MINI_P106_HOST_SHA256);
    expect(packageDigest).toMatch(/^[a-f0-9]{64}$/);
  }
  const makeHost = () => guardedHostFixture(need(binary, "binary"),appId,(code,message,status) => new PortalError(code,message,status));
  const authorHost = binary ? await makeHost() : undefined;
  const otherHost = binary ? await makeHost() : undefined;
  type Host = Awaited<ReturnType<NonNullable<typeof authorHost>["open"]>>;
  type Context = {account:string;org:string;workspace:string};
  const verify = async (host: Host) => {
    const app = await host.shell("GET",`/apps/${appId}`);
    expect(app).toMatchObject({id:appId, firstParty:true, enabled:true, sha256:packageDigest});
  };
  const connect = async (host: Host, email:string, workspaceId:string): Promise<Context> => {
    const {id:account} = await host.shell("POST","/accounts",{
      portalUrl:portal.origin,email,password:process.env.MINI_P106_HOST_TEST_PASSWORD,
    });
    const active = {account,org:need(process.env.MINI_P106_REVIEW_ORG, "process.env.MINI_P106_REVIEW_ORG"),workspace:`${account}/${workspaceId}`};
    await host.shell("PUT","/contexts/active",active);
    const installed = await host.shell("POST","/apps/install",{source:{kind:"catalog",from:"local",packageId:appId},trustFirstParty:true});
    if (installed.status === "review") {
      await host.shell("POST","/apps/install/confirm",{reviewId:installed.review.id,
        grants:installed.review.capabilities.filter((r:{id:string;autoGranted:boolean}) =>
          !r.autoGranted && ["storage.kv","portal.api"].includes(r.id)).map((r:{id:string}) => r.id)});
    }
    await verify(host);
    return active;
  };
  let authorRuntime:Host|undefined;
  let recipientRuntime:Host|undefined;
  let authorContext:Context|undefined;
  let recipientContext:Context|undefined;
  const restartAuthor = async () => {
    if (!authorHost || !authorRuntime) return;
    const previous = authorRuntime.pid;
    authorRuntime = await authorHost.restart();
    expect(authorRuntime.pid).not.toBe(previous);
    expect((await authorRuntime.shell("GET","/contexts")).active).toMatchObject(need(authorContext, "authorContext"));
    await verify(authorRuntime);
    fx.device.host = await authorRuntime.appKv();
  };
  const marker = async () => fx.device.host
    ? (fx.device.lastKey ? await fx.device.host.get(fx.device.lastKey,fx.context.workspace) : undefined)
    : [...fx.receipts.values()][0];
  try {
    if (authorHost && otherHost) {
      authorRuntime = await authorHost.open();
      recipientRuntime = await otherHost.open();
      authorContext = await connect(authorRuntime,"priya@acme.test",workspace);
      recipientContext = await connect(recipientRuntime,"olga@acme.test",team);
      fx.context.workspace = authorContext.workspace;
      fx.device.host = await authorRuntime.appKv();
    }
    const authorAccount = authorContext?.account ?? "author";
    const senderRequest = (method:string,path:string,body?:unknown) => authorRuntime
      ? authorRuntime.appRequest<Wire>(method,`/portal/${authorAccount}${path}`,body) : local(portal,sender,method,path,body);
    const recipientRequest = (method:string,path:string,body?:unknown) => recipientRuntime
      ? recipientRuntime.appRequest<Wire>(method,`/portal/${need(recipientContext, "recipientContext").account}${path}`,body) : local(portal,reviewer,method,path,body);
    const readSent = () => senderRequest("GET",`/workspaces/${workspace}/agent-service-rehearsals?direction=sent`);
    const readReceived = () => recipientRequest("GET",`/workspaces/${team}/agent-service-rehearsals?direction=received`);
    const beforeSent = await readSent();
    const beforeReceived = await readReceived();
    let dropShare = true;
    let dropBeforeArrival = false;
    fx.request.mockImplementation(async (_account,method,path,body) => {
      if (dropBeforeArrival && method === "POST" && path.endsWith("/rehearsals")) {
        throw { status:0,code:"network_error",message:"Original request never reached Portal" };
      }
      const result = await senderRequest(method,path,body);
      if (dropShare && method === "POST" && path.endsWith("/rehearsals")) {
        dropShare = false;
        throw { status:0,code:"network_error",message:"Transport lost the successful response" };
      }
      return result;
    });
    await showPrepare(authorAccount,authorId,workspace,service,otherTeams);
    await loadFile(readFileSync(need(process.env.MINI_P106_SOURCE_REHEARSAL, "process.env.MINI_P106_SOURCE_REHEARSAL"),"utf8"));
    await vi.waitFor(() => expect(text()).toContain("Offline rehearsal loaded. Nothing shared."));
    expect(fx.request).not.toHaveBeenCalled();
    await select("Receiving team",team);
    await select("Named reviewer",reviewerId);
    expect(fx.request.mock.calls.filter(call => call[1] === "POST")).toHaveLength(0);
    await click("Preview for reviewer");
    await vi.waitFor(() => expect(text()).toContain("Required checks failed"));
    const preview = need(root.querySelector('[aria-label="Comparison preview"]'), "root.querySelector('[aria-label=\"Comparison previe");
    expect(preview.textContent).toContain("Not shared");
    expect(preview.textContent).toContain("The release goal was completed or blocked with a reason");
    const calls = fx.request.mock.calls.filter(call => call[1] === "POST");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[2]).toBe(`/workspaces/${workspace}/agent-services/${serviceId}/revisions/2/rehearsal-preview`);
    expect(calls[0]?.[3]).toMatchObject({reviewerId,reviewerWorkspaceId:team,comparison:{kind:"mini.agent.shadow-review.v1"}});
    expect(JSON.stringify(calls[0]?.[3])).not.toContain('"usage"');
    expect(await readSent()).toEqual(beforeSent);
    expect(await readReceived()).toEqual(beforeReceived);
    await click("Share with reviewer");
    expect(text()).toContain("Share this exact offline comparison");
    expect(await readReceived()).toEqual(beforeReceived);
    await select("Named reviewer","");
    expect(root.querySelector('[aria-label="Comparison preview"]')).toBeNull();
    expect(root.querySelector('[aria-label="Confirm rehearsal share"]')).toBeNull();
    await select("Named reviewer",reviewerId);
    await click("Preview for reviewer");
    await click("Share with reviewer");
    await click("Confirm share");
    await vi.waitFor(() => expect(text()).toContain("Portal did not confirm the share"));
    const privateReceipt = await marker();
    expect(privateReceipt).toBeDefined();
    expect(privateReceipt).toMatchObject({ reviewerId, serviceId, revision:2 });
    expect(JSON.stringify(privateReceipt)).not.toContain('"comparison"');
    expect(JSON.stringify(privateReceipt)).not.toContain("goal_resolved");
    await act(async () => { render(null, root); });
    await restartAuthor();
    expect(await marker()).toEqual(privateReceipt);
    await showPrepare(authorAccount,authorId,workspace,service,otherTeams);
    await click("Check whether it was shared");
    await vi.waitFor(() => expect(text()).toContain("Shared with olga for version 2"));
    expect(await marker()).toBeUndefined();
    const newSent = await readSent();
    const newReceived = await readReceived();
    expect(newSent.rehearsals).toHaveLength(beforeSent.rehearsals.length + 1);
    const originalIds = new Set(beforeReceived.rehearsals.map((row: {id:string}) => row.id));
    const additions = newReceived.rehearsals.filter((row: {id:string}) => !originalIds.has(row.id));
    expect(additions).toHaveLength(1);
    const shared = await recipientRequest("GET",`/agent-service-rehearsals/${additions[0].id}`);
    expect(shared.publication).toMatchObject({comparisonDigest:(privateReceipt as {comparisonDigest:string}).comparisonDigest,
      failed:true, reviewer:{id:reviewerId}, comparison:{names:{candidate:"short-answer"}}});
    expect(fx.request.mock.calls.filter(call => call[1] === "POST" && String(call[2]).endsWith("/rehearsals"))).toHaveLength(1);
    expect(fx.request.mock.calls.filter(call => call[1] === "GET" && String(call[2]).includes("/rehearsal-requests/"))).toHaveLength(1);

    // An identical comparison that never arrived must not match the existing share.
    dropBeforeArrival = true;
    await act(async () => { render(null, root); });
    await showPrepare(authorAccount,authorId,workspace,service,otherTeams);
    await loadFile(readFileSync(need(process.env.MINI_P106_SOURCE_REHEARSAL, "process.env.MINI_P106_SOURCE_REHEARSAL"),"utf8"));
    await select("Receiving team",team);
    await select("Named reviewer",reviewerId);
    await click("Preview for reviewer");
    await click("Share with reviewer");
    await click("Confirm share");
    await vi.waitFor(() => expect(text()).toContain("Portal did not confirm the share"));
    await act(async () => { render(null, root); });
    await restartAuthor();
    await showPrepare(authorAccount,authorId,workspace,service,otherTeams);
    await click("Check whether it was shared");
    await vi.waitFor(() => expect(text()).toContain("Portal has no receipt for this request yet"));
    expect(await marker()).toBeDefined();
    await click("Stop checking this share");
    await vi.waitFor(async () => expect(await marker()).toBeUndefined());
    expect(await readReceived()).toEqual(newReceived);
    expect(fx.request.mock.calls.filter(call => call[1] === "POST" && String(call[2]).endsWith("/rehearsals"))).toHaveLength(2);

    if (otherHost && recipientRuntime && recipientContext) {
      // The recipient's decision has a different private marker. Losing a request before it reaches Portal
      // must still block another choice after a real Mini reopen, even while the server reports no decision.
      let decisions = 0;
      fx.context.workspace = recipientContext.workspace;
      fx.device.host = await recipientRuntime.appKv();
      fx.request.mockImplementation((_account, method, path, body) => {
        if (method === "POST" && path.endsWith("/decision")) {
          decisions++;
          throw { status: 0, code: "network_error", message: "Fixture withheld the original decision" };
        }
        return recipientRequest(method, path, body);
      });
      await show(recipientContext.account, reviewerId, team, true);
      await click(new RegExp(shared.publication.id.slice(-8)));
      await click("Request changes");
      await click("Confirm decision");
      await vi.waitFor(() => expect(evidence()?.textContent).toContain("Decision not confirmed"));
      expect(decisions).toBe(1);
      const exactMarker = await marker();
      expect(exactMarker).toMatchObject({ v: 1, nonce: expect.any(String) });
      await act(async () => { render(null, root); });
      const previous = recipientRuntime.pid;
      const restarted = await otherHost.restart();
      recipientRuntime = restarted;
      expect(restarted.pid).not.toBe(previous);
      expect((await restarted.shell("GET", "/contexts")).active).toMatchObject(recipientContext);
      await verify(restarted);
      fx.device.host = await restarted.appKv();
      expect(await marker()).toEqual(exactMarker);
      await show(recipientContext.account, reviewerId, team, true);
      await click(new RegExp(shared.publication.id.slice(-8)));
      await vi.waitFor(() => expect(evidence()?.textContent).toContain("Decision not confirmed"));
      expect(buttonInEvidence("Acknowledge")).toBe(false);
      await click("Check whether the decision was saved");
      await vi.waitFor(() => expect(text()).toContain("The original request might still arrive."));
      expect(await marker()).toEqual(exactMarker);
      expect(decisions).toBe(1);
      expect((await recipientRequest("GET", `/agent-service-rehearsals/${shared.publication.id}`)).decision).toBeNull();
      await click("Stop checking this decision");
      await vi.waitFor(() => expect(buttonInEvidence("Acknowledge")).toBe(true));
      expect(await marker()).toBeUndefined();
      expect(decisions).toBe(1);
      expect((await recipientRequest("GET", `/agent-service-rehearsals/${shared.publication.id}`)).decision).toBeNull();
    }
  } finally {
    render(null,root);
    await Promise.all([authorHost?.close(),otherHost?.close()]);
  }
}, 30_000);

if (base && process.env.MINI_P145_RENDER === "1") it("checks exact pilot readiness from Sent with real two-team evidence", async () => {
  const portal = new URL(base);
  const owner = need(process.env.MINI_P106_REVIEW_AUTHOR, "process.env.MINI_P106_REVIEW_AUTHOR");
  const reviewer = need(process.env.MINI_P106_REVIEW_RECIPIENT, "process.env.MINI_P106_REVIEW_RECIPIENT");
  const scope = need(process.env.MINI_P106_REVIEW_PROVIDER_WS, "process.env.MINI_P106_REVIEW_PROVIDER_WS");
  const team = need(process.env.MINI_P106_REVIEW_RECEIVER_WS, "process.env.MINI_P106_REVIEW_RECEIVER_WS");
  const authorId = need(process.env.MINI_P106_REVIEW_AUTHOR_ID, "process.env.MINI_P106_REVIEW_AUTHOR_ID");
  const reviewerId = need(process.env.MINI_P106_REVIEW_RECIPIENT_ID, "process.env.MINI_P106_REVIEW_RECIPIENT_ID");
  const oldId = need(process.env.MINI_P106_REVIEW_FAIL_ID, "process.env.MINI_P106_REVIEW_FAIL_ID");
  const newId = need(process.env.MINI_P106_REVIEW_PASS_ID, "process.env.MINI_P106_REVIEW_PASS_ID");
  const org = need(process.env.MINI_P106_REVIEW_ORG, "process.env.MINI_P106_REVIEW_ORG");
  const op = need(process.env.MINI_P106_REVIEW_OPERATOR, "process.env.MINI_P106_REVIEW_OPERATOR");
  const config = async () => (await local(portal, op, "GET", `/orgs/${org}/gateway`)).gateway;
  const before = await config();
  const read = (id: string) => local(portal, owner, "GET", `/agent-service-rehearsals/${id}`);
  const ack = async (id: string) => {
    const { publication } = await read(id);
    return local(portal, reviewer, "POST", `/agent-service-rehearsals/${id}/decision`,
      { reviewBinding:publication.reviewBinding, decision:"acknowledge" });
  };
  await ack(oldId);
  let wrong = false, wrongPlan = false;
  let approachPosts = 0, pilotDecisionPosts = 0;
  let delay = false, complete!: () => void;
  fx.request.mockImplementation(async (account, method, path, body) => {
    const value = await local(portal, account === "author" ? owner : reviewer, method, path, body);
    if (path.endsWith("/pilot-readiness")) {
      if (wrong) return { ...value, comparisonDigest: "0".repeat(64) };
    }
    if (method === "POST" && path.endsWith("/pilot-plan")) {
      approachPosts++;
      throw new Error("Fixture dropped successful pilot share reply");
    }
    if (method === "POST" && path.endsWith("/pilot-plan-decision")) {
      pilotDecisionPosts++;
      if (account === "reviewer") throw new Error("Fixture dropped successful Hold reply");
    }
    if (path.endsWith("/pilot-plan-preview")) {
      if (delay) await new Promise<void>(resolve => { complete = resolve; });
      if (wrongPlan) return { ...value, limits: { ...value.limits, liveProviderCalls: 1 } };
    }
    return value;
  });
  const check = () => click("Check pilot-review readiness");
  const status = () => evidence()?.querySelector('[aria-label="Pilot-review readiness"]')?.textContent;
  await show("author",authorId,scope,false);
  await click(new RegExp(oldId.slice(-8)));
  await check();
  await vi.waitFor(() => expect(status()).toContain("Required check failed"));
  expect(status()).toContain("Release engineering");
  expect(status()).not.toContain("Ready for pilot review");
  expect(buttonInEvidence("Preview pilot plan")).toBe(false);
  await click(new RegExp(newId.slice(-8)));
  await check();
  await vi.waitFor(() => expect(status()).toContain("Waiting for the named reviewer"));
  await ack(newId);
  wrong = true;
  await check();
  await vi.waitFor(() => expect(status()).toContain("Portal did not confirm readiness for this comparison."));
  expect(status()).not.toContain("Ready for pilot review");
  wrong = false;
  await check();
  await vi.waitFor(() => expect(status()).toContain("Ready for pilot review"));
  expect(status()).toContain("This does not approve or start a pilot.");
  const preview = () => click("Preview pilot plan");
  const plan = () => evidence()?.querySelector('[aria-label="Pilot plan draft"]')?.textContent;
  wrongPlan = true;
  await preview();
  await vi.waitFor(() => expect(status()).toContain("Portal did not confirm a plan for this comparison."));
  expect(plan()).toBeUndefined();
  wrongPlan = false;
  await preview();
  await vi.waitFor(() => expect(plan()).toContain("up to 6 total"));
  expect(plan()).toContain("No approval, schedule, or work was created");
  expect(plan()).toContain("separately");
  expect(plan()).toContain("leave the current configuration unchanged");
  expect(approachPosts).toBe(0);
  expect(pilotDecisionPosts).toBe(0);
  const savedPlan = () => evidence()?.querySelector('[aria-label="Shared pilot plan"]')?.textContent;
  const readPilot = () => click("Check saved pilot plan");
  await click("Share this pilot plan");
  expect(approachPosts).toBe(0);
  await click("Confirm pilot plan share");
  await vi.waitFor(() => expect(savedPlan()).toContain("Check the saved pilot plan before trying again."));
  expect(approachPosts).toBe(1);
  expect(buttonInEvidence("Share this pilot plan")).toBe(false);
  await readPilot();
  await vi.waitFor(() => expect(savedPlan()).toContain("Waiting for separate decisions"));
  expect(approachPosts).toBe(1);
  const planDigest = (await local(portal, owner, "GET", `/agent-service-rehearsals/${newId}/pilot-plan`)).plan.planDigest;
  expect(savedPlan()).toContain(planDigest);
  await click("Recommend this pilot plan");
  expect(pilotDecisionPosts).toBe(0);
  await click("Confirm pilot Recommend");
  await vi.waitFor(() => expect(savedPlan()).toContain(": Recommend"));
  expect(pilotDecisionPosts).toBe(1);
  delay = true;
  await preview();
  await vi.waitFor(() => expect(complete).toBeTypeOf("function"));
  await show("reviewer",reviewerId,team,true);
  await click(new RegExp(newId.slice(-8)));
  await act(async () => complete());
  expect(buttonInEvidence("Check pilot-review readiness")).toBe(false);
  expect(status()).toBeUndefined();
  expect(plan()).toBeUndefined();
  expect(buttonInEvidence("Preview pilot plan")).toBe(false);
  expect(buttonInEvidence("Share this pilot plan")).toBe(false);
  await readPilot();
  await vi.waitFor(() => expect(savedPlan()).toContain(planDigest));
  expect(savedPlan()).toContain(": Recommend");
  await click("Hold this pilot plan");
  expect(pilotDecisionPosts).toBe(1);
  await click("Confirm pilot Hold");
  await vi.waitFor(() => expect(savedPlan()).toContain("Check the saved pilot plan before trying again."));
  expect(pilotDecisionPosts).toBe(2);
  expect(buttonInEvidence("Hold this pilot plan")).toBe(false);
  await readPilot();
  await vi.waitFor(() => expect(savedPlan()).toContain(": Hold"));
  expect(savedPlan()).toContain("Recommendations do not authorize or start a pilot.");
  expect(pilotDecisionPosts).toBe(2);
  expect(fx.request.mock.calls.filter(c => c[1] !== "GET").map(c => c[2])).toEqual([
    `/agent-service-rehearsals/${newId}/pilot-plan`,
    `/agent-service-rehearsals/${newId}/pilot-plan-decision`,
    `/agent-service-rehearsals/${newId}/pilot-plan-decision`,
  ]);
  expect(await config()).toEqual(before);
}, 20000);

if (base) it("shows a failed review and its exact recovered decision to both teams without changing Gateway", async () => {
  const portal = new URL(base);
  const owner = need(process.env.MINI_P106_REVIEW_AUTHOR, "process.env.MINI_P106_REVIEW_AUTHOR");
  const reviewer = need(process.env.MINI_P106_REVIEW_RECIPIENT, "process.env.MINI_P106_REVIEW_RECIPIENT");
  const scope = need(process.env.MINI_P106_REVIEW_PROVIDER_WS, "process.env.MINI_P106_REVIEW_PROVIDER_WS");
  const team = need(process.env.MINI_P106_REVIEW_RECEIVER_WS, "process.env.MINI_P106_REVIEW_RECEIVER_WS");
  const authorId = need(process.env.MINI_P106_REVIEW_AUTHOR_ID, "process.env.MINI_P106_REVIEW_AUTHOR_ID");
  const reviewerId = need(process.env.MINI_P106_REVIEW_RECIPIENT_ID, "process.env.MINI_P106_REVIEW_RECIPIENT_ID");
  const oldId = need(process.env.MINI_P106_REVIEW_FAIL_ID, "process.env.MINI_P106_REVIEW_FAIL_ID");
  const newId = need(process.env.MINI_P106_REVIEW_PASS_ID, "process.env.MINI_P106_REVIEW_PASS_ID");
  const org = need(process.env.MINI_P106_REVIEW_ORG, "process.env.MINI_P106_REVIEW_ORG");
  const op = need(process.env.MINI_P106_REVIEW_OPERATOR, "process.env.MINI_P106_REVIEW_OPERATOR");
  const configuration = async () => (await local(portal, op, "GET", `/orgs/${org}/gateway`)).gateway;
  const before = await configuration();
  expect(before).toBeTypeOf("object");
  let loseDecision = true;
  let finishFirst!: () => void;
  const waitFirst = new Promise<void>(resolve => { finishFirst = resolve; });
  let holdFirst = true;
  const note = "Please document the missing synthetic release evidence before sharing a new comparison.";
  fx.request.mockImplementation(async (account, method, path, body) => {
    if (holdFirst && method === "GET" && path === `/agent-service-rehearsals/${oldId}`) {
      holdFirst = false;
      await waitFirst;
    }
    const result = await local(portal, account === "author" ? owner : reviewer, method, path, body);
    if (loseDecision && method === "POST") {
      loseDecision = false;
      throw { code:"network_error", message:"The original reply was lost" };
    }
    return result;
  });
  const oldPublication = (await local(portal, reviewer, "GET", `/agent-service-rehearsals/${oldId}`)).publication;
  const newPublication = (await local(portal, reviewer, "GET", `/agent-service-rehearsals/${newId}`)).publication;
  const oldHint = oldPublication.comparisonDigest.slice(0, 12), newHint = newPublication.comparisonDigest.slice(0, 12);
  expect(oldPublication.service).toEqual(newPublication.service);
  expect(oldHint).not.toBe(newHint);
  await show("reviewer", reviewerId, team, true);
  await vi.waitFor(() => {
    const list = root.querySelector('[aria-label="Saved rehearsals"]');
    expect(list?.textContent).toContain(oldHint); expect(list?.textContent).toContain(newHint);
  });
  await click(new RegExp(oldId.slice(-8)));
  const other = [...root.querySelectorAll("button")].find(button => button.textContent?.includes(newId.slice(-8)));
  expect(other?.disabled).toBe(true);
  finishFirst();
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Required checks failed"));
  expect(document.activeElement).toBe(evidence());
  expect(evidence()?.textContent).toContain("Offline synthetic replay");
  expect(evidence()?.textContent).toContain("Short-answer replay");
  expect(evidence()?.textContent).toContain("Release answer without evidence");
  expect(evidence()?.textContent).toContain("The release goal was completed or blocked with a reason");
  expect(evidence()?.querySelector('[aria-label="Candidate replay settings"]')?.textContent).toContain("12 maximum steps");
  expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
  await click("Request changes");
  await typeFeedback("x".repeat(501));
  expect([...root.querySelectorAll("button")].find(b => b.textContent === "Confirm decision")?.disabled).toBe(true);
  await typeFeedback(`  ${note}  `);
  expect(root.querySelector('[aria-label="Confirm reviewer decision"]')?.textContent).toContain(oldHint);
  expect(root.querySelector('[aria-label="Confirm reviewer decision"]')?.textContent).not.toContain(newHint);
  expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
  await click("Confirm decision");
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Decision not confirmed"));
  expect(JSON.stringify([...fx.receipts.values()])).not.toContain(note);
  await click("Check whether the decision was saved");
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Changes requested"));
  const reviewedDigest = evidence()?.querySelector("code")?.getAttribute("title");
  expect(reviewedDigest).toMatch(/^[a-f0-9]{64}$/);
  const recorded = fx.request.mock.calls.filter(c => c[1] === "POST");
  expect(recorded).toHaveLength(1);
  expect(recorded[0]?.[2]).toBe(`/agent-service-rehearsals/${oldId}/decision`);
  expect(recorded[0]?.[3]).toMatchObject({ decision: "request_changes", feedback: note });
  expect(evidence()?.querySelector('[aria-label="Reviewer feedback"]')?.textContent).toContain(note);
  await click(new RegExp(newId.slice(-8)));
  await click("Request changes");
  expect(editor()?.value).toBe("");
  expect(evidence()?.textContent).not.toContain(note);
  await typeFeedback("A separate draft for the passing case");
  await click("Cancel decision");
  await click("Request changes");
  expect(editor()?.value).toBe("");
  await click("Cancel decision");
  await click(new RegExp(oldId.slice(-8)));
  await vi.waitFor(() => expect(evidence()?.querySelector('[aria-label="Reviewer feedback"]')?.textContent).toContain(note));

  await show("author", authorId, scope, false);
  await click(new RegExp(oldId.slice(-8)));
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Changes requested"));
  expect(evidence()?.querySelector("code")?.getAttribute("title")).toBe(reviewedDigest);
  expect(evidence()?.querySelector('[aria-label="Reviewer feedback"]')?.textContent).toContain(note);
  expect(evidence()?.textContent).toContain("The release goal was completed or blocked with a reason");
  expect(evidence()?.textContent).toContain("Offline synthetic replay");
  expect(evidence()?.textContent).toContain("Release answer without evidence");
  expect(buttonInEvidence("Request changes")).toBe(false);

  await click(new RegExp(newId.slice(-8)));
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Fixture checks passed"));
  expect(evidence()?.textContent).toContain("Codex wire replay");
  expect(evidence()?.textContent).toContain("No decision yet");
  expect(evidence()?.textContent).not.toContain("Changes requested");
  expect(await configuration()).toEqual(before);
  expect(fx.request.mock.calls.filter(c => c[1] !== "GET")).toHaveLength(1);
  const orders = await local(portal, reviewer, "GET", `/workspaces/${team}/work-orders`);
  expect(orders.sent).toEqual([]);
});

it("refuses to open a rehearsal when an advertised comparison digest does not match", async () => {
  const row = { id: "asr_fixture", service: { id: "svc", name: "Shared rehearsal", revision: 1 }, decision: null,
    publishedAt: 1, otherWorkspaceName: "Provider", digestHint: "a".repeat(12) };
  fx.request.mockImplementation((_account, method, path) => {
    expect(method).toBe("GET");
    return Promise.resolve(path.endsWith(`/${row.id}`)
      ? { publication: { ...row, reviewer: { id: "reviewer" }, reviewerWorkspace: { id: "ops" }, comparisonDigest: "b".repeat(64) }, decision: null }
      : { rehearsals: [row], nextBefore: null });
  });
  await show("receiver", "reviewer", "ops", true);
  await click(/Open Shared rehearsal/);
  await vi.waitFor(() => expect(text()).toContain("Portal did not return the selected rehearsal."));
  expect(evidence()).toBeNull();
});

it("keeps a live comparison's draft private when an older scope's feedback response arrives late", async () => {
  const makeRow = (id: string) => ({ id, service: { id: "svc", name: "Same release review", revision: 1 },
    decision: null, publishedAt: 1, otherWorkspaceName: "Provider" });
  const a = makeRow("asr_earlier"), b = makeRow("asr_current");
  const publication = (row: typeof a, actor: string, team: string) => ({
    ...row, reviewer: { id: actor, name: "Reviewer" }, author: { id: "sender", name: "Sender" },
    providerWorkspace: { id: "eng", name: "Engineering" }, reviewerWorkspace: { id: team, name: team },
    published: true, portalVerifiedReplay: false, failed: false, incomplete: false,
    comparisonDigest: "a".repeat(64), reviewBinding: (row.id === a.id ? "c" : "d").repeat(64), comparison: { fixtureDigest: "b".repeat(64),
      names: { current: "standard", candidate: "codex-wire" },
      configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") }, rows: [] },
  });
  const prior = publication(a, "old-reviewer", "old-team");
  let completeOld!: (result: unknown) => void;
  fx.request.mockImplementation((account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith(`/${a.id}`)) return new Promise(resolve => { completeOld = resolve; });
    if (path.endsWith(`/${b.id}`)) return Promise.resolve({ publication: publication(b, "new-reviewer", "new-team"), decision: null, feedbackVersion: 1 });
    return Promise.resolve({ rehearsals: [account === "old" ? a : b], nextBefore: null });
  });
  await show("old", "old-reviewer", "old-team", true);
  await click(new RegExp(a.id.slice(-8)));
  await vi.waitFor(() => expect(completeOld).toBeTypeOf("function"));
  await show("new", "new-reviewer", "new-team", true);
  await click(new RegExp(b.id.slice(-8)));
  await click("Request changes");
  await typeFeedback("Private draft for the current comparison.");
  await act(async () => completeOld({ publication: prior, feedbackVersion: 1,
    decision: { publicationId: a.id, reviewBinding: prior.reviewBinding, reviewer: prior.reviewer,
      decision: "request_changes", recordedAt: 2, feedback: "Old scope note must not appear." } }));
  expect(root.querySelector('[aria-label="Confirm reviewer decision"]')?.textContent).toContain(b.id.slice(-8));
  expect(editor()?.value).toBe("Private draft for the current comparison.");
  expect(text()).not.toContain("Old scope note must not appear.");
});

if (process.env.MINI_P122_PORTAL) it("reads the exact earlier review without changing the follow-up", async () => {
  const portal = new URL(need(process.env.MINI_P122_PORTAL, "process.env.MINI_P122_PORTAL"));
  const { MINI_P122_AUTHOR: author, MINI_P122_REVIEWER: reviewer, MINI_P122_ORIGINAL_ID: first,
    MINI_P122_FOLLOW_UP_ID: next, MINI_P122_AUTHOR_ID: authorId, MINI_P122_REVIEWER_ID: reviewerId,
    MINI_P122_PROVIDER_WS: provider, MINI_P122_RECEIVER_WS: receiver } = process.env;
  if (!author || !reviewer || !first || !next || !authorId || !reviewerId || !provider || !receiver) {
    throw new Error("Missing disposable P122 scopes.");
  }
  const previous = await local(portal, reviewer, "GET", `/agent-service-rehearsals/${first}`);
  const previousText = previous.decision.feedback;
  const priorReads = () => fx.request.mock.calls.filter(([, method, path]) => method === "GET" && path.endsWith(`/${first}`));
  const earlier = () => root.querySelector('[aria-label="Earlier rehearsal"]');
  let mismatched = true;
  fx.request.mockImplementation(async (account, method, path, body) => {
    expect(method).toBe("GET");
    const response = await local(portal, account === "author" ? author : reviewer, method, path, body);
    if (mismatched && path.endsWith(`/${first}`)) {
      mismatched = false;
      return { ...response, publication: { ...response.publication, comparisonDigest: "0".repeat(64) } };
    }
    return response;
  });
  await show("reviewer", reviewerId, receiver, true);
  await click(new RegExp(next.slice(-8)));
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("In response to comparison"));
  expect(evidence()?.textContent).toContain(previous.publication.comparisonDigest.slice(0, 12));
  expect(evidence()?.textContent).not.toContain(previousText);
  expect(priorReads()).toHaveLength(0);
  await click("Read earlier review");
  await vi.waitFor(() => expect(text()).toContain("Portal did not return the exact earlier review."));
  expect(earlier()).toBeNull();
  expect(evidence()?.textContent).not.toContain(previousText);
  await click("Read earlier review");
  await vi.waitFor(() => expect(earlier()?.textContent).toContain(previousText));
  expect(document.activeElement).toBe(earlier());
  expect(earlier()?.querySelectorAll("button")).toHaveLength(1); // Hide only, no action on the previous decision.
  expect(evidence()?.textContent).toContain("No decision yet");
  expect(priorReads()).toHaveLength(2);
  await click("Hide earlier review");
  expect(earlier()).toBeNull();
  expect(document.activeElement).toBe(evidence());
  await show("author", authorId, provider, false);
  await click(new RegExp(next.slice(-8)));
  await click("Read earlier review");
  await vi.waitFor(() => expect(earlier()?.textContent).toContain(previousText));
  expect(evidence()?.textContent).toContain("No decision yet");
  expect(buttonInEvidence("Acknowledge")).toBe(false);
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

if (process.env.MINI_P122_PORTAL && process.env.MINI_P122_FOLLOW_UP_FILE) {
  it("prepares exactly one later rehearsal from the earlier sent review", async () => {
    const portal = new URL(need(process.env.MINI_P122_PORTAL, "process.env.MINI_P122_PORTAL"));
    const { MINI_P122_AUTHOR: author, MINI_P122_REVIEWER: reviewer, MINI_P122_ORIGINAL_ID: originalId,
      MINI_P122_AUTHOR_ID: authorId, MINI_P122_PROVIDER_WS: provider, MINI_P122_RECEIVER_WS: receiver } = process.env;
    if (!author || !reviewer || !originalId || !authorId || !provider || !receiver) {
      throw new Error("Missing disposable P122 scopes.");
    }
    const original = await local(portal, author, "GET", `/agent-service-rehearsals/${originalId}`);
    const received = () => local(portal, reviewer, "GET", `/workspaces/${receiver}/agent-service-rehearsals?direction=received`);
    const before = await received();
    let withheld = false;
    fx.request.mockImplementation(async (_account, method, path, body) => {
      const response = await local(portal, author, method, path, body);
      if (!withheld && method === "POST" && path.endsWith("/rehearsals")) {
        withheld = true;
        throw { code: "network_error", message: "Fixture lost the committed follow-up response." };
      }
      return response;
    });
    const openAuthor = () => show("author", authorId, provider, false, ({ service, teams, followUp }, onClose) =>
      h(PrepareRehearsalShare, { key: followUp.previous.publicationId, account: "author", person: authorId, workspace: provider,
        service, teams, followUp, onClose }));
    await openAuthor();
    await click(new RegExp(originalId.slice(-8)));
    await click("Prepare follow-up rehearsal");
    expect(text()).toContain(original.publication.comparisonDigest.slice(0, 12));
    await vi.waitFor(() => expect(text()).toContain("Same receiving team and reviewer"));
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    const file = readFileSync(need(process.env.MINI_P122_FOLLOW_UP_FILE, "process.env.MINI_P122_FOLLOW_UP_FILE"), "utf8");
    const section = () => root.querySelector('[aria-label="Changed candidate checks"]');
    if (process.env.MINI_P122_BASE_PROJECTION) {
      await loadFile(JSON.stringify({ ...JSON.parse(file), fixtureDigest: "e".repeat(64) }));
      await click("Preview for reviewer");
      await vi.waitFor(() => expect(section()?.textContent).toContain("not directly comparable"));
      expect(section()?.textContent).not.toContain("→");
      expect(await received()).toEqual(before);
    }
    await loadFile(file);
    await vi.waitFor(() => expect(text()).toContain("Offline rehearsal loaded. Nothing shared."));
    expect(section()).toBeNull();
    await click("Preview for reviewer");
    await click("Share with reviewer");
    if (process.env.MINI_P122_BASE_PROJECTION) {
      expect(section()?.textContent).toContain("Failed → Passed");
      expect(section()?.textContent).toContain("No longer failed: The release goal was completed or blocked with a reason");
      expect(section()?.textContent).toContain("Passed → Passed (unchanged)");
    }
    expect(await received()).toEqual(before);
    await click("Confirm share");
    await vi.waitFor(() => expect(text()).toContain("Check the exact share without sending it again."));
    const marker = [...fx.receipts.values()][0];
    expect(marker).toMatchObject({ respondingTo: originalId });
    expect(JSON.stringify(marker)).not.toContain(original.decision.feedback);
    await act(async () => { render(null, root); });
    await openAuthor();
    await click(new RegExp(originalId.slice(-8)));
    await click("Prepare follow-up rehearsal");
    await click("Check whether it was shared");
    await vi.waitFor(() => expect(text()).toContain("Find it in Sent rehearsals."));
    const after = await received();
    const priorIds = new Set(before.rehearsals.map((row: { id: string }) => row.id));
    const added = after.rehearsals.filter((row: { id: string }) => !priorIds.has(row.id));
    expect(added).toHaveLength(1);
    const saved = await local(portal, reviewer, "GET", `/agent-service-rehearsals/${added[0].id}`);
    expect(saved.publication.previousReview.publicationId).toBe(originalId);
    expect(saved.decision).toBeNull();
    expect(await local(portal, author, "GET", `/agent-service-rehearsals/${originalId}`)).toEqual(original);
    expect(fx.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/rehearsals"))).toHaveLength(1);
    expect(fx.receipts.size).toBe(0);
  });
}

if (process.env.MINI_P122_PORTAL && process.env.MINI_P122_OPERATOR) {
  it("drops earlier feedback when reviewer access ends while the reply is held", async () => {
    const portal = new URL(need(process.env.MINI_P122_PORTAL, "process.env.MINI_P122_PORTAL"));
    const { MINI_P122_AUTHOR: author, MINI_P122_REVIEWER: reviewer, MINI_P122_OPERATOR: operator,
      MINI_P122_ORIGINAL_ID: first, MINI_P122_FOLLOW_UP_ID: next, MINI_P122_AUTHOR_ID: authorId,
      MINI_P122_REVIEWER_ID: reviewerId, MINI_P122_PROVIDER_WS: provider, MINI_P122_RECEIVER_WS: receiver } = process.env;
    if (!author || !reviewer || !operator || !first || !next || !authorId || !reviewerId || !provider || !receiver) {
      throw new Error("Missing disposable reviewer removal scopes.");
    }
    const historical = `/agent-service-rehearsals/${first}`;
    const followUp = `/agent-service-rehearsals/${next}`;
    const members = `/workspaces/${receiver}/members`;
    const previous = await local(portal, reviewer, "GET", historical);
    const note = previous.decision.feedback;
    expect(note).toBeTruthy();
    let release!: () => void;
    let readAfterRemoval = false;
    let removed = false;
    fx.request.mockImplementation(async (account, method, path, body) => {
      expect(method).toBe("GET");
      if (account === "reviewer" && removed && path === followUp) readAfterRemoval = true;
      const reply = await local(portal, account === "author" ? author : reviewer, method, path, body);
      if (account === "reviewer" && path === historical) return new Promise(resolve => { release = () => resolve(reply); });
      return reply;
    });
    try {
      await show("reviewer", reviewerId, receiver, true);
      await click(new RegExp(next.slice(-8)));
      await vi.waitFor(() => expect(buttonInEvidence("Acknowledge")).toBe(true));
      await click("Read earlier review");
      await vi.waitFor(() => expect(release).toBeTypeOf("function"));
      await local(portal, operator, "DELETE", `${members}/${reviewerId}`);
      removed = true;
      await act(async () => release());
      await vi.waitFor(() => expect(text()).toContain("Service not found or not available for this review."));
      expect(readAfterRemoval).toBe(true);
      expect(text()).not.toContain(note);
      expect(evidence()).toBeNull();
      expect(buttonInEvidence("Acknowledge")).toBe(false);
      const freshForAuthor = await local(portal, author, "GET", followUp);
      expect(freshForAuthor.decision).toBeNull();
      await show("author", authorId, provider, false);
      await click(new RegExp(next.slice(-8)));
      await click("Read earlier review");
      await vi.waitFor(() => expect(root.querySelector('[aria-label="Earlier rehearsal"]')?.textContent).toContain(note));
      expect(buttonInEvidence("Acknowledge")).toBe(false);
    } finally {
      if (removed) await local(portal, operator, "PUT", members, { members: [{ userId: reviewerId, role: "admin" }] });
    }
  });
}

if (process.env.MINI_P122_PORTAL && process.env.MINI_P122_FOLLOW_UP_FILE && process.env.MINI_P122_OPERATOR) {
  it("keeps a linked rehearsal draft when its reviewer is removed before sharing", async () => {
    const portal = new URL(need(process.env.MINI_P122_PORTAL, "process.env.MINI_P122_PORTAL"));
    const { MINI_P122_AUTHOR: author, MINI_P122_OPERATOR: op, MINI_P122_ORIGINAL_ID: first,
      MINI_P122_AUTHOR_ID: authorId, MINI_P122_REVIEWER_ID: reviewer, MINI_P122_PROVIDER_WS: provider,
      MINI_P122_RECEIVER_WS: receiver } = process.env;
    if (!author || !op || !first || !authorId || !reviewer || !provider || !receiver) throw new Error("Missing disposable stale-share scopes.");
    const originalPath = `/agent-service-rehearsals/${first}`;
    const membership = `/workspaces/${receiver}/members`;
    const sent = () => local(portal, author, "GET", `/workspaces/${provider}/agent-service-rehearsals?direction=sent`);
    const original = await local(portal, author, "GET", originalPath);
    const before = await sent();
    let removed = false;
    fx.request.mockImplementation((_account, method, path, body) => local(portal, author, method, path, body));
    try {
      await show("author", authorId, provider, false, ({ service, teams, followUp }, onClose) =>
        h(PrepareRehearsalShare, { key: followUp.previous.publicationId, account: "author", person: authorId,
          workspace: provider, service, teams, followUp, onClose }));
      await click(new RegExp(first.slice(-8)));
      await click("Prepare follow-up rehearsal");
      await vi.waitFor(() => expect(text()).toContain("Same receiving team and reviewer"));
      await loadFile(readFileSync(need(process.env.MINI_P122_FOLLOW_UP_FILE, "process.env.MINI_P122_FOLLOW_UP_FILE"), "utf8"));
      await click("Preview for reviewer");
      await click("Share with reviewer");
      await local(portal, op, "DELETE", `${membership}/${reviewer}`);
      removed = true;
      await click("Confirm share");
      await vi.waitFor(() => expect(text()).toContain("The named reviewer is no longer eligible. Nothing was shared."));
      expect(text()).toContain("Offline rehearsal loaded. Nothing shared.");
      expect(text()).toContain("Same receiving team and reviewer");
      expect(root.querySelector('[aria-label="Comparison preview"]')).toBeNull();
      expect(root.querySelector('[aria-label="Pending rehearsal share"]')).toBeNull();
      expect(fx.receipts.size).toBe(0);
      expect(await sent()).toEqual(before);
      expect(await local(portal, author, "GET", originalPath)).toEqual(original);
      await local(portal, op, "PUT", membership, { members: [{ userId: reviewer, role: "admin" }] });
      removed = false;
      // The loaded comparison can be used again, but the reviewer and predecessor can't silently change.
      await click("Preview for reviewer");
      await click("Share with reviewer");
      expect(root.querySelector('[aria-label="Confirm rehearsal share"]')?.textContent).toContain(original.publication.reviewer.name);
      await click("Cancel share");
      expect(fx.request.mock.calls.filter(([, m, p]) => m === "POST" && p.endsWith("/rehearsals"))).toHaveLength(1);
      expect(await sent()).toEqual(before);
    } finally {
      if (removed) await local(portal, op, "PUT", membership, { members: [{ userId: reviewer, role: "admin" }] });
    }
  });
}

if (process.env.MINI_P122_LEGACY_PHASE) it("P122 keeps linked rehearsal drafts intact across an older Portal upgrade", async () => {
  const older = process.env.MINI_P122_LEGACY_PHASE === "older";
  const portal = new URL(need(process.env.MINI_P122_LEGACY_BASE, "process.env.MINI_P122_LEGACY_BASE"));
  const { MINI_P122_AUTHOR: author, MINI_P122_REVIEWER: reviewer, MINI_P122_ORIGINAL_ID: first,
    MINI_P122_AUTHOR_ID: authorId, MINI_P122_REVIEWER_ID: reviewerId, MINI_P122_PROVIDER_WS: provider,
    MINI_P122_RECEIVER_WS: receiver, MINI_P122_FOLLOW_UP_FILE: file } = process.env;
  if (!author || !reviewer || !first || !authorId || !reviewerId || !provider || !receiver || !file) {
    throw new Error("Missing disposable earlier-Portal scopes.");
  }
  const original = `/agent-service-rehearsals/${first}`;
  const posts = () => fx.request.mock.calls.filter(([, m]) => m === "POST");
  fx.request.mockImplementation((account, method, path, body) => local(portal, account === "author" ? author : reviewer, method, path, body));
  if (older) {
    await show("reviewer", reviewerId, receiver, true);
    await click(new RegExp(first.slice(-8)));
    await click("Request changes");
    expect(editor()).toBeNull();
    expect(text()).toContain("This Portal supports a decision without a feedback note.");
    await click("Confirm decision");
    await vi.waitFor(() => expect(evidence()?.textContent).toContain("Changes requested"));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[3]).toEqual({ reviewBinding:expect.any(String), decision:"request_changes" });
  }

  const saved = await local(portal, author, "GET", original);
  const openAuthor = () => show("author", authorId, provider, false, ({ service, teams, followUp }, onClose) =>
    h(PrepareRehearsalShare, { key: followUp.previous.publicationId, account:"author", person:authorId,
      workspace:provider, service, teams, followUp, onClose }));
  await openAuthor();
  await click(new RegExp(first.slice(-8)));
  if (older) {
    await vi.waitFor(() => expect(text()).toContain("This Portal does not support feedback notes for rehearsals."));
    expect(text()).toContain("Upgrade Portal to prepare a linked follow-up");
    expect(buttonInEvidence("Prepare follow-up rehearsal")).toBe(false);
    // Exercise a draft already loaded in a composer. The capability still comes from that genuine older Portal.
    const team = saved.publication.reviewerWorkspace;
    const service = { ...ownerService(authorId, provider, [team], saved.publication.service.id), revision: saved.publication.service.revision };
    const followUp = { previous:{ publicationId:first, comparisonDigest:saved.publication.comparisonDigest,
      serviceRevision:saved.publication.service.revision, decision:"request_changes" as const, decisionRecordedAt:saved.decision.recordedAt },
      earlierComparison:saved.publication.comparison, receiver:team, reviewer:saved.publication.reviewer };
    await act(async () => render(h(PrepareRehearsalShare, { account:"author", person:authorId,
      workspace:provider, service, teams:[team], followUp, onClose:vi.fn() }), root));
  } else {
    expect(text()).not.toContain("This Portal does not support feedback notes for rehearsals.");
    await click("Prepare follow-up rehearsal");
  }
  await vi.waitFor(() => expect(text()).toContain("Same receiving team and reviewer"));
  await loadFile(readFileSync(file, "utf8"));
  await click("Preview for reviewer");
  if (older) {
    await vi.waitFor(() => expect(text()).toContain("This Portal does not support linked follow-up rehearsals. Upgrade Portal, then preview again."));
    expect(text()).toContain("Offline rehearsal loaded. Nothing shared.");
    expect(root.querySelector('[aria-label="Comparison preview"]')).toBeNull();
    expect(posts()).toHaveLength(1); // Only the earlier note-free decision, no preview or share.
    return;
  }
  await click("Share with reviewer");
  expect(posts().map(([, , p]) => p)).toEqual([expect.stringMatching(/\/rehearsal-preview$/)]);
  await click("Confirm share");
  await vi.waitFor(() => expect(text()).toContain("Find it in Sent rehearsals."));
  expect(posts()).toHaveLength(2);
  expect(posts()[1]?.[3]).toMatchObject({ preview:{ respondingTo:first, reviewerWorkspaceId:receiver, reviewerId } });
});

it.each([false, true])("retries the saved rehearsal share check without sending (saved: %s)", async saved => {
  const team = { id: "support-team-fixture", name: "Support" };
  const service = ownerService("owner", "eng", [team]);
  const marker = { v: 1, serviceId: service.id, revision: service.revision, requestId: "request-fixture-001",
    reviewerId: "reviewer-fixture-001", reviewerWorkspaceId: team.id, comparisonDigest: "b".repeat(64), reviewBinding: "c".repeat(64) };
  const report = { kind: "mini.agent.shadow-rehearsal.v1", fixtureDigest: "a".repeat(64),
    names: { current: "standard", candidate: "codex-wire" },
    configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") },
    rows: suite.map(row => ({ id: row.id, team: row.team })) };
  let reads = 0;
  fx.device.host = {
    get: async () => { if (++reads === 1) throw new Error("Temporary fixture storage failure"); return saved ? marker : undefined; },
    compareExchange: async () => { throw new Error("Reading the existing receipt must not write."); },
  };
  fx.kv.get.mockClear();
  fx.kv.compareExchange.mockClear();
  await showPrepare("fixture-author-share-retry", "owner", "eng", service, [team]);
  const picker = need(root.querySelector<HTMLInputElement>('input[type="file"]'), "rehearsal file picker");
  const contents = JSON.stringify(report);
  const file = new File([contents], "fixture.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => contents });
  Object.defineProperty(picker, "files", { configurable: true, value: [file] });
  await act(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(text()).toContain("Offline rehearsal loaded. Nothing shared."));
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry saved share check"), "read-only retry");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(fx.kv.get.mock.calls).toHaveLength(2));
  expect(fx.kv.get.mock.calls[1]).toEqual(fx.kv.get.mock.calls[0]);
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).toBeNull());
  if (saved) await vi.waitFor(() => expect(text()).toContain("Mini could not tell whether your last share, for version 2, went through."));
  else expect(text()).toContain("Offline rehearsal loaded. Nothing shared.");
  expect(fx.request).not.toHaveBeenCalled();
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
});

it.each(["same row with feedback", "another row during composition", "Sent rehearsals", "Older rehearsals"])("keeps unsent feedback when navigating %s", async scenario => {
  const row = (id: string, name: string) => ({ id, service: { id: "svc", name, revision: 1 },
    decision: null, publishedAt: 1, otherWorkspaceName: "Provider" });
  const a = row("asr_fixture_first", "First review"), b = row("asr_fixture_second", "Second review");
  const publication = (summary: typeof a) => ({
    ...summary, reviewer: { id: "reviewer", name: "Reviewer" }, author: { id: "sender", name: "Sender" },
    providerWorkspace: { id: "eng", name: "Engineering" }, reviewerWorkspace: { id: "ops", name: "Operations" },
    published: true, portalVerifiedReplay: false, failed: false, incomplete: false,
    comparisonDigest: "a".repeat(64), reviewBinding: (summary === a ? "c" : "d").repeat(64), comparison: {
      fixtureDigest: "b".repeat(64), names: { current: "standard", candidate: "codex-wire" },
      configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig("codex-wire") }, rows: [] },
  });
  fx.request.mockImplementation((_account, method, path) => {
    expect(method).toBe("GET");
    const target = [a, b].find(r => path.endsWith(`/${r.id}`));
    return Promise.resolve(target ? { publication: publication(target), decision: null, feedbackVersion: 1 }
      : { rehearsals: [a, b], nextBefore: "fixture-cursor" });
  });
  const priorCAS = fx.kv.compareExchange.mock.calls.length;
  await show("reviewer-account", "reviewer", "ops", true);
  await click(/Open First review/);
  await click("Request changes");
  const field = need(editor(), "feedback editor");
  const composing = scenario === "another row during composition";
  const draft = "Check this evidence again.";
  if (composing) await act(async () => {
    field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    field.value = draft;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  else await typeFeedback(draft);
  const readsBefore = fx.request.mock.calls.length;
  const direction = scenario === "Sent rehearsals";
  const paging = scenario === "Older rehearsals";
  const navigation = direction || paging ? scenario : composing ? /Open Second review/ : /Open First review/;
  await click(navigation);
  expect(text()).toContain("Finish or cancel this feedback draft");
  expect(editor()).toBe(field);
  expect(field.value).toBe(draft);
  expect(fx.request.mock.calls).toHaveLength(readsBefore);
  if (composing) await act(async () => { field.dispatchEvent(new Event("compositionend", { bubbles: true })); });
  await click("Cancel decision");
  expect(text()).not.toContain("Finish or cancel this feedback draft");
  await click(direction || paging ? navigation : /Open Second review/);
  await vi.waitFor(() => expect(fx.request.mock.calls).toHaveLength(readsBefore + 1));
  const target = fx.request.mock.calls.at(-1)?.[2];
  if (direction) expect(target).toMatch(/direction=sent$/);
  else if (paging) expect(target).toMatch(/direction=received&before=fixture-cursor$/);
  else expect(target).toMatch(/\/asr_fixture_second$/);
  expect(fx.kv.compareExchange.mock.calls).toHaveLength(priorCAS);
  expect(editor()).toBeNull();
});

it("shows only the locally checked rehearsal profiles and score coverage before any Portal preview", async () => {
  const team = { id: "support", name: "Support" };
  const service = ownerService("owner", "eng", [team]);
  const score = { passed: true, modelCalls: 1, policyDenials: 0, latencyMs: 10, failedChecks: [], usage: { label: "unknown" } };
  const localReport = (candidate: "short-answer" | "codex-wire", present: number) => JSON.stringify({
    kind: "mini.agent.shadow-rehearsal.v1", fixtureDigest: "b".repeat(64),
    names: { current: "standard", candidate },
    configs: { current: agentRehearsalConfig("standard"), candidate: agentRehearsalConfig(candidate) },
    rows: suite.map((row, i) => ({ id: row.id, team: row.team, ...(i < present ? { current: score, candidate: score } : {}) })),
  });
  const summary = () => root.querySelector('[aria-label="Local comparison summary"]')?.textContent;
  const pick = async (contents: string) => {
    const input = need(root.querySelector<HTMLInputElement>('input[type="file"]'), "rehearsal chooser");
    const file = new File([contents], "private-local.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: async () => contents });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  const mutations = fx.kv.compareExchange.mock.calls.length;
  await showPrepare("author", "owner", "eng", service, [team]);
  expect(summary()).toBeUndefined();
  await pick(localReport("short-answer", 1));
  expect(summary()).toBe("Current: Standard replay · Candidate: Short-answer replay · Scored in both: 1 of 3 fixtures.");
  await pick(localReport("codex-wire", 0));
  expect(summary()).toBe("Current: Standard replay · Candidate: Codex wire replay · Scored in both: 0 of 3 fixtures.");
  expect(text()).not.toContain("private-local.json");
  expect(text()).not.toContain("bbbbbbbbbbbb");
  expect(text()).toContain("Offline rehearsal loaded. Nothing shared.");
  await pick("not json");
  expect(summary()).toBeUndefined();
  expect(fx.request).not.toHaveBeenCalled();
  expect(fx.kv.compareExchange.mock.calls).toHaveLength(mutations);
});
