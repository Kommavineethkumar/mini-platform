// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { request as http } from "node:http";
import { act } from "preact/test-utils";
import { Releases } from "./sections/Releases";
import { SessionProvider, type Session } from "./session";
import { setAccount, type ReleaseRecordView } from "./portal";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./host", async (original) => ({
  ...await original<typeof import("./host")>(),
  mini: { portal: { request } },
}));
import { ORG_ROLES, RELEASE_READINESS_ENABLED, canOpenSection, isSectionId, sectionsFor } from "./perms";

// Release readiness (P60, docs/release/EVIDENCE.md AH-54) remains hidden for the beta.
// Nothing a user can reach may lead to it: not the nav for any role, not a deep link (`openView` params),
// not the `portal.open.v1` intent. All three resolve a section through `isSectionId` and `canOpenSection`;
// an unknown section is refused (`portal.open.v1` replies `{ ok: false }`) and the shell falls back to Home.

const ROLES = [...ORG_ROLES, undefined, ""] as const;
const OPERATOR = [false, true] as const;

describe("Release readiness is hidden", () => {
  it("is switched off by one named constant", () => {
    expect(RELEASE_READINESS_ENABLED).toBe(false);
  });

  it("is not in the nav for any role, operator or not", () => {
    for (const role of ROLES) for (const op of OPERATOR) {
      const nav = sectionsFor(role, op);
      expect(nav.map((s) => s.id), `role ${String(role)} operator ${op}`).not.toContain("releases");
      expect(nav.filter((s) => /release readiness/i.test(s.label)), `role ${String(role)} operator ${op}`).toEqual([]);
    }
  });

  it("cannot be opened by its route: the id is not a known section, so a deep link or portal.open.v1 is refused", () => {
    expect(isSectionId("releases")).toBe(false);
    for (const role of ROLES) for (const op of OPERATOR) expect(canOpenSection("releases", role, op), `role ${String(role)} operator ${op}`).toBe(false);
  });
});

const item = (title: string, version = 2): ReleaseRecordView => ({
  readOnly: true,
  record: { id: "fixture-record", title, teams: [], state: "open", frozenVersion: null, outcome: null, latestVersion: 2, createdBy: null, createdAt: 1 },
  selected: {
    version, contentHash: `fixture-v${version}-hash`, reason: "Evidence set", isLatest: version === 2, items: [],
    unresolved: {}, changedSinceVersion: [], agreement: `${title} evidence`,
  },
  needsSync: false,
  versions: [1, 2].map((v) => ({ version: v, contentHash: `fixture-v${v}-hash`, reason: "Evidence set", createdAt: 1, signoffs: 0, decisions: 0 })),
  actions: [], viewer: { workspaceId: "team", isLead: true, canAct: true },
});

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
function pending() {
  let finish!: (v: ReleaseRecordView) => void;
  const promise = new Promise<ReleaseRecordView>((resolve) => { finish = resolve; });
  return { promise, finish };
}
function canvas() {
  const root = document.createElement("div");
  document.body.append(root);
  return {
    root,
    async mount(account: string, record = "fixture-record", orgId = "org-one") {
      setAccount("ambient-fixture");
      const org = { id: orgId, name: "Fixture org", role: "member", workspaces: [] };
      const noop = async () => {};
      const session: Session = {
        account, org, me: { user: { id: account, email: "fixture@example.test", name: "Fixture" }, orgs: [org] },
        role: "member", isAdmin: false, seesAdmin: false, isOperator: false, people: [], portalHost: "fixture.invalid",
        nameOf: () => "Fixture", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
        nav: { section: "releases", params: { record } }, go: () => {}, switchOrg: () => {},
        reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0,
      };
      await act(async () => { render(h(SessionProvider, { session, children: h(Releases, {}) }), root); });
      await flush();
    },
    close() { render(null, root); root.remove(); },
  };
}

it("clears earlier account evidence and ignores its late history response", async () => {
  const screen = canvas();
  const oldHistory = pending(), newAccount = pending();
  const list = "/orgs/org-one/release-records";
  request.mockReset().mockImplementation((account, _method, path) => {
    if (path === list) return { records: [] };
    if (path.endsWith("?version=1")) return oldHistory.promise;
    return account === "bravo" ? newAccount.promise : item("Alpha signed material");
  });
  try {
    await screen.mount("alpha");
    expect(screen.root.textContent).toContain("Alpha signed material evidence");
    const old = [...screen.root.querySelectorAll("button")].find((button) => button.textContent?.startsWith("v1 ·"));
    if (!old) throw new Error("Missing v1 button");
    await act(async () => { old.click(); });
    await screen.mount("bravo");
    expect(screen.root.textContent).not.toContain("Alpha signed material");
    expect(screen.root.querySelector('[aria-label="Loading"]')).not.toBeNull();
    await act(async () => {
      newAccount.finish(item("Bravo exact material"));
      oldHistory.finish(item("Late alpha history", 1));
    });
    await flush();
    expect(screen.root.textContent).toContain("Bravo exact material evidence");
    expect(screen.root.textContent).not.toContain("Late alpha history");
    expect(request.mock.calls.filter(([, , path]) => path.startsWith(`${list}/`))).toEqual([
      ["alpha", "GET", `${list}/fixture-record`, undefined],
      ["alpha", "GET", `${list}/fixture-record?version=1`, undefined],
      ["bravo", "GET", `${list}/fixture-record`, undefined],
    ]);
  } finally { screen.close(); }
});

