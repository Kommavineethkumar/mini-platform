// @vitest-environment happy-dom
import { readFileSync, writeFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Gateway } from "./sections/Gateway";
import { setAccount } from "./portal";
import { parseRehearsal, rehearsalReviewProjection } from "./strategyRehearsal";

const fx = vi.hoisted(() => ({ request: vi.fn(), role: "admin", account: "fixture" }));
vi.mock("./session", () => ({ useSession: () => ({ account: fx.account, org: { id: "org-1" }, role: fx.role, isOperator: false }) }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { portal: { request: fx.request } } }));

const score = { passed: true, failedChecks: [] as string[], modelCalls: 4, policyDenials: 0, latencyMs: 1, usage: { label: "reported", inputTokens: 10, outputTokens: 5 } };
const fixture = () => ({
  kind: "mini.agent.shadow-rehearsal.v1",
  fixtureDigest: "a".repeat(64),
  status: "required checks passed", // A summary in a local file cannot override its rows.
  names: { current: "standard", candidate: "short-answer" },
  configs: {
    current: { backend:"anthropic", strategy:"full-replay", maxSteps:12, tokenBudget:60_000, maxTokens:4096 },
    candidate: { backend:"anthropic", strategy:"unverified-release-answer", maxSteps:12, tokenBudget:60_000, maxTokens:4096 },
  },
  rows: [
    { team: "Release engineering", id: "goal_completion", current: score, candidate: { ...score, passed: false, failedChecks: ["goal_resolved"], latencyMs: 0, modelCalls: 2, usage: { label: "estimated", outputTokens: 5 } } },
    { team: "Operations", id: "denied_write", current: score, candidate: { ...score, policyDenials: 1 } },
    { team: "Operations", id: "usage_missing", current: { ...score, usage: { label: "unknown" } } },
  ],
});
const root = document.createElement("div");
const content = () => document.body.textContent ?? "";
const teamSummary = () => document.body.querySelector('[aria-label="Comparison by team"]')?.textContent;
const button = (name: string) => [...document.body.querySelectorAll("button")].find(b => b.textContent === name);
async function show() {
  await act(async () => { render(h(Gateway, {}), root); });
  await vi.waitFor(() => expect(content()).toContain("AI budgets"));
}
async function open() { await act(async () => { button("Open rehearsal file")?.click(); }); }
async function choose(text: string | Promise<string> | null, name = "fixture.json") {
  const field = document.body.querySelector<HTMLInputElement>('input[type="file"]');
  if (!field) throw new Error("No rehearsal file picker");
  Object.defineProperty(field, "files", { configurable: true, value: text === null ? [] : [{ name, size: 100, text: () => Promise.resolve(text) }] });
  await act(async () => { field.dispatchEvent(new Event("change", { bubbles: true })); });
}
beforeEach(() => {
  document.body.append(root);
  fx.account = "fixture";
  fx.role = "admin";
  setAccount(fx.account);
  fx.request.mockReset().mockImplementation(async (_a: string, method: string, url: string) => {
    if (method === "GET" && url === "/orgs/org-1/gateway") return { gateway: { enabled: false }, usage: {}, canManage: fx.role === "admin" };
    if (method === "GET" && url === "/orgs/org-1/workspaces") return { workspaces: [] };
    if (method === "GET" && url.includes("/gateway/requests")) return { requests: [], canSeeEveryone: false };
    throw new Error("Unexpected Portal request");
  });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); setAccount(""); });

