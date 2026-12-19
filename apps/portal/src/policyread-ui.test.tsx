// @vitest-environment happy-dom
// Policy you can read (Labs): members read the published policy as sentences on Home; an admin editing a policy sees the
// same sentences rewrite themselves live, and editing changes only the form on screen (no request is sent until the
// editor's own Save draft or Publish, which this feature does not touch).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Policies } from "./sections/Policies";
import { Home } from "./sections/Home";
import { PolicyReadsAs, PolicyYouCanRead, usePolicyReadSwitch } from "./sections/PolicyRead";
import { ConfirmHost, ToastHost } from "./kitx";
import { SessionProvider, useBoot } from "./session";
import { defaultValues, jsonToForm } from "./policy";
import { clearPortalGetCache } from "./portal";

const state = vi.hoisted(() => ({
  settings: { labsPolicyRead: true } as Record<string, unknown>,
  listeners: [] as ((s: Record<string, unknown>) => void)[],
  portalInvalidations: new Set<(detail: Record<string, unknown>) => void>(),
  user: { id: "me", name: "Me" },
  effectiveReads: 0,
  writes: [] as { method: string; path: string; body?: unknown }[],
  agentPublished: { allowFull: false } as Record<string, unknown>,
  effective: { dashboard: { version: 3, json: { startPage: "dashboard" } } } as Record<string, unknown>,
  effectiveFails: false,
  skillsFail: false,
  workspaces: [] as { id: string; name: string; role: string; projects: never[] }[],
  workspaceApps: undefined as ((path: string, workspace: string) => Promise<unknown>) | undefined,
  skillReads: 0,
  heldEffective: undefined as Promise<unknown> | undefined,
}));

vi.mock("./sections/CollaborationInbox", () => ({
  CollaborationInbox: ({ layout }: { layout: (props: import("./sections/CollaborationInbox").InboxLayoutProps) => ReturnType<typeof h> }) =>
    h(layout, { needs: () => null, inbox: { data: [], error: null, loading: false, reload: async () => {}, set: () => {} } }),
}));
vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: {
      get settings() { return state.settings; },
      on: (ev: string, fn: (s: Record<string, unknown>) => void) => {
        if (ev === "settings") state.listeners.push(fn);
        if (ev !== "portal.invalidate") return () => {};
        state.portalInvalidations.add(fn);
        return () => { state.portalInvalidations.delete(fn); };
      },
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: () => {} },
      portal: {
        async request(_: string, method: string, path: string, body?: unknown) {
          if (method !== "GET") { state.writes.push({ method, path, body }); return {}; }
          if (path === "/me") return { user: state.user, orgs: [{ id: "acme", name: "Acme", role: "admin", workspaces: state.workspaces }] };
          const url = new URL(path, "https://fixture.invalid");
          if (state.workspaceApps && (url.pathname === "/orgs/acme/templates/effective" || url.pathname === "/catalog")) {
            return state.workspaceApps(url.pathname, url.searchParams.get("workspace") ?? "");
          }
          if (url.pathname === "/orgs/acme/templates/effective") return { apps: [] };
          if (path === "/orgs/acme/policy") state.effectiveReads++;
          if (path === "/orgs/acme/policy" && state.heldEffective) {
            const prior = state.heldEffective;
            state.heldEffective = undefined;
            return prior;
          }
          if (path === "/orgs/acme/skills") {
            state.skillReads++;
            if (state.skillsFail) throw { status: 503, message: "Fixture skills unavailable" };
            return { skills: [{ id: "summary", name: "Team summary", createdAt: 1 }] };
          }
          if (path === "/orgs/acme/policy" && state.effectiveFails) throw new Error("offline");
          if (path === "/orgs/acme/policy") return { orgId: "acme", policies: state.effective };
          if (path === "/orgs/acme/policies") return { policies: [{ area: "agent", published: { area: "agent", version: 2, isDraft: false, json: state.agentPublished, publishedAt: 1 }, draft: null }] };
          return {};
        },
      },
    },
  };
});

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const panel = () => root.querySelector<HTMLElement>('section[aria-label="What members will read"]');
const line = (id: string) => root.querySelector<HTMLElement>(`[data-sentence="${id}"]`);
function Harness() {
  const { boot } = useBoot("acct", "acme", { section: "policies", params: {} }, () => {});
  if (boot.state !== "ready") return null;
  return h(SessionProvider, { session: boot.session }, h(Policies, {}), h(ConfirmHost, {}), h(ToastHost, {}));
}

