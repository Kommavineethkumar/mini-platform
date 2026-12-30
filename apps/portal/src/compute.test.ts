// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { request as http } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { PortalError } from "./host";
import { act } from "preact/test-utils";
import { Compute } from "./sections/Compute";
import { computeSubmissionStore } from "./computeReceipt";
import { SessionProvider, type Session } from "./session";
import { setAccount } from "./portal";

const { request, confirm, saved, kv, context, activation, intervals } = vi.hoisted(() => {
  const saved = new Map<string, unknown>();
  const activation = new Set<(shown:boolean) => void>();
  const context = { workspace: "fixture-host" }, intervals = new Set<() => void>();
  return { request: vi.fn(), confirm: vi.fn(), saved, context, activation, intervals, kv: {
    get: vi.fn(async (key: string, workspace: string) => {
      if (workspace !== context.workspace) throw new Error("Different test workspace");
      return saved.get(key);
    }),
    compareExchange: vi.fn(async (key: string, before: unknown, after: unknown, workspace: string) => {
      if (workspace !== context.workspace) throw new Error("Different test workspace");
      if (JSON.stringify(saved.get(key)) !== JSON.stringify(before)) return false;
      if (after === undefined) saved.delete(key); else saved.set(key, after);
      return true;
    }),
  } };
});
vi.mock("./host", async (original) => ({
  ...await original<typeof import("./host")>(),
  mini: { context, kv, portal: { request }, activeInterval: (fn: () => void) => { intervals.add(fn); return () => { intervals.delete(fn); }; }, onActive: (fn: (shown:boolean) => void) => {
    activation.add(fn); fn(true); return () => { activation.delete(fn); };
  } },
}));
vi.mock("./kitx", async (original) => ({
  ...await original<typeof import("./kitx")>(),
  confirmDialog: confirm,
}));
import { grantBody, jobBody, jobIsOpen, jobStateLine, kindName, normJob, normPools, parseNumbers, resultWords, retryAfterSeconds, runnerState, shareFull, shareLine, unallocated } from "./compute";
import { SECTIONS, can, canOpenSection } from "./perms";

function need<T>(v: T | null | undefined, what: string): T {
	if (v == null) throw new Error(`missing ${what}`);
	return v;
}

const counts = { queued: 1, running: 2, done: 3, failed: 0 };

describe("normPools", () => {
  it("reads owned and granted pools and tolerates a missing field", () => {
    const p = normPools({
      owned: [{ id: "p1", name: "Shared", status: "open", maxQueue: 20, leaseMs: 60000, queued: 4, teams: [{ id: "o1", name: "A", maxConcurrent: 2, maxQueued: 5, counts }], runners: [{ id: "r1", name: "r", status: "ready", kinds: ["mock.complete"], online: true }] }],
      granted: [{ id: "p2", name: "Theirs", owner: "Acme", queueDepth: 3, share: { maxConcurrent: 1, maxQueued: 2, counts }, runners: [{ name: "r", status: "ready", kinds: [], online: false }] }],
    });
    expect(p.owned[0].teams[0].counts.running).toBe(2);
    expect(p.owned[0].runners[0].accepts).toEqual([]);
    expect(p.owned[0].runners[0].needsCleanup).toBe(false);
    expect(p.granted[0].owner).toBe("Acme");
    expect(normPools(null)).toEqual({ owned: [], granted: [] });
  });
  it("a team's view of a runner carries no id and no token", () => {
    const g = normPools({ granted: [{ id: "p", runners: [{ name: "r", status: "ready", id: "secret", token: "mrt_x" }] }] }).granted[0].runners[0];
    expect(Object.keys(g).sort()).toEqual(["kinds", "name", "online", "status"]);
  });
});

describe("readings", () => {
  it("says how much of the share is in use and when it is full", () => {
    const s = { maxConcurrent: 3, maxQueued: 5, counts };
    expect(shareLine(s)).toBe("2 of 3 running · 1 of 5 waiting");
    expect(shareFull(s)).toBe(false);
    expect(shareFull({ ...s, counts: { ...counts, queued: 5 } })).toBe(true);
  });
  it("says a result in words, and leaves a shape it does not know to the technical details", () => {
    expect(resultWords({ value: 16.5 })).toBe((16.5).toLocaleString());
    expect(resultWords({ completion: " Ready. ", tokens: 1 })).toBe("Ready.");
    expect(resultWords("Done")).toBe("Done");
    for (const odd of [null, {}, { value: { a: 1 } }, [1, 2], { completion: "" }]) expect(resultWords(odd)).toBeNull();
    expect([kindName("data.summarize"), kindName("later.kind")]).toEqual(["Number summary", "later.kind"]);
  });
  it("names runner states, with drain and clean-up ahead of ready", () => {
    expect(runnerState({ status: "ready", online: true }).label).toBe("Ready");
    expect(runnerState({ status: "ready", online: false }).label).toBe("Offline");
    expect(runnerState({ status: "ready", online: true, needsCleanup: true }).label).toBe("Cleaning up");
    expect(runnerState({ status: "draining", online: true }).label).toBe("Finishing up");
    expect(runnerState({ status: "drained", online: false }).label).toBe("Takes no new jobs");
  });
  it("explains why a job is where it is, and never offers another host", () => {
    const j = normJob({ id: "j", state: "queued", waiting: "no_eligible_runner", attempts: 0, maxAttempts: 2 });
    expect(jobStateLine(j)).toContain("not run anywhere else");
    expect(jobStateLine(normJob({ state: "queued", ahead: 2 }))).toContain("2 of your team's jobs ahead");
    expect(jobStateLine(normJob({ state: "leased", attempts: 2, maxAttempts: 2 }))).toBe("Running · attempt 2 of 2");
    expect(jobStateLine(normJob({ state: "failed", error: "lease_expired" }))).toContain("stopped answering");
    expect(jobStateLine(normJob({ state: "cancelled", error: "grant_removed" }))).toContain("access to this pool was removed");
    expect(jobIsOpen(normJob({ state: "leased" }))).toBe(true);
    expect(jobIsOpen(normJob({ state: "done" }))).toBe(false);
  });
  it("reads the retry hint of a full share", () => {
    expect(retryAfterSeconds({ retryAfterMs: 2000 })).toBe(2);
    expect(retryAfterSeconds({ retryAfterMs: 100 })).toBe(1);
    expect(retryAfterSeconds(undefined)).toBeNull();
    expect(retryAfterSeconds({ retryAfterMs: "x" })).toBeNull();
  });
});