it("previews acceptance per team and usage provenance, does not transmit the file or promote the candidate", async () => {
  await show(); await open();
  const requestsBefore = fx.request.mock.calls.length;
  await choose(JSON.stringify(fixture()));
  await vi.waitFor(() => expect(content()).toContain("Required checks failed"));
  for (const evidence of ["Release engineering: Release evidence", "Operations: Missing usage", "Some checks were not run", "Estimated aggregate: 5 tokens", "Usage: Unknown", "Spend: Unknown", "1 policy denial"]) expect(content()).toContain(evidence);
  expect(teamSummary()).toContain("Release evidence: Regression (passed → failed). Faster local replay still failed.");
  expect(teamSummary()).toContain("Denied write: Both passed.");
  expect(teamSummary()).toContain("Missing usage: Incomplete (candidate not run).");
  expect(content()).not.toContain("Fixture checks passed");
  expect(document.body.querySelector('[aria-label="Failed required checks"]')?.textContent)
    .toContain("The release goal was completed or blocked with a reason");
  expect(fx.request.mock.calls).toHaveLength(requestsBefore);
  expect(button("Promote")).toBeUndefined();
});

it("shows the latest selected rehearsal filename and preserves a preview on picker cancellation", async () => {
  await show(); await open();
  const requestsBefore = fx.request.mock.calls.length;
  const picked = () => document.body.querySelector(".mini-file-n")?.textContent;
  let resolve!: (text: string) => void;
  const held = new Promise<string>(done => { resolve = done; });
  try {
    await choose(held, "old-review.json");
    expect(picked()).toBe("old-review.json");
    expect(content()).toContain("Reading rehearsal");
    await choose("{}", "current-invalid.json");
    expect(picked()).toBe("current-invalid.json");
    expect(content()).toContain("Mini Agent rehearsal file");
    await act(async () => { resolve(JSON.stringify(fixture())); await held; });
    expect(picked()).toBe("current-invalid.json");
    expect(content()).not.toContain("Required checks failed");

    await choose(JSON.stringify(fixture()), "current-review.json");
    expect(picked()).toBe("current-review.json");
    expect(content()).toContain("Required checks failed");
    const field = document.body.querySelector('input[type="file"]');
    if (!field) throw new Error("No rehearsal file picker");
    await act(() => { field.dispatchEvent(new Event("cancel", { bubbles: true })); });
    expect(picked()).toBe("current-review.json");
    expect(content()).toContain("Required checks failed");
    await choose(null);
    expect(picked()).toBe("No file chosen");
    expect(content()).not.toContain("Required checks failed");
    expect(fx.request.mock.calls).toHaveLength(requestsBefore);
  } finally { resolve(JSON.stringify(fixture())); }
});

it("refuses a rehearsal if the recorded lane settings do not match the displayed profile", async () => {
  const example = fixture();
  const swapped = { ...example, configs:{ current:example.configs.candidate, candidate:example.configs.current } };
  const drifted = { ...example, configs:{ ...example.configs, candidate:{ ...example.configs.candidate, maxSteps:99 } } };
  const extra = { ...example, configs:{ ...example.configs, candidate:{ ...example.configs.candidate, provider:"unexpected" } } };
  for (const invalid of [swapped, drifted, extra, { ...example, configs:undefined }]) {
    expect(() => parseRehearsal(JSON.stringify(invalid))).toThrow(/lane settings/i);
  }
  await show(); await open();
  const requestsBefore = fx.request.mock.calls.length;
  await choose(JSON.stringify(example));
  const current = document.body.querySelector('[aria-label="Current rehearsal settings"]')?.textContent;
  const candidate = document.body.querySelector('[aria-label="Candidate rehearsal settings"]')?.textContent;
  expect(current).toContain("Full replay");
  expect(candidate).toContain("Release answer without evidence");
  expect(candidate).toContain("60,000 token budget");
  expect(candidate).toContain("4,096 maximum output tokens");
  await choose(JSON.stringify(swapped));
  expect(content()).toContain("recorded lane settings");
  expect(content()).not.toContain("Required checks failed");
  expect(fx.request.mock.calls).toHaveLength(requestsBefore);
});

it("refuses a score marked as passed when a required check failed", () => {
  const example = fixture();
  const row = example.rows[0];
  const candidate = row?.candidate;
  if (!row || !candidate) throw new Error("no candidate row");
  row.candidate = { ...candidate, passed:true };
  expect(() => parseRehearsal(JSON.stringify(example))).toThrow(/complete-format/i);
});