it("removes earlier evidence and sign-off while the selected historical version loads", async () => {
  const screen = canvas();
  const history = pending();
  request.mockReset().mockImplementation((_account, _method, path) => {
    if (path.endsWith("/release-records")) return { records: [] };
    if (path.endsWith("?version=1")) return history.promise;
    return item("Latest fixture");
  });
  try {
    await screen.mount("alpha");
    expect(screen.root.textContent).toContain("Sign off what I see (v2)");
    const old = [...screen.root.querySelectorAll("button")].find((button) => button.textContent?.startsWith("v1 ·"));
    if (!old) throw new Error("Missing v1 button");
    await act(async () => { old.click(); });
    expect(screen.root.textContent).not.toContain("Latest fixture evidence");
    expect(screen.root.textContent).not.toContain("Sign off what I see");
    expect(screen.root.querySelector('[aria-label="Loading"]')).not.toBeNull();
    await act(async () => { history.finish(item("Historical fixture", 1)); });
    await flush();
    expect(screen.root.textContent).toContain("Historical fixture evidence");
    expect(screen.root.textContent).toContain("Version 1 (earlier)");
    expect(screen.root.textContent).not.toContain("Sign off what I see");
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally { screen.close(); }
});

it("records one release decision with the current reason and ignores stale decisions when browsing history", async () => {
  const screen = canvas();
  const detail = "/orgs/org-one/release-records/fixture-record";
  const latest = item("Latest fixture");
  latest.actions = [{ id: "signed", kind: "signoff", version: 2, workspaceId: "team", choice: null,
    by: { id: "lead", name: "Fixture" }, note: null, contentHash: latest.selected.contentHash, createdAt: 1, onSelectedVersion: true }];
  request.mockReset().mockImplementation((_account, method, path) => {
    if (method === "POST") return {};
    if (path.endsWith("/release-records")) return { records: [] };
    return path.endsWith("?version=1") ? item("Earlier fixture", 1) : latest;
  });
  const button = (label: string) => {
    const value = [...screen.root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    if (!value) throw new Error(`Missing ${label}`);
    return value;
  };
  const reason = (value: string) => {
    const input = screen.root.querySelector("textarea");
    if (!input) throw new Error("Decision reason missing");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const writes = () => request.mock.calls.filter(([, method]) => method === "POST");
  try {
    await screen.mount("alpha");
    await act(() => reason("Earlier draft"));
    await act(() => { reason(" "); button("Hold").click(); });
    expect(writes()).toHaveLength(0);
    await act(() => reason("Another draft"));
    const hold = button("Hold"), proceed = button("Proceed");
    await act(() => { reason("Latest fixture evidence changed"); hold.click(); proceed.click(); });
    expect(writes()).toEqual([["alpha", "POST", `${detail}/decision`, {
      version: 2, contentHash: latest.selected.contentHash, choice: "hold", reason: "Latest fixture evidence changed",
    }]]);
    await flush();
    const history = [...screen.root.querySelectorAll("button")].find(el => el.textContent?.startsWith("v1 ·"));
    if (!history) throw new Error("v1 history control missing");
    await act(() => { history.click(); button("Hold").click(); });
    expect(writes()).toHaveLength(1);
  } finally { screen.close(); }
});

it("does not display evidence when an exact history request returns a different version", async () => {
  const screen = canvas();
  request.mockReset().mockImplementation((_account, _method, path) => {
    if (path.endsWith("/release-records")) return { records: [] };
    if (path.endsWith("?version=1")) return item("Unexpected fixture version");
    return item("Latest fixture");
  });
  try {
    await screen.mount("alpha");
    const old = [...screen.root.querySelectorAll("button")].find((button) => button.textContent?.startsWith("v1 ·"));
    if (!old) throw new Error("Missing v1 button");
    await act(async () => { old.click(); });
    await flush();
    expect(screen.root.textContent).toContain("different release record or version");
    expect(screen.root.textContent).not.toContain("Unexpected fixture version");
    expect(screen.root.textContent).not.toContain("Sign off what I see");
  } finally { screen.close(); }
});

it.skipIf(!process.env.MINI_P60_LOOPBACK)("drives a real Portal two-team sign-off and freezes only the reviewed version", async () => {
  const env = process.env;
  const base = new URL(env.MINI_P60_LOOPBACK ?? "");
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || base.pathname !== "/portal/v1" || base.username || base.password) {
    throw new Error("Not a local Portal fixture");
  }
  const org = env.MINI_P60_ORG ?? "", record = env.MINI_P60_RECORD ?? "";
  const version = Number(env.MINI_P60_VERSION), hash = env.MINI_P60_HASH ?? "";
  const tokens = new Map([["engineering", env.MINI_P60_ENGINEERING], ["support", env.MINI_P60_SUPPORT], ["reader", env.MINI_P60_READER]]);
  const list = `/orgs/${encodeURIComponent(org)}/release-records`;
  const detail = `${list}/${encodeURIComponent(record)}`;
  const transfer = (token: string, method: string, path: string, body?: unknown): Promise<ReleaseRecordView> => {
    return new Promise((ok, fail) => {
      const req = http(new URL(base.href + path), {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (part) => { text += part; });
        res.on("end", () => {
          try {
            const value = JSON.parse(text);
            if (res.statusCode !== 200) { fail(value.error ?? new Error(`Fixture release request returned ${res.statusCode}`)); return; }
            ok(value);
          } catch (err) { fail(err); }
        });
      });
      req.on("error", fail);
      req.setTimeout(5_000, () => req.destroy(new Error("Fixture release request timed out")));
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  };
  request.mockReset().mockImplementation((account: string, method: string, path: string, body?: unknown) => {
    const token = tokens.get(account);
    if (!token || !([list, detail].includes(path) && method === "GET" ||
      [`${detail}/signoff`, `${detail}/decision`].includes(path) && method === "POST" && account !== "reader")) {
      throw new Error("Unexpected release rehearsal request");
    }
    return transfer(token, method, path, body);
  });
  const screen = canvas();
  const button = (label: string) => [...screen.root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  const click = async (label: string) => {
    await vi.waitFor(() => expect(button(label)?.disabled, label).toBe(false));
    await act(async () => { button(label)?.click(); });
  };
  const shown = (value: string) => vi.waitFor(() => expect(screen.root.textContent).toContain(value));
  const reason = async (value: string, action: string) => {
    await vi.waitFor(() => expect(button(action)?.disabled).toBe(true));
    const input = screen.root.querySelector("textarea");
    if (!input) throw new Error("Missing decision reason");
    await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const proceed = "Runtime checks and deliverable verified";
  const hold = "Smoke fails and rollback remains untested";
  const sign = `Sign off what I see (v${version})`;
  try {
    await screen.mount("engineering", record, org);
    await shown(hash.slice(0, 12));
    await shown("Check smoke");
    await shown("Risk rollback");
    await click(sign);
    await reason("Old reason must not carry forward", "Proceed");
    const supportToken = tokens.get("support");
    if (!supportToken) throw new Error("No second lead fixture");
    const changed = await transfer(supportToken, "POST", `${detail}/items`, {
      baseVersion: version, items: [{ id: "new-smoke", kind: "check", title: "Second smoke test", status: "fail" }],
    });
    const fresh = { version: changed.selected.version, contentHash: changed.selected.contentHash };
    expect(fresh.version).toBe(version + 1);
    await click("Proceed");
    await shown("Review updated evidence");
    expect(button("Proceed")).toBeUndefined();
    expect(screen.root.textContent).not.toContain("Second smoke test");
    await click("Review updated evidence");
    await shown("Second smoke test");
    await shown(`Signed off v${version} by elena`);
    expect(button("Proceed")).toBeUndefined();
    const signFresh = `Sign off what I see (v${fresh.version})`;
    await click(signFresh);
    await vi.waitFor(() => expect(screen.root.querySelector("textarea")?.value).toBe(""));
    await reason(proceed, "Proceed");
    await click("Proceed");
    await shown(proceed);
    expect(screen.root.textContent).not.toContain("Frozen at version");
    await screen.mount("support", record, org);
    await shown(proceed);
    await click(signFresh);
    await reason(hold, "Hold");
    await click("Hold");
    await shown(`Frozen at version ${fresh.version}: hold`);
    await screen.mount("reader", record, org);
    await shown(hold);
    await shown(proceed);
    await shown(`Decided proceed v${fresh.version} by elena`);
    await shown(`Decided hold v${fresh.version} by sam`);
    expect(button(signFresh)).toBeUndefined();
    expect(button("Hold")).toBeUndefined();
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["engineering", "POST", `${detail}/signoff`, { version, contentHash: hash }],
      ["engineering", "POST", `${detail}/decision`, { version, contentHash: hash, choice: "proceed", reason: "Old reason must not carry forward" }],
      ["engineering", "POST", `${detail}/signoff`, fresh],
      ["engineering", "POST", `${detail}/decision`, { ...fresh, choice: "proceed", reason: proceed }],
      ["support", "POST", `${detail}/signoff`, fresh],
      ["support", "POST", `${detail}/decision`, { ...fresh, choice: "hold", reason: hold }],
    ]);
  } finally { screen.close(); }
});