describe("job forms", () => {
  it("parses numbers and rejects anything else", () => {
    expect(parseNumbers("1, 2.5\n-3  4e2")).toEqual([1, 2.5, -3, 400]);
    expect(parseNumbers("1, two")).toBeNull();
    expect(parseNumbers("Infinity")).toBeNull();
    expect(parseNumbers("")).toEqual([]);
  });
  it("builds the data job body and says what is wrong", () => {
    expect(jobBody({ kind: "data.summarize", values: "1 2 3", op: "mean" })).toEqual({ body: { kind: "data.summarize", input: { values: [1, 2, 3], op: "mean" } } });
    expect(jobBody({ kind: "data.summarize", values: "", op: "sum" })).toEqual({ error: "Enter at least one number." });
    expect(jobBody({ kind: "data.summarize", values: "a", op: "sum" })).toHaveProperty("error");
  });
  it("builds the mock provider body from the prompt alone", () => {
    expect(jobBody({ kind: "mock.complete", prompt: "  hello  " })).toEqual({ body: { kind: "mock.complete", input: { prompt: "hello" } } });
    expect(jobBody({ kind: "mock.complete", prompt: "  " })).toHaveProperty("error");
    expect(jobBody({ kind: "mock.complete", prompt: "x".repeat(4001) })).toHaveProperty("error");
  });
});

describe("grants", () => {
  const pool = { maxQueue: 10, teams: [{ id: "a", maxQueued: 4 }, { id: "b", maxQueued: 3 }] };
  it("keeps the shares within the pool's queue", () => {
    expect(unallocated(pool)).toBe(3);
    expect(grantBody({ team: "c", maxConcurrent: "1", maxQueued: "3" }, pool)).toEqual({ body: { team: "c", maxConcurrent: 1, maxQueued: 3 } });
    expect(grantBody({ team: "c", maxConcurrent: "1", maxQueued: "4" }, pool)).toHaveProperty("error");
  });
  it("lets a team's own share be changed without counting it twice", () => {
    expect(grantBody({ team: "a", maxConcurrent: "1", maxQueued: "7" }, pool, "a")).toHaveProperty("body");
    expect(grantBody({ team: "a", maxConcurrent: "1", maxQueued: "8" }, pool, "a")).toHaveProperty("error");
  });
  it("refuses values the server would refuse", () => {
    for (const [c, q] of [["0", "1"], ["33", "1"], ["1.5", "1"], ["1", "0"], ["1", "11"], ["x", "1"]]) expect(grantBody({ team: "c", maxConcurrent: c, maxQueued: q }, pool), `${c}/${q}`).toHaveProperty("error");
    expect(grantBody({ team: " ", maxConcurrent: "1", maxQueued: "1" }, pool)).toHaveProperty("error");
  });
});

describe("the section", () => {
  it("is open to every role, and only owners and admins run pools", () => {
    expect(SECTIONS.some((s) => s.id === "compute")).toBe(true);
    for (const r of ["owner", "admin", "approver", "developer", "member", "guest"]) expect(canOpenSection("compute", r)).toBe(true);
    expect(can("admin", "compute.manage")).toBe(true);
    expect(can("member", "compute.manage")).toBe(false);
  });
});

function computeView() {
  const root = document.createElement("div");
  document.body.append(root);
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return {
    root, flush,
    async show(account: string, orgId = "same-org", person = account, role: Session["role"] = "member") {
      setAccount("ambient-fixture");
      const org = { id: orgId, name: "Fixture org", role, workspaces: [] };
      const noop = async () => {};
      const session: Session = {
        account, org, me: { user: { id: person, email: "fixture@example.test", name: "Fixture" }, orgs: [org] },
        role, isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "fixture.invalid", people: [],
        nameOf: () => "Fixture", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
        nav: { section: "compute", params: {} }, go: () => {}, switchOrg: () => {},
        reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0,
      };
      await act(async () => { render(h(SessionProvider, { session, children: h(Compute, {}) }), root); });
      await flush();
    },
    close() { render(null, root); root.remove(); },
  };
}
function delayed<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => { resolve = ok; });
  return { promise, resolve };
}
const poolsPath = "/orgs/same-org/compute/pools";
const jobsPath = "/orgs/same-org/compute/jobs";
const fixturePools = (name: string) => ({ owned: [], granted: [{ id: "pool-fixture", name, owner: "Fixture team", accepts: [{ kind: "data.summarize", does: "Summarize numbers" }] }] });
const fixtureJobs = (value: string) => ({
  jobs: [
    { id: "result", poolId: "pool-fixture", kind: "data.summarize", state: "done", result: value },
    { id: "working", poolId: "pool-fixture", kind: "data.summarize", state: "queued" },
  ],
});