it("cancels stale reads when switching accounts and hides owner controls from a member", async () => {
  await show(); await open();
  let resolve: (text: string) => void = () => {};
  await choose(new Promise<string>(r => { resolve = r; }));
  expect(content()).toContain("Reading rehearsal");
  fx.account = "other";
  setAccount(fx.account);
  fx.role = "member";
  await show();
  await act(async () => { resolve(JSON.stringify(fixture())); });
  expect(content()).not.toContain("Required checks failed");
  expect(button("Open rehearsal file")).toBeUndefined();
});

it("clears a prior verdict if the new file is invalid and refuses duplicate or missing cases", async () => {
  const example = fixture();
  const first = example.rows[0];
  expect(() => parseRehearsal(JSON.stringify({ ...example, rows: [first, first, first] }))).toThrow();
  expect(() => parseRehearsal(JSON.stringify({ ...example, rows: [first] }))).toThrow();
  await show(); await open();
  await choose(JSON.stringify(example));
  expect(content()).toContain("Required checks failed");
  await choose("{}");
  expect(content()).not.toContain("Required checks failed");
  expect(content()).toContain("Mini Agent rehearsal file");
});

const realPath = process.env.SHADOW_REHEARSAL_FIXTURE;
if (realPath) it("loads the exact Agent-generated rehearsal file into Gateway", async () => {
  await show(); await open();
  await choose(readFileSync(realPath, "utf8"));
  expect(content()).toContain("Required checks failed");
  expect(teamSummary()).toContain("Release evidence: Regression (passed → failed). Faster local replay still failed.");
  expect(teamSummary()).toContain("Missing usage: Both passed.");
  expect(content()).toContain("Release engineering: Release evidence");
  expect(content()).toContain("Usage: Unknown");
  expect(content()).toContain("Spend: Unknown");
  expect(content()).toContain("The release goal was completed or blocked with a reason");
});

const passingPath = process.env.SHADOW_REHEARSAL_PASS_FIXTURE;
if (passingPath) it("labels the Agent-generated Codex wire replay without treating it as a live provider result", async () => {
  await show(); await open();
  const requestsBefore = fx.request.mock.calls.length;
  await choose(readFileSync(passingPath, "utf8"));
  const candidate = document.body.querySelector('[aria-label="Candidate rehearsal settings"]')?.textContent;
  expect(candidate).toContain("Codex wire replay");
  expect(candidate).toContain("Full replay");
  expect(content()).toContain("Fixture checks passed");
  expect(content()).toContain("Estimated aggregate");
  expect(content()).toContain("Timing measures local replay only");
  expect(fx.request.mock.calls).toHaveLength(requestsBefore);
});


it("prepares a bounded review projection without sharing the file or its usage records", () => {
  const example = fixture();
  const projection = rehearsalReviewProjection(parseRehearsal(JSON.stringify({
    ...example, prompt:"Private content must not be projected", context:"/fixture/private/path",
  })));
  expect(projection.kind).toBe("mini.agent.shadow-review.v1");
  expect(projection.rows[0]?.candidate?.failedChecks).toEqual(["goal_resolved"]);
  expect(projection.rows[2]?.candidate).toBeUndefined();
  expect(projection.configs.candidate).toEqual(example.configs.candidate);
  const serialized = JSON.stringify(projection);
  expect(serialized).not.toContain('"usage"');
  expect(serialized).not.toContain("Private content");
  expect(serialized).not.toContain("/fixture/private/path");
});

const projectionPath = process.env.SHADOW_REHEARSAL_PROJECTION_PATH;
if (realPath && projectionPath) it("writes a review projection from the real Agent-generated rehearsal", () => {
  const projection = rehearsalReviewProjection(parseRehearsal(readFileSync(realPath, "utf8")));
  writeFileSync(projectionPath, JSON.stringify(projection), { flag:"wx" });
});