beforeEach(() => { clearPortalGetCache("acct"); state.effectiveFails = false; state.skillsFail = false; state.skillReads = 0; state.heldEffective = undefined; state.portalInvalidations.clear(); state.user = { id: "me", name: "Me" }; state.effectiveReads = 0; state.settings = { labsPolicyRead: true }; state.listeners = []; state.writes = []; document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("Policies editor with the lab on", () => {
  it("reads the policy in force as sentences, then rewrites them live as the admin edits, sending nothing", async () => {
    render(h(Harness, {}), root);
    await vi.waitFor(() => expect(panel()).toBeTruthy());
    expect(line("agent.allowFull")?.textContent).toContain("You can't use the agent's Full mode.");
    expect(panel()!.textContent).toContain("Reads the same as the version in force.");

    await flush();
    const full = root.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Full mode"]')!;
    expect(full.disabled).toBe(false);
    await act(() => { full.click(); });
    await flush();
    expect(line("agent.allowFull")?.textContent).toContain("You may use the agent's Full mode");
    expect(line("agent.allowFull")?.getAttribute("data-change")).toBe("looser");
    expect(line("agent.allowFull")?.textContent).toContain("Was: You can't use the agent's Full mode.");
    expect(panel()!.textContent).toContain("1 line looser than the version in force.");
    expect(panel()!.textContent).toContain("Looser lines let members, or their agents, do more");

    const read = root.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Read mode"]')!;
    await act(() => { read.click(); });
    expect(line("agent.allowRead")?.getAttribute("data-change")).toBe("tighter");
    expect(panel()!.textContent).toContain("1 line tighter, 1 line looser");

    await flush();
    expect(state.writes).toEqual([]);
  });

  it("saves the latest policy choices once when edits and Save draft precede repaint", async () => {
    render(h(Harness, {}), root);
    const toggle = (label: string) => root.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`);
    await vi.waitFor(() => expect(panel()).toBeTruthy());
    await flush();
    await vi.waitFor(() => expect(toggle("Read mode")?.disabled).toBe(false));
    // One quiet status line instead of three pills: what is in force, then what is pending.
    const status = () => root.querySelector('[role="status"]')?.textContent ?? "";
    expect(status()).toContain("Published v2");
    const bar = root.querySelector('[role="status"]')?.parentElement;
    expect(bar?.querySelectorAll(".pill").length).toBe(0);
    expect([...(bar?.querySelectorAll("button.primary") ?? [])].map((b) => b.textContent?.trim())).toEqual(["Publish…"]);
    await act(() => toggle("Read mode")?.click());
    expect(status()).toContain("Unsaved edits");
    const save =[...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Save draft");
    if (!save || save.disabled) throw new Error("Missing enabled draft save");
    await act(async () => { toggle("Full mode")?.click(); save.click(); save.click(); });
    await flush();
    expect(state.writes).toEqual([expect.objectContaining({
      method: "PUT", path: "/orgs/acme/policies/agent", body: { json: expect.objectContaining({ allowRead: false, allowFull: true }) },
    })]);
  });

  it("does not publish after Cancel and uses one current audit note on a fresh confirmation", async () => {
    render(h(Harness, {}), root);
    await vi.waitFor(() => expect(panel()).toBeTruthy());
    const button = (label: string) => {
      const found = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
      if (!found) throw new Error(`Missing policy action: ${label}`);
      return found;
    };
    // Under a full run's load the editor can still be settling, so click the switch only once it is ready, as the test above does.
    await flush();
    const toggle = await vi.waitFor(() => {
      const found = root.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Read mode"]');
      if (!found || found.disabled) throw new Error("Missing fixture policy switch");
      return found;
    }, { timeout: 3000 });
    await act(() => toggle.click());
    // Publish… stays disabled until the switch counts as a change; under a full run's load that can be a beat late.
    await vi.waitFor(() => expect(button("Publish…").disabled).toBe(false), { timeout: 3000 });
    await act(() => button("Publish…").click());
    // The dialog's version comes after a read; under a full run's load it can be late, so wait for it and keep the button found.
    const stale = await vi.waitFor(() => button("Publish v3"), { timeout: 3000 });
    await act(async () => { button("Cancel").click(); stale.click(); });
    await flush();
    expect(state.writes).toEqual([]);

    await act(() => button("Publish…").click());
    const publish = await vi.waitFor(() => button("Publish v3"), { timeout: 5000 });
    const note = root.querySelector<HTMLTextAreaElement>('textarea[placeholder="Why this changes"]');
    if (!note) throw new Error("Missing audit note");
    await act(async () => {
      note.value = "Current fixture note";
      note.dispatchEvent(new Event("input", { bubbles: true }));
      publish.click();
      publish.click();
    });
    await flush();
    expect(state.writes).toHaveLength(2);
    expect(state.writes.filter(w => w.path.endsWith("/publish"))).toEqual([
      { method: "POST", path: "/orgs/acme/policies/agent/publish", body: { note: "Current fixture note" } },
    ]);
  });

  it("shows text from web pages in its longer form with who approves and the SLA, and saves the plain word for the defaults", async () => {
    const was = state.agentPublished;
    state.agentPublished = { stain: { decision: "admin", routeTo: "admins", slaMinutes: 15 } };
    try {
      render(h(Harness, {}), root);
      await vi.waitFor(() => expect(panel()).toBeTruthy());
      await flush();
      const decision = root.querySelector<HTMLSelectElement>('select[aria-label="Text from web pages"]');
      if (!decision) throw new Error("Missing the Text from web pages select");
      const route = () => root.querySelector<HTMLSelectElement>('select[aria-label="Goes to"]');
      const need = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Missing a control"); return el; };
      const sla = () => root.querySelector<HTMLInputElement>('input[aria-label="SLA in minutes"]');
      expect(decision.value).toBe("admin");
      expect(route()?.value).toBe("admins");
      expect(sla()?.value).toBe("15");
      // Three controls are wider than a narrow pane: the row lets them drop under its text, which keeps room for itself, and
      // the controls wrap among themselves. (Widths are measured in the live script; here, that the row is laid out to wrap.)
      const row = need(decision.closest<HTMLElement>("[data-policy-row]"));
      expect(row.style.flexWrap).toBe("wrap");
      expect(need(row.firstElementChild as HTMLElement).style.flex).toContain("16em");
      expect(need(sla()?.closest<HTMLElement>("span[style*='inline-flex']")).style.flexWrap).toBe("wrap");
      expect(root.textContent).not.toContain("[object Object]");
      expect(line("agent.stain")?.textContent).toContain("an admin must approve it first");
      expect(line("agent.stain")?.textContent).toContain("aim to answer within 15 minutes");

      const type = async (v: string) => { const el = need(sla()); await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
      const save = () => need([...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === "Save draft"));
      await type("0");
      await act(() => { save().click(); });
      await flush();
      expect(root.textContent).toContain("The SLA must be a whole number of minutes, from 10 minutes to 24 hours (1440).");
      expect(state.writes).toEqual([]);
      // An emptied field stays empty (it does not turn into 0) and is still refused.
      await type("");
      expect(sla()?.value).toBe("");
      // ...and the plain words never read the empty field out: they say the wait the host falls back to.
      expect(line("agent.stain")?.textContent).not.toContain("NaN");
      expect(line("agent.stain")?.textContent).toContain("aim to answer within 30 minutes");
      await act(() => { save().click(); });
      await flush();
      // Refused twice running: one note to fix the fields, not a stack of the same one.
      expect(root.textContent?.split("Fix the highlighted fields first.").length).toBe(2);
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("from 10 minutes to 24 hours");
      expect(sla()?.getAttribute("aria-invalid")).toBe("true");
      expect(state.writes).toEqual([]);
      // Member decides and back: the route and the SLA come back as they were left.
      await type("45");
      await act(() => { decision.value = "member"; decision.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(route()).toBeNull();
      await act(() => { decision.value = "admin"; decision.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(route()?.value).toBe("admins");
      expect(sla()?.value).toBe("45");
      expect(line("agent.stain")?.textContent).toContain("aim to answer within 45 minutes");

      await type("30");
      await act(() => { const el = need(route()); el.value = "approvers"; el.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(line("agent.stain")?.getAttribute("data-change")).toBe("changed");
      await act(() => { save().click(); });
      await flush();
      expect(state.writes).toHaveLength(1);
      expect((state.writes[0].body as { json: Record<string, unknown> }).json.stain).toBe("admin");

      await act(() => { decision.value = "member"; decision.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(route()).toBeNull();
      expect(sla()).toBeNull();
    } finally { state.agentPublished = was; }
  });

  it("is absent with the lab off, and appears when the Portal's setting turns on", async () => {
    state.settings = {};
    render(h(Harness, {}), root);
    await vi.waitFor(() => expect(root.querySelector('button[role="switch"][aria-label="Full mode"]')).toBeTruthy());
    await flush();
    expect(panel()).toBeNull();
    state.settings = { labsPolicyRead: true };
    await act(() => { for (const fn of state.listeners) fn(state.settings); });
    await flush();
    expect(panel()).toBeTruthy();
    state.settings = { labsPolicyRead: false };
    await act(() => { for (const fn of state.listeners) fn(state.settings); });
    expect(panel()).toBeNull();
  });
});

describe("PolicyReadsAs", () => {
  it("can narrow to only what changed", async () => {
    const values = { ...jsonToForm("agent", { allowFull: false }).values, allowFull: true };
    render(h(PolicyReadsAs, { area: "agent", publishedJson: { allowFull: false }, published: true, values, orgName: "Acme" }), root);
    const before = root.querySelectorAll("[data-sentence]").length;
    const only = [...root.querySelectorAll("button")].find((b) => b.textContent === "Only what changed")!;
    await act(() => { only.click(); });
    expect(root.querySelectorAll("[data-sentence]").length).toBe(1);
    expect(before).toBeGreaterThan(1);
  });

  it("with nothing published, compares with Mini's defaults", () => {
    render(h(PolicyReadsAs, { area: "dashboard", publishedJson: undefined, published: false, values: { ...defaultValues("dashboard"), startPage: "dashboard" }, orgName: "Acme" }), root);
    expect(root.textContent).toContain("1 line tighter than Mini's defaults.");
    expect(line("dashboard.startPage")?.textContent).toContain("Mini opens on the Dashboard for everyone.");
  });
});

describe("PolicyYouCanRead on Home", () => {
  const policies = {
    dashboard: { version: 3, publishedAt: Date.UTC(2026, 11, 2, 10), publishedBy: { id: "u", name: "Priya Nair" }, json: { startPage: "dashboard" } },
    agent: { version: 1, json: { domains: ["*.acme.com"] } },
  };

  it("shows what the organisation set, with what it changes for you and where it comes from", () => {
    render(h(PolicyYouCanRead, { policies, orgName: "Acme" }), root);
    const start = line("dashboard.startPage")!;
    expect(start.textContent).toContain("Mini opens on the Dashboard for everyone.");
    expect(start.textContent).toContain("For you: Your start page is fixed by your organisation");
    expect(start.textContent).toContain("Acme · Dashboard policy v3, published");
    expect(start.textContent).toContain("by Priya Nair");
    expect(start.textContent).toContain("Enforced by the app on members' devices.");
    expect(line("agent.domains")?.textContent).toContain("The agent may act only on *.acme.com.");
    expect(line("agent.allowAsk")).toBeNull();
    expect(root.textContent).toContain("2 things set");
  });

  it("can show Mini's defaults too, and says so plainly when nothing is set", async () => {
    render(h(PolicyYouCanRead, { policies, orgName: "Acme" }), root);
    const btn = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show Mini's defaults too")!;
    await act(() => { btn.click(); });
    const all = [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Show all"));
    await act(() => { all?.click(); });
    expect(line("agent.allowAsk")?.textContent).toContain("Ask mode");
    expect(line("models.allowedProviders")?.textContent).toContain("Mini's default · nothing published for models");
    render(null, root);
    render(h(PolicyYouCanRead, { policies: {}, orgName: "Acme" }), root);
    expect(root.textContent).toContain("Acme has not set anything away from Mini's defaults.");
  });
});

describe("Home, through the real page", () => {
  function HomeHarness() {
    const { boot } = useBoot("acct", "acme", { section: "home", params: {} }, () => {});
    if (boot.state !== "ready") return null;
    return h(SessionProvider, { session: boot.session }, h(Home, {}), h(ConfirmHost, {}), h(ToastHost, {}));
  }
  const heading = () => [...root.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent === "What your organisation sets");

  it("shows only the selected workspace’s apps while another workspace loads, fails, and retries", async () => {
    state.workspaces = [
      { id: "a", name: "Workspace A", role: "member", projects: [] },
      { id: "b", name: "Workspace B", role: "member", projects: [] },
    ];
    let fail!: () => void;
    const held = new Promise<never>((_resolve, reject) => { fail = () => reject(new Error("Workspace B apps unavailable")); });
    const routes: string[] = [];
    let canReadB = false;
    state.workspaceApps = async (path, workspace) => {
      routes.push(`${path}:${workspace}`);
      if (workspace === "b" && !canReadB) return held;
      if (path.endsWith("/effective")) return { apps: [{ packageId: `default-${workspace}`, name: `Default app ${workspace}`, required: true }] };
      return { listings: [{ packageId: `catalog-${workspace}`, name: `Catalog app ${workspace}`, version: "1.0.0" }] };
    };
    try {
      await act(() => render(h(HomeHarness, {}), root));
      await vi.waitFor(() => expect(root.textContent).toContain("Default app a"));
      await vi.waitFor(() => expect(root.textContent).toContain("Catalog app a"));
      const selectB = root.querySelector<HTMLButtonElement>('[aria-label="Workspace B: show its apps"]');
      if (!selectB) throw new Error("Missing Workspace B button");
      await act(() => selectB.click());
      expect(selectB.getAttribute("aria-pressed")).toBe("true");
      expect(root.textContent).not.toContain("Default app a");
      expect(root.textContent).not.toContain("Catalog app a");
      await vi.waitFor(() => expect(routes.filter(route => route.endsWith(":b"))).toHaveLength(2));
      await act(async () => { fail(); await held.catch(() => undefined); });
      await vi.waitFor(() => expect(root.textContent?.match(/Workspace B apps unavailable/g)).toHaveLength(2));
      expect(root.textContent).not.toContain("Default app a");
      expect(root.textContent).not.toContain("Catalog app a");
      const retries = [...root.querySelectorAll("button")].filter(button => button.textContent?.trim() === "Try again");
      expect(retries).toHaveLength(2);
      canReadB = true;
      await act(() => { for (const retry of retries) retry.click(); });
      await vi.waitFor(() => expect(root.textContent).toContain("Default app b"));
      await vi.waitFor(() => expect(root.textContent).toContain("Catalog app b"));
      expect(routes.filter(route => route.endsWith(":b"))).toEqual([
        "/orgs/acme/templates/effective:b", "/catalog:b", "/orgs/acme/templates/effective:b", "/catalog:b",
      ]);
      expect(state.writes).toEqual([]);
    } finally {
      state.workspaceApps = undefined;
      state.workspaces = [];
      clearPortalGetCache("acct");
    }
  });

  it("lets a member retry unavailable team skills from Home", async () => {
    state.skillsFail = true;
    await act(() => render(h(HomeHarness, {}), root));
    await vi.waitFor(() => expect(state.skillReads).toBe(1));
    await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t check team skills."));
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry team skills");
    if (!retry) throw new Error("Missing team skills retry");
    state.skillsFail = false;
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Team summary"));
    expect(root.textContent).not.toContain("Mini couldn’t check team skills.");
    expect(state.skillReads).toBe(2);
    expect(state.writes).toEqual([]);
  });

  it("shows the published policy as sentences with the lab on, and nothing with it off or once it is switched off", async () => {
    state.settings = {};
    render(h(HomeHarness, {}), root);
    await flush();
    expect(heading()).toBeUndefined();
    expect(line("dashboard.startPage")).toBeNull();
    state.settings = { labsPolicyRead: true };
    await act(() => { for (const fn of state.listeners) fn(state.settings); });
    await flush();
    expect(heading()).toBeTruthy();
    expect(line("dashboard.startPage")?.textContent).toContain("Mini opens on the Dashboard for everyone.");
    state.settings = {};
    await act(() => { for (const fn of state.listeners) fn(state.settings); });
    expect(heading()).toBeUndefined();
    expect(line("dashboard.startPage")).toBeNull();
    expect(state.writes).toEqual([]);
  });

  it("says so when the policy cannot be loaded, and shows the sentences once Try again works", async () => {
    state.effectiveFails = true;
    render(h(HomeHarness, {}), root);
    await flush();
    expect(heading()).toBeTruthy();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Portal could not load what Acme sets");
    expect(line("dashboard.startPage")).toBeNull();
    const retry = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again");
    expect(retry).toBeTruthy();
    state.effectiveFails = false;
    await act(() => retry?.click());
    await flush();
    expect(line("dashboard.startPage")?.textContent).toContain("Mini opens on the Dashboard for everyone.");
    expect([...root.querySelectorAll('[role="alert"]')].some((e) => e.textContent?.includes("could not load"))).toBe(false);
    expect(state.writes).toEqual([]);
  });

  it("keeps the current failed read and retry visible after an older policy request succeeds", async () => {
    let finish!: (data: unknown) => void;
    state.heldEffective = new Promise(resolve => { finish = resolve; });
    await act(() => render(h(HomeHarness, {}), root));
    await flush();
    await vi.waitFor(() => expect(state.heldEffective).toBeUndefined());
    state.effectiveFails = true;
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["policy"] } })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Portal could not load what Acme sets"));
    await act(async () => finish({ orgId: "acme", policies: state.effective }));
    await flush();
    expect(root.textContent).toContain("Portal could not load what Acme sets");
    expect(line("dashboard.startPage")).toBeNull();

    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again");
    if (!retry) throw new Error("Missing current policy retry");
    state.effectiveFails = false;
    await act(() => retry.click());
    await vi.waitFor(() => expect(line("dashboard.startPage")).toBeTruthy());
    expect(state.writes).toEqual([]);
  });

  it("keeps the Home policy retry in place while the read is pending and restores it after failure", async () => {
    state.effectiveFails = true;
    let reject!: () => void;
    const held = new Promise<never>((_resolve, refuse) => { reject = () => refuse(new Error("Fixture policy still unavailable")); });
    const policySection = () => heading()?.closest("section");
    const retryIn = (label: string) => [...(policySection()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === label);

    try {
      await act(() => render(h(HomeHarness, {}), root));
      const retry = await vi.waitFor(() => {
        const button = retryIn("Try again");
        if (!button || button.disabled) throw new Error("Missing enabled Home policy retry");
        return button;
      });
      state.heldEffective = held;
      await act(() => retry.click());
      await vi.waitFor(() => expect(state.heldEffective).toBeUndefined());
      expect(line("dashboard.startPage")).toBeNull();
      expect(state.writes).toEqual([]);
      expect(retryIn("Trying…")).toBe(retry);
      expect(retry.disabled).toBe(true);

      await act(async () => { reject(); await held.catch(() => undefined); });
      await vi.waitFor(() => expect(retryIn("Try again")?.disabled).toBe(false));
      expect(policySection()?.querySelector('[role="alert"]')?.textContent).toContain("Portal could not load what Acme sets");
      expect(line("dashboard.startPage")).toBeNull();
      expect(state.writes).toEqual([]);
    } finally {
      reject();
      await held.catch(() => undefined);
    }
  });

  it("leaves a held Home policy retry with its old member and lets the new member retry", async () => {
    const holdRead = () => {
      let resolve!: (reply: unknown) => void;
      let reject!: (reason: unknown) => void;
      const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
      void promise.catch(() => undefined);
      return { promise, resolve, reject };
    };
    const oldRetryRead = holdRead();
    const newMemberRead = holdRead();
    const newRetryRead = holdRead();
    const dashboard = (startPage: string, version: number) => ({ orgId: "acme", policies: { dashboard: { version, json: { startPage } } } });
    const policySection = () => heading()?.closest("section");
    const retryIn = (label: string) => [...(policySection()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === label);
    const enabledRetry = async () => vi.waitFor(() => {
      const button = retryIn("Try again");
      if (!button || button.disabled) throw new Error("Missing enabled Home policy retry");
      return button;
    });
    state.effectiveFails = true;

    try {
      await act(() => render(h(HomeHarness, {}), root));
      const oldRetry = await enabledRetry();
      expect(state.effectiveReads).toBe(1);
      state.heldEffective = oldRetryRead.promise;
      await act(() => oldRetry.click());
      await vi.waitFor(() => expect(state.effectiveReads).toBe(2));

      state.heldEffective = newMemberRead.promise;
      state.user = { id: "member-b", name: "MemberB" };
      await act(() => {
        expect(state.portalInvalidations.size).toBe(1);
        for (const notify of state.portalInvalidations) notify({ account: "acct", orgId: "acme", scopes: ["tree"] });
      });
      await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toContain("MemberB"), { timeout: 2000 });
      await vi.waitFor(() => expect(state.effectiveReads).toBe(3));
      expect(heading()).toBeUndefined();
      expect(oldRetry.isConnected).toBe(false);
      expect(line("dashboard.startPage")).toBeNull();

      await act(async () => {
        newMemberRead.reject(new Error("Fixture replacement member read unavailable"));
        await newMemberRead.promise.catch(() => undefined);
      });
      const newRetry = await enabledRetry();
      expect(newRetry).not.toBe(oldRetry);
      state.heldEffective = newRetryRead.promise;
      await act(() => newRetry.click());
      await vi.waitFor(() => expect(state.effectiveReads).toBe(4));
      expect(retryIn("Trying…")).toBe(newRetry);
      expect(newRetry.disabled).toBe(true);

      await act(async () => { oldRetryRead.resolve(dashboard("dashboard", 7)); });
      await flush();
      expect(retryIn("Trying…")).toBe(newRetry);
      expect(newRetry.disabled).toBe(true);
      expect(line("dashboard.startPage")).toBeNull();

      await act(async () => { newRetryRead.resolve(dashboard("newtab", 8)); });
      await vi.waitFor(() => expect(line("dashboard.startPage")?.textContent).toContain("Mini opens on a new tab, not the Dashboard."));
      expect(policySection()?.querySelector('[role="alert"]')).toBeNull();
      expect(retryIn("Trying…")).toBeUndefined();
      expect(state.effectiveReads).toBe(4);
      expect(state.writes).toEqual([]);
    } finally {
      for (const read of [oldRetryRead, newMemberRead, newRetryRead]) read.resolve(dashboard("dashboard", 0));
      await Promise.allSettled([oldRetryRead.promise, newMemberRead.promise, newRetryRead.promise]);
    }
  });

  it("shows no failure line with the lab off", async () => {
    state.effectiveFails = true;
    state.settings = {};
    render(h(HomeHarness, {}), root);
    await flush();
    expect(heading()).toBeUndefined();
  });
});

describe("usePolicyReadSwitch", () => {
  it("reads as off when the host has no settings yet", () => {
    let seen: boolean | undefined;
    const Probe = () => { seen = usePolicyReadSwitch({ get settings(): Record<string, unknown> { throw new Error("not ready"); }, on: () => () => {} }); return null; };
    render(h(Probe, {}), root);
    expect(seen).toBe(false);
  });
});

describe("Policies areas", () => {
  it("lists the areas under plain headings beside the editor, not as a second row of tabs, and opens the one chosen", async () => {
    render(h(Harness, {}), root);
    await vi.waitFor(() => expect(root.querySelector('nav[aria-label="Policy areas"]')).toBeTruthy());
    expect(root.querySelector('[role="tablist"]')).toBeNull();
    const nav = root.querySelector<HTMLElement>('nav[aria-label="Policy areas"]');
    const pick = root.querySelector<HTMLSelectElement>(".portal-policy-pick select");
    if (!nav || !pick) throw new Error("Policy area list or select missing");
    expect([...nav.querySelectorAll("section")].map((g) => g.querySelector(".cap")?.textContent)).toEqual(["Agent and AI", "Apps and publishing", "Devices and data", "Look and alerts"]);
    expect(nav.querySelectorAll("button[data-area]")).toHaveLength(12);
    const current = () => nav.querySelector('button[aria-current="page"]')?.getAttribute("data-area");
    expect(current()).toBe("agent");
    await act(() => { nav.querySelector<HTMLButtonElement>('button[data-area="devices"]')?.click(); });
    expect(current()).toBe("devices");
    expect(root.querySelector(".portal-policy-title")?.textContent).toBe("Devices");
    // A narrow pane shows the same choice as one labelled select.
    expect(root.querySelector(".portal-policy-pick")?.textContent).toContain("Policy area");
    expect(pick.value).toBe("devices");
    expect(pick.querySelectorAll("optgroup")).toHaveLength(4);
    await act(() => { pick.value = "apps"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(current()).toBe("apps");
  });

  it("opens the area named in the link", async () => {
    function Linked() {
      const { boot } = useBoot("acct", "acme", { section: "policies", params: { area: "notifications" } }, () => {});
      if (boot.state !== "ready") return null;
      return h(SessionProvider, { session: boot.session }, h(Policies, {}));
    }
    render(h(Linked, {}), root);
    await vi.waitFor(() => expect(root.querySelector('button[aria-current="page"]')?.getAttribute("data-area")).toBe("notifications"));
  });
});