it("switches shared compute reads, clears the previous draft and ignores a late refresh", async () => {
  const view = computeView();
  const late = delayed<ReturnType<typeof fixtureJobs>>();
  const bravo = delayed<ReturnType<typeof fixturePools>>();
  let alphaJobs = 0;
  request.mockReset().mockImplementation((account, _method, path) => {
    if (path === poolsPath) return account === "bravo" ? bravo.promise : fixturePools("Alpha pool");
    if (path === jobsPath) {
      if (account === "bravo") return fixtureJobs("Bravo result");
      return ++alphaJobs === 1 ? fixtureJobs("Alpha result") : late.promise;
    }
  });
  try {
    await view.show("alpha");
    expect(view.root.textContent).toContain("Alpha result");
    const draft = view.root.querySelector("textarea");
    if (!draft) throw new Error("Missing numbers draft");
    await act(async () => { draft.value = "12,34"; draft.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(view.root.querySelector("textarea")?.value).toBe("12,34");
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await view.show("bravo");
    expect(view.root.textContent).not.toContain("Alpha result");
    expect(view.root.textContent).not.toContain("Alpha pool");
    expect(view.root.querySelector('[aria-label="Loading"]')).not.toBeNull();
    await act(async () => { bravo.resolve(fixturePools("Bravo pool")); late.resolve(fixtureJobs("Late alpha result")); });
    await view.flush();
    expect(view.root.textContent).toContain("Bravo result");
    expect(view.root.textContent).not.toContain("Late alpha result");
    expect(view.root.querySelector("textarea")?.value).toBe("");
    expect(request.mock.calls.filter(([a]) => a === "bravo")).toEqual([
      ["bravo", "GET", poolsPath, undefined],
      ["bravo", "GET", jobsPath, undefined],
    ]);
    expect(request.mock.calls.every(([a, method]) => a !== "ambient-fixture" && method === "GET")).toBe(true);
  } finally { view.close(); }
});

it("shows a job's answer with its record folded away, and says plainly what stopping a runner does", async () => {
  const view = computeView();
  request.mockReset().mockImplementation((_account, method, path) => {
    if (method === "POST") return {};
    if (path === jobsPath) return { jobs: [{ id: "j1", poolId: "pool-fixture", kind: "data.summarize", state: "done", result: { value: 42 } }] };
    if (path === poolsPath) return { ...fixturePools("Fixture pool"), owned: [{ id: "mine", name: "Our pool", maxQueue: 20, teams: [], runners: [{ id: "run1", name: "Desk Mac", status: "ready", online: true }] }] };
  });
  try {
    await view.show("alpha");
    const jobs = view.root.querySelector('table[aria-label="Jobs"]') ?? view.root.querySelector("table");
    expect(jobs?.textContent).toContain("Number summary");
    expect(jobs?.querySelector("details")?.open).toBe(false);
    expect(jobs?.querySelector("details")?.textContent).toContain('{"value":42}');
    expect(view.root.textContent).toContain("No team can use this pool yet.");
    const add = [...view.root.querySelectorAll<HTMLDetailsElement>("details.adm-addto")];
    expect(add.map((d) => [d.querySelector("summary")?.textContent, d.open])).toEqual([["Give a team a share", true], ["Add a runner", false]]);
    await act(async () => { view.root.querySelector<HTMLButtonElement>('button[aria-label="Stop taking new jobs on Desk Mac"]')?.click(); });
    expect(request.mock.calls.filter(([, method]) => method === "POST").map(([, , path]) => path)).toEqual(["/compute/pools/mine/runners/run1/drain"]);
  } finally { view.close(); }
});

it("does not send a shared compute cancellation confirmed after an account switch", async () => {
  const view = computeView();
  const choice = delayed<boolean>();
  confirm.mockReset().mockReturnValueOnce(choice.promise);
  request.mockReset().mockImplementation((_account, method, path) => {
    if (method === "POST") return {};
    return path === poolsPath ? fixturePools("Fixture pool") : fixtureJobs("Fixture result");
  });
  try {
    await view.show("alpha");
    const cancel = [...view.root.querySelectorAll("button")].find((b) => b.textContent === "Cancel");
    if (!cancel) throw new Error("Missing test job");
    await act(async () => { cancel.click(); });
    expect(confirm).toHaveBeenCalledTimes(1);
    await view.show("bravo");
    await act(async () => { choice.resolve(true); });
    await view.flush();
    expect(request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    const currentCancel = [...view.root.querySelectorAll("button")].find((b) => b.textContent === "Cancel");
    if (!currentCancel) throw new Error("Missing current test job");
    confirm.mockResolvedValueOnce(true);
    await act(async () => { currentCancel.click(); });
    await view.flush();
    expect(request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([
      ["bravo", "POST", `${jobsPath}/working/cancel`, undefined],
    ]);
  } finally { view.close(); }
});

it("reopens an exact locally saved submission check without sending the numeric input again", async () => {
  saved.clear();
  const view = computeView();
  const real = process.env.MINI_P119_LOOPBACK ? new URL(process.env.MINI_P119_LOOPBACK) : null;
  if (real && (real.protocol !== "http:" || real.hostname !== "127.0.0.1" || real.pathname !== "/portal/v1" || real.username || real.password)) {
    throw new Error("Not a local Portal fixture");
  }
  const org = process.env.MINI_P119_TEAM ?? "same-org";
  const pool = process.env.MINI_P119_POOL ?? "pool-fixture";
  const realPools = `/orgs/${org}/compute/pools`, realJobs = `/orgs/${org}/compute/jobs`;
  const endpoint = `${realPools}/${pool}/submissions/`;
  let admitted: unknown;
  let puts = 0;
  request.mockReset().mockImplementation(async (account, method, path, body) => {
    const transfer = (): Promise<unknown> => {
      const token = account === "alpha" ? process.env.MINI_P119_SUBMITTER : account === "bravo" ? process.env.MINI_P119_TEAMMATE : undefined;
      if (!real || !token || !(method === "GET" && [realPools, realJobs].includes(path) ||
        path.startsWith(endpoint) && ["GET", "PUT"].includes(method))) throw new Error("Unexpected numeric test request");
      return new Promise((ok, fail) => {
        const req = http(new URL(real.href + path), {
          method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        }, (res) => {
          let bytes = "";
          res.setEncoding("utf8");
          res.on("data", (part) => { bytes += part; });
          res.on("end", () => {
            try {
              const value = JSON.parse(bytes);
              if (res.statusCode !== 200) { fail(value.error ?? new Error(`Fixture returned ${res.statusCode}`)); return; }
              ok(value);
            } catch (e) { fail(e); }
          });
        });
        req.on("error", fail);
        req.setTimeout(5_000, () => req.destroy(new Error("Fixture request timed out")));
        req.end(body === undefined ? undefined : JSON.stringify(body));
      });
    };
    if (real && method !== "PUT") return transfer();
    if (path === poolsPath) return fixturePools("Fixture pool");
    if (path === jobsPath) return { jobs: [] };
    const submissionId = path.split("/").at(-1);
    const scope = { receiptVersion: 1, poolId: "pool-fixture", submissionId };
    if (method === "PUT") {
      const marker = [...saved.values()][0] as Record<string, unknown>;
      expect(marker).toMatchObject({ v: 2, id: submissionId, fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
      expect(Object.keys(marker).every((key) => ["v", "id", "fingerprint", "retryId"].includes(key))).toBe(true);
      if (++puts === 1) throw { code: "network_error", message: "Fixture dropped request before delivery" };
      admitted = real ? await transfer() : { ...scope, state: "admitted", jobId: "job_fixture", admittedAt: 123 };
      throw { code: "network_error", message: "Fixture reply lost" };
    }
    if (admitted) return admitted;
    return { ...scope, state: "unconfirmed" };
  });
  const click = async (label: string) => {
    const button = () => [...view.root.querySelectorAll("button")].find((b) => b.textContent === label);
    await vi.waitFor(() => expect(button()?.disabled, label).toBe(false));
    await act(async () => { button()?.click(); });
  };
  try {
    await view.show("alpha", org);
    await vi.waitFor(() => expect(view.root.querySelector("textarea")).not.toBeNull());
    const field = view.root.querySelector("textarea");
    if (!field) throw new Error("Missing numeric input");
    await act(async () => { field.value = "12,34"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Submit job");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Check saved submission"));
    expect(saved.size).toBe(1);
    await view.show("bravo", org);
    await vi.waitFor(() => expect(view.root.querySelector("textarea")).not.toBeNull());
    expect(view.root.textContent).not.toContain("Check saved submission");
    await view.show("alpha", org);
    await click("Check saved submission");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Portal has not confirmed this submission"));
    const original = () => view.root.querySelector("textarea");
    const fill = async (value: string) => {
      const field = original();
      if (!field) throw new Error("Missing re-entry form");
      await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await fill("12,35");
    await click("Review original submission");
    await vi.waitFor(() => expect(view.root.textContent).toContain("does not match the original"));
    expect(puts).toBe(1);
    await fill("12,34");
    await click("Review original submission");
    expect(puts).toBe(1);
    await click("Retry exact submission");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Check saved submission"));
    await click("Check saved submission");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Portal admitted this job"));
    await vi.waitFor(() => expect(saved.size).toBe(0));
    const changes = request.mock.calls.filter(([, method]) => method !== "GET");
    expect(changes).toHaveLength(2);
    expect(changes[1]).toEqual(changes[0]);
    expect(admitted).toMatchObject({ state: "admitted", poolId: pool });
    expect(changes[0]).toEqual(["alpha", "PUT", expect.stringMatching(/\/submissions\/\d{13}-[a-f0-9]{32}$/), { kind: "data.summarize", input: { values: [12,34], op: "sum" } }]);
    expect(request.mock.calls.filter(([, method, path]) => method === "GET" && path === changes[0][2])).toHaveLength(4);
  } finally { view.close(); saved.clear(); }
});

it("requires a separate explicit submit when an older Portal lacks receipt support", async () => {
  saved.clear();
  const view = computeView();
  request.mockReset().mockImplementation(async (_account, method, path) => {
    if (path === poolsPath) return fixturePools("Fixture pool");
    if (path === jobsPath) return { jobs: [] };
    if (path.includes("/submissions/")) throw { code: "not_found", message: "No such endpoint." };
    if (method === "POST" && path.endsWith("/jobs")) return {};
    throw new Error("Unexpected test request");
  });
  const button = (title: string) => [...view.root.querySelectorAll("button")].find((b) => b.textContent === title);
  try {
    await view.show("alpha");
    const input = view.root.querySelector("textarea");
    if (!input) throw new Error("No numeric form");
    await act(async () => { input.value = "1,2"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => expect(button("Submit job")?.disabled).toBe(false));
    await act(async () => { button("Submit job")?.click(); });
    await vi.waitFor(() => expect(view.root.textContent).toContain("This Portal does not support submission receipts"));
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect(saved.size).toBe(0);
    await vi.waitFor(() => expect(button("Submit without receipt")?.disabled).toBe(false));
    await act(async () => { button("Submit without receipt")?.click(); });
    expect(request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([
      ["alpha", "POST", `${poolsPath}/pool-fixture/jobs`, { kind: "data.summarize", input: { values: [1,2], op: "sum" } }],
    ]);
  } finally { view.close(); saved.clear(); }
});

it("keeps earlier submission markers check-only instead of guessing the original input", async () => {
  saved.clear();
  const view = computeView();
  const marker = { v: 1 as const, id: `${Date.now()}-${"a".repeat(32)}` };
  const store = computeSubmissionStore("alpha", "alpha", "same-org", "pool-fixture", context.workspace);
  await store.exchange(undefined, marker);
  request.mockReset().mockImplementation(async (_account, _method, path) => {
    if (path === poolsPath) return fixturePools("Fixture pool");
    if (path === jobsPath) return { jobs: [] };
    return { receiptVersion: 1, poolId: "pool-fixture", submissionId: marker.id, state: "unconfirmed" };
  });
  const button = (title: string) => [...view.root.querySelectorAll("button")].find((b) => b.textContent === title);
  try {
    await view.show("alpha");
    await vi.waitFor(() => expect(button("Check saved submission")?.disabled).toBe(false));
    await act(async () => { button("Check saved submission")?.click(); });
    await vi.waitFor(() => expect(view.root.textContent).toContain("Portal has not confirmed this submission"));
    expect(button("Review original submission")).toBeUndefined();
    expect(button("Retry exact submission")).toBeUndefined();
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally { view.close(); saved.clear(); }
});

it.skipIf(!process.env.MINI_P119_TEST_HOST)("recovers an installed Portal submission after a Mini host restart", async () => {
  const {
    MINI_P119_TEST_HOST: binary, MINI_P119_TEST_HOST_SHA256: hostHash,
    MINI_P119_TEST_APP: appPath, MINI_P119_TEST_APP_SHA256: appHash,
    MINI_P119_LOOPBACK: base, MINI_P119_TEAM: org, MINI_P119_POOL: pool, MINI_P119_WORKSPACE: workspaceId,
  } = process.env;
  const portal = new URL(base ?? "");
  if (portal.protocol !== "http:" || portal.hostname !== "127.0.0.1" || !portal.port || portal.pathname !== "/portal/v1"
      || !org || !pool || !workspaceId || !binary || !appPath ||
      createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash ||
      createHash("sha256").update(readFileSync(appPath)).digest("hex") !== appHash) {
    throw new Error("Expected a pinned disposable Mini and Portal fixture");
  }
  const app = "dev.mini.portal";
  const fixture = await guardedHostFixture(binary, app, (c, m, status, detail) => new PortalError(c, m, status, detail));
  const view = computeView();
  const originalGet = need(kv.get.getMockImplementation(), "kv.get.getMockImplementation()");
  const originalCas = need(kv.compareExchange.getMockImplementation(), "kv.compareExchange.getMockImplementation()");
  const priorWorkspace = context.workspace;
  const endpoint = `/orgs/${org}/compute/pools/${pool}/submissions/`;
  let key = "", receiptPath = "", writes = 0;
  try {
    let host = await fixture.open();
    const connect = async (email: string) => {
      const { id: account } = await host.shell("POST", "/accounts", { portalUrl: portal.origin, email, password: "correct horse" });
      return { account, org, workspace: `${account}/${workspaceId}` };
    };
    const author = await connect("alice@a.test");
    const teammate = await connect("reviewer@a.test");
    expect(author.account).not.toBe(teammate.account);
    await host.shell("PUT", "/contexts/active", author);
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "file", path: appPath } });
    if (installed.status === "review") {
      await host.shell("POST", "/apps/install/confirm", {
        reviewId: installed.review.id,
        grants: installed.review.capabilities.filter((cap: { autoGranted: boolean; id: string }) =>
          !cap.autoGranted && ["portal.api", "storage.kv"].includes(cap.id)).map((cap: { id: string }) => cap.id),
      });
    }
    const verifyInstalled = async () => expect(await host.shell("GET", `/apps/${app}`))
      .toMatchObject({ id: app, sha256: appHash, enabled: true });
    await verifyInstalled();
    const useProfile = async (profile: typeof author) => {
      await host.shell("PUT", "/contexts/active", profile);
      context.workspace = profile.workspace;
      const storage = await host.appKv();
      kv.get.mockImplementation((name, workspace) => storage.get(name, workspace));
      kv.compareExchange.mockImplementation((name, before, after, workspace) => {
        if (after !== undefined) key = name;
        return storage.compareExchange(name, before, after, workspace);
      });
      const me = await host.appRequest<{ user: { id: string } }>("GET", `/portal/${profile.account}/me`);
      await view.show(profile.account, org, me.user.id);
    };
    request.mockReset().mockImplementation(async (account, method, path, body) => {
      if (![author.account, teammate.account].includes(account)) throw new Error("Unexpected test account");
      if (method !== "GET") {
        expect(account).toBe(author.account);
        expect(method).toBe("PUT");
        expect(path.startsWith(endpoint)).toBe(true);
        expect(++writes).toBe(1);
        receiptPath = path;
        const receipt = await host.appRequest(method, `/portal/${account}${path}`, body);
        expect(receipt).toMatchObject({ state: "admitted", poolId: pool });
        throw new PortalError("network_error", "Fixture lost the committed response");
      }
      return host.appRequest(method, `/portal/${account}${path}`, body);
    });
    const button = (label: string) => [...view.root.querySelectorAll("button")].find((b) => b.textContent === label);
    const click = async (label: string) => {
      await vi.waitFor(() => expect(button(label)?.disabled, label).toBe(false), { timeout: 5_000 });
      await act(async () => { button(label)?.click(); });
    };
    await useProfile(author);
    await vi.waitFor(() => expect(view.root.querySelector("textarea")).not.toBeNull());
    const field = view.root.querySelector("textarea");
    if (!field) throw new Error("Missing installed Portal numeric form");
    await act(async () => { field.value = "7,19"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Submit job");
    await vi.waitFor(() => expect(view.root.textContent).toContain("No admission confirmation came back"));
    const evidence = await (await host.appKv()).get<Record<string, unknown>>(key, author.workspace);
    expect(evidence).toMatchObject({ v: 2, id: receiptPath.split("/").at(-1), fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(Object.keys(evidence ?? {}).sort()).toEqual(["fingerprint", "id", "v"]);
    const pid = host.pid;
    await act(async () => { render(null, view.root); });
    host = await fixture.restart();
    expect(host.pid).not.toBe(pid);
    await verifyInstalled();
    await useProfile(teammate);
    await vi.waitFor(() => expect(button("Submit job")?.disabled).toBe(false), { timeout: 5_000 });
    expect(button("Check saved submission")).toBeUndefined();
    await useProfile(author);
    expect(await (await host.appKv()).get(key, author.workspace)).toEqual(evidence);
    await click("Check saved submission");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Portal admitted this job"), { timeout: 5_000 });
    await vi.waitFor(async () => expect(await (await host.appKv()).get(key, author.workspace)).toBeUndefined());
    expect(request.mock.calls.filter(([, method]) => method !== "GET")).toHaveLength(1);
    expect(request.mock.calls.filter(([, method, path]) => method === "GET" && path === receiptPath)).toHaveLength(2);
  } finally {
    view.close();
    kv.get.mockImplementation(originalGet);
    kv.compareExchange.mockImplementation(originalCas);
    context.workspace = priorWorkspace;
    await fixture.close();
  }
}, 30_000);

it("closes the exact aged submission only after confirmation and recovers a lost close reply", async () => {
  saved.clear();
  const view = computeView();
  const base = process.env.MINI_P119_CLOSE_LOOPBACK;
  const real = base ? new URL(base) : null;
  const token = process.env.MINI_P119_CLOSE_ACTOR ?? "";
  if (real && (real.protocol !== "http:" || real.hostname !== "127.0.0.1" || !real.port || real.pathname !== "/portal/v1" || !token)) {
    throw new Error("Expected a disposable Portal");
  }
  const org = process.env.MINI_P119_CLOSE_TEAM ?? "same-org", pool = process.env.MINI_P119_CLOSE_POOL ?? "pool-fixture";
  const list = `/orgs/${org}/compute/pools`, jobs = `/orgs/${org}/compute/jobs`;
  const marker = { v: 1 as const, id: `${Date.now() - 11 * 60_000}-${"b".repeat(32)}` };
  const path = `${list}/${pool}/submissions/${marker.id}`, close = `${path}/close`;
  const store = computeSubmissionStore("alpha", "alpha", org, pool, context.workspace);
  await store.exchange(undefined, marker);
  const header = { receiptVersion: 1, poolId: pool, submissionId: marker.id };
  const closed = { ...header, state: "closed_without_admission", closedAt: Date.now() };
  let sent = false, mismatch = false;
  request.mockReset().mockImplementation(async (account, method, route, body) => {
    expect(account).toBe("alpha");
    if (!(method === "GET" && [list, jobs, path].includes(route) || method === "POST" && route === close)) {
      throw new Error("Unexpected fixture request");
    }
    const value = real ? await new Promise<unknown>((ok, fail) => {
      const req = http(new URL(real.href + route), {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (part) => { text += part; });
        res.on("end", () => {
          try {
            const data = JSON.parse(text);
            if (res.statusCode !== 200) { fail(data.error ?? new Error("Fixture refused the request")); return; }
            ok(data);
          } catch (e) { fail(e); }
        });
      });
      req.on("error", fail);
      req.setTimeout(5_000, () => req.destroy(new Error("Fixture request timed out")));
      req.end(body === undefined ? undefined : JSON.stringify(body));
    }) : route === list ? fixturePools("Fixture pool") : route === jobs ? { jobs: [] }
      : route === close || sent ? closed : { ...header, state: "unconfirmed", canClose: true };
    if (method === "POST") {
      expect(value).toMatchObject({ state: "closed_without_admission" });
      sent = true;
      throw new PortalError("network_error", "The committed closure reply was lost");
    }
    return route === path && sent && mismatch ? { ...closed, submissionId: "not-the-original" } : value;
  });
  const button = (label: string) => [...view.root.querySelectorAll("button")].find((b) => b.textContent === label);
  const click = async (label: string) => {
    await vi.waitFor(() => expect(button(label)?.disabled, label).toBe(false));
    await act(async () => { button(label)?.click(); });
  };
  const confirmation = delayed<boolean>();
  confirm.mockReset().mockReturnValueOnce(confirmation.promise);
  try {
    await view.show("alpha", org);
    await click("Check saved submission");
    await click("Review closing submission");
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: "Close submission" }));
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    await act(async () => { confirmation.resolve(true); });
    await vi.waitFor(() => expect(view.root.textContent).toContain("Check the saved submission"));
    expect(saved.size).toBe(1);
    mismatch = true;
    await click("Check saved submission");
    await vi.waitFor(() => expect(view.root.textContent).toContain("could not verify this exact submission"));
    expect(saved.size).toBe(1);
    mismatch = false;
    await click("Check saved submission");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Closed without queuing a job"));
    await vi.waitFor(() => expect(saved.size).toBe(0));
    expect(request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([["alpha", "POST", close, {}]]);
  } finally { view.close(); saved.clear(); }
});

it("shows bounded wait observations and tolerates an older Portal", () => {
  for (const [waitDetail, label] of [
    ["team_limit", "slot in your team’s share"],
    ["no_eligible_runner", "no ready runner"],
    ["no_recent_runner", "runner to check in"],
    ["runner_cleanup", "finish cleanup"],
    ["runners_in_use", "runner to become available"],
    ["awaiting_claim", "pick up"],
  ]) {
    expect(jobStateLine(normJob({state:"queued",waitDetail,ahead:1}))).toContain(label);
  }
  expect(jobStateLine(normJob({state:"queued",waitDetail:"not_a_wire_code",ahead:1}))).toContain("1 of your team's jobs ahead");
  expect(jobStateLine(normJob({state:"leased",waitDetail:"runner_cleanup"}))).toBe("Running");
});

it.skipIf(!process.env.MINI_P152_WAITS)("shows live wait reasons for two teams without exposing the other job", async () => {
  const f = JSON.parse(process.env.MINI_P152_WAITS ?? "{}") as Record<"base"|"a"|"b"|"orgA"|"orgB"|"jobA"|"jobB",string>;
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1") throw new Error("Use a disposable loopback Portal.");
  const view = computeView();
  context.workspace = "fixture-host";
  saved.clear(); request.mockReset();
  request.mockImplementation(async (account, method, path) => {
    if (method !== "GET") throw new Error("Reading a wait explanation cannot write.");
    const response = await fetch(new URL(`${base.pathname}${path}`, base), { method, redirect:"error",
      headers:{ Authorization:`Bearer ${account === "account-a" ? f.a : f.b}` } });
    if (!response.ok) throw new Error("The local compute fixture was unavailable.");
    return response.json();
  });
  try {
    await view.show("account-a", f.orgA);
    await vi.waitFor(() => expect(view.root.textContent).toContain("Waiting for a slot in your team’s share"));
    expect(view.root.textContent).not.toContain("Waiting for a compatible runner to become available");
    await view.show("account-b", f.orgB);
    await vi.waitFor(() => expect(view.root.textContent).toContain("Waiting for a compatible runner to become available"));
    expect(view.root.textContent).not.toContain("Waiting for a slot in your team’s share");
    const raw = await request("account-b","GET",`/orgs/${f.orgB}/compute/jobs`,undefined);
    expect(raw.jobs.map((j: { id: string }) => j.id)).toEqual([f.jobB]);
    expect(JSON.stringify(raw)).not.toContain(f.jobA);
    expect(request.mock.calls.every(([,method]) => method === "GET")).toBe(true);
  } finally { view.close(); }
});

it("qualifies the last confirmed compute status after a failed live check, and refreshes on return", async () => {
  const view = computeView();
  let phase: "queued" | "offline" | "running" = "queued";
  let reads = 0;
  request.mockReset().mockImplementation(async (account, method, path) => {
    expect(account).toBe("alpha");
    expect(method).toBe("GET");
    if (path === poolsPath) return fixturePools("Fixture pool");
    if (path !== jobsPath) throw new Error("Unexpected fixture path.");
    reads++;
    if (phase === "offline") throw new PortalError("network_error", "Fixture lost the Portal connection.");
    return { jobs:[{ id:"working", poolId:"pool-fixture", kind:"data.summarize",
      state:phase === "running" ? "leased" : "queued", waitDetail:"runner_cleanup" }] };
  });
  try {
    await view.show("alpha");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Waiting for compatible runners to finish cleanup"));
    phase = "offline";
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", {detail:{account:"alpha",orgId:"same-org"}})); });
    await vi.waitFor(() => expect(reads).toBe(2));
    await vi.waitFor(() => expect(view.root.textContent).toContain("Could not refresh job status. Showing the last confirmed results."));
    expect(view.root.textContent).toContain("Last confirmed: Waiting for compatible runners to finish cleanup");
    expect([...view.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Cancel")?.disabled).toBe(true);

    phase = "running";
    await act(async () => {
      for (const fn of activation) fn(false);
      for (const fn of activation) fn(true);
      window.dispatchEvent(new Event("focus"));
    });
    await vi.waitFor(() => expect(reads).toBe(3));
    await vi.waitFor(() => expect(view.root.textContent).toContain("Running"));
    expect(view.root.textContent).not.toContain("Waiting for compatible runners to finish cleanup");
    expect(view.root.textContent).not.toContain("last confirmed");
    expect(request.mock.calls.every(([,method]) => method === "GET")).toBe(true);
  } finally { view.close(); }
});

it("follows a job that waits or runs until it is done, and then stops asking", async () => {
  const view = computeView();
  let state = "queued", reads = 0;
  request.mockReset().mockImplementation(async (_account, _method, path) => {
    if (path === poolsPath) return fixturePools("Fixture pool");
    reads++;
    return { jobs: [{ id: "working", poolId: "pool-fixture", kind: "data.summarize", state, ...(state === "done" ? { result: { value: 6 } } : {}) }] };
  });
  try {
    await view.show("alpha");
    expect(intervals.size).toBe(1);
    state = "done";
    await act(async () => { for (const fn of intervals) fn(); });
    await vi.waitFor(() => expect(view.root.textContent).toContain("jobs running"));
    await vi.waitFor(() => expect(view.root.textContent).toContain("Done"));
    expect([reads, intervals.size]).toEqual([2, 0]);
  } finally { view.close(); }
});

it("does not report an empty compute queue until Portal verifies it", async () => {
  const view = computeView();
  let available = false;
  request.mockReset().mockImplementation(async (account, method, path) => {
    expect(account).toBe("alpha");
    expect(method).toBe("GET");
    if (path === poolsPath) return fixturePools("Fixture pool");
    if (path !== jobsPath) throw new Error("Unexpected fixture path.");
    if (!available) throw new PortalError("network_error", "Fixture could not read jobs.");
    return {jobs:[]};
  });
  try {
    await view.show("alpha");
    await vi.waitFor(() => expect(view.root.textContent).toContain("Could not check job status."));
    expect(view.root.textContent).not.toContain("No jobs from your team yet.");
    available = true;
    const refresh = [...view.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Refresh job status");
    expect(refresh?.disabled).toBe(false);
    await act(async () => refresh?.click());
    await vi.waitFor(() => expect(view.root.textContent).toContain("No jobs from your team yet."));
    expect(view.root.textContent).not.toContain("Could not check job status.");
    expect(request.mock.calls.filter(([, , path]) => path === poolsPath)).toHaveLength(1);
  } finally { view.close(); }
});

it.skipIf(!process.env.MINI_P156_RUNNER)("labels a stale queue reason until a real Portal confirms the runner transition", async () => {
  const f = JSON.parse(process.env.MINI_P156_RUNNER ?? "{}") as Record<
    "base" | "a" | "b" | "orgA" | "orgB" | "leasedA" | "waitingA" | "waitingB" | "runner" | "lease", string> & {result:unknown};
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || base.pathname !== "/portal/v1")
    throw new Error("Use a disposable local Portal.");
  const http = async (token: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(new URL(`${base.pathname}${path}`,base), {
      method, redirect:"error", headers:{Authorization:`Bearer ${token}`,"content-type":"application/json"},
      body:body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Disposable test request failed: ${response.status}`);
    return response.json();
  };
  const view = computeView();
  const aJobs = `/orgs/${f.orgA}/compute/jobs`, bJobs = `/orgs/${f.orgB}/compute/jobs`;
  const bPools = `/orgs/${f.orgB}/compute/pools`;
  let lostJobsReply = false, swallowed = 0;
  request.mockReset().mockImplementation(async (account, method, path) => {
    expect(method).toBe("GET");
    const ownOrg = account === "account-a" ? f.orgA : f.orgB;
    expect(path.startsWith(`/orgs/${ownOrg}/`)).toBe(true);
    const reply = await http(account === "account-a" ? f.a : f.b,method,path);
    if (path === bJobs) {
      expect(reply.jobs.map((j:{id:string}) => j.id)).toEqual([f.waitingB]);
      expect(JSON.stringify(reply)).not.toContain(f.leasedA);
      expect(JSON.stringify(reply)).not.toContain(f.waitingA);
      if (lostJobsReply) { swallowed++; throw new PortalError("network_error","Fixture withheld a successful jobs read."); }
    }
    return reply;
  });
  const waitText = (text: string) => vi.waitFor(() => expect(view.root.textContent).toContain(text));
  const button = (text: string) => [...view.root.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
  const show = async () => {
    await act(async () => {
      activation.forEach(fn => fn(false)); activation.forEach(fn => fn(true));
      window.dispatchEvent(new Event("focus"));
    });
  };
  const reads = (path: string) => request.mock.calls.filter(([, , p]) => p === path).length;
  try {
    await view.show("account-a",f.orgA);
    await waitText("Waiting for a slot in your team’s share");
    expect(reads(aJobs)).toBe(1);
    await view.show("account-b",f.orgB);
    const busyReason = "Waiting for a compatible runner to become available";
    const cleanupReason = "Waiting for compatible runners to finish cleanup";
    await waitText(busyReason);
    expect(view.root.textContent).not.toContain("Waiting for a slot in your team’s share");
    await http(f.runner,"POST",`/compute/runner/jobs/${f.leasedA}/finish`,{leaseToken:f.lease,result:f.result});

    lostJobsReply = true;
    const poolReads = reads(bPools);
    await act(async () => {
      window.dispatchEvent(new CustomEvent("mini:portal.invalidate",{detail:{account:"account-b",orgId:f.orgB}}));
    });
    await waitText("Could not refresh job status. Showing the last confirmed results.");
    expect(reads(bPools)).toBe(poolReads + 1);
    expect(swallowed).toBe(1);
    expect(view.root.textContent).toContain(`Last confirmed: ${busyReason}`);
    expect(view.root.textContent).not.toContain(cleanupReason);
    expect(button("Cancel")?.disabled).toBe(true);

    lostJobsReply = false;
    await act(async () => { button("Refresh job status")?.click(); });
    await waitText(cleanupReason);
    expect(view.root.textContent).not.toContain(busyReason);
    expect(view.root.textContent).not.toContain("Last confirmed:");
    await http(f.runner,"POST",`/compute/runner/jobs/${f.leasedA}/clean`,{});
    const claimed = await http(f.runner,"POST","/compute/runner/claim",{});
    expect(claimed.job.id).toBe(f.waitingB);
    const beforeReturn = reads(bJobs);
    await show();
    await vi.waitFor(() => expect([...view.root.querySelectorAll("td")].some(td => td.textContent === "Running")).toBe(true));
    expect(reads(bJobs)).toBe(beforeReturn + 1);
    expect(view.root.textContent).not.toContain(cleanupReason);
    expect(view.root.textContent).not.toContain("Last confirmed:");
    expect(request.mock.calls.every(([,method]) => method === "GET")).toBe(true);
    expect(Object.keys(await http(f.b,"GET",bJobs))).toContain("jobs");
  } finally { view.close(); }
}, 15000);

it("creates a single pool with the latest reviewed name before repaint", async () => {
  const view = computeView();
  request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { pool: { id: "fixture" } };
    return path === poolsPath ? { owned: [], granted: [] } : { jobs: [] };
  });
  try {
    await view.show("alpha", "same-org", "alpha", "admin");
    const name = need(view.root.querySelector("input"), "pool name");
    const create = need([...view.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Create pool"), "Create pool button");
    const type = (value: string) => {
      name.value = value; name.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => type("Old name"));
    await act(() => { type("Current team pool"); create.click(); create.click(); });
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["alpha", "POST", poolsPath, { name: "Current team pool" }],
    ]);
  } finally { view.close(); }
});
