// @vitest-environment happy-dom
// Joining an organisation on screen (pages/common/JoinApps.tsx, flows ACC-03, ACC-04, ACC-06): the joined line, the template
// line from the host's `catalog.changed` event, the suggested apps with Skip by default and Add through the install flow,
// the "Sidebar updated" count, and outside first run a toast once per workspace with Review. The invite card in the connect
// form shows only what the invite carries and gives way to The door when that lab is on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";

const host = vi.hoisted(() => ({ installs: [] as { source: unknown; scope: unknown }[], catalogReads: 0, catalog: [] as unknown[] }));
vi.mock("../../state/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../state/store")>();
  return { ...real, refreshApps: vi.fn(async () => {}) };
});
vi.mock("../../api/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../api/client")>();
  return {
    ...real,
    api: new Proxy(real.api, {
      get: (t, k) => k === "catalog" ? async () => { host.catalogReads++; return host.catalog; }
        : k === "install" ? async (source: { packageId: string }, scope: unknown) => {
          host.installs.push({ source, scope });
          return { status: "installed", app: { id: source.packageId, manifest: { name: source.packageId } } };
        }
        : Reflect.get(t, k),
    }),
  };
});

import { JoinAppsMount, JoinResult, TEMPLATE_WAIT_MS } from "./JoinApps";
import { ConnectDialog } from "../settings/Accounts";
import { apps, contexts, handleEvent, onboarded, toasts } from "../../state/store";
import { joinAppsFor, templateResults } from "../../state/orgJoinStore";
import { labDoor } from "../../state/labSignals";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const root = document.createElement("div");
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
const mount = async (vnode: Parameters<typeof render>[0]) => { render(vnode, root); await settle(); };
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")]
  .find((b) => (b.getAttribute("aria-label") ?? (b.textContent ?? "").trim()) === label);
const click = async (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`no button ${label} in: ${text()}`);
  b.click(); await settle();
};
const entry = (packageId: string, name: string, suggested: boolean) => ({
  packageId, name, version: "1.0.0", publisher: "Acme", description: `${name} for the team`, category: "tools", scopeKind: "org",
  availability: "available", installed: false, updateAvailable: false, source: "portal:acct_1", suggested,
});
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [] } }) as never;
const WS = "acct_1/eng";
const template = (installed: string[], suggested: string[]) =>
  handleEvent({ type: "catalog.changed", at: 1, workspace: WS, installed, suggested: suggested.map((packageId) => ({ packageId, required: false })) });

beforeEach(() => {
  document.body.appendChild(root);
  host.installs.length = 0; host.catalogReads = 0;
  host.catalog = [entry("dev.mini.notes", "Notes", true), entry("dev.mini.terminal", "Terminal", true), entry("dev.mini.capital", "Capital", false)];
  localStorage.clear(); templateResults.value = {}; joinAppsFor.value = null; toasts.value = []; onboarded.value = false;
  apps.value = [app("dev.mini.agent", "Agent"), app("dev.mini.teamboard", "Team board")];
  contexts.value = {
    local: [], active: { account: "acct_1", org: "acme", workspace: WS },
    accounts: [{ id: "acct_1", portalUrl: "https://acme.test", user: { id: "u", email: "a@acme.test", name: "A" }, status: "online",
      orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: [{ id: "eng", name: "Engineering", role: "member", projects: [] }] }] }],
  } as never;
});
afterEach(() => {
  render(null, root); root.remove();
  apps.value = []; contexts.value = null; labDoor.value = false; localStorage.clear();
});

describe("after joining (ACC-03, ACC-04, ACC-06)", () => {
  it("says who joined as what and what the template installed, from the host's event", async () => {
    await mount(h(JoinResult, { workspace: WS }));
    expect(text()).toContain("You joined Acme as Member.");
    expect(text()).toContain("Applying your organisation's template");
    template(["dev.mini.agent", "dev.mini.teamboard"], ["dev.mini.notes", "dev.mini.terminal"]);
    await settle();
    expect(text()).toContain("Your organisation's template installed Agent and Team board.");
    expect(text()).toContain("Sidebar updated: 2 apps added (Agent and Team board).");
  });

  it("keeps a silent template unconfirmed after the wait and shows a late positive report", async () => {
    vi.useFakeTimers();
    try {
      render(h(JoinResult, { workspace: WS }), root);
      expect(text()).toContain("Applying your organisation's template");
      await vi.advanceTimersByTimeAsync(TEMPLATE_WAIT_MS + 250);
      expect(text(), "timeout is not an install receipt").toContain("Mini has not received the template's install report.");
      expect(text()).not.toContain("Sidebar unchanged");
      expect(root.querySelector("[data-sidebar-summary]")).toBeNull();
      template(["dev.mini.agent"], ["dev.mini.notes"]);
      await vi.advanceTimersByTimeAsync(250);
      expect(text()).toContain("Your organisation's template installed Agent.");
      expect(text()).toContain("Sidebar updated: 1 app added (Agent).");
      expect(button("Add Notes")).toBeDefined();
      expect(host.installs).toHaveLength(0);
    } finally {
      render(null, root);
      vi.useRealTimers();
    }
  });

  it("does not infer required apps were present from a suggestion-only install report", async () => {
    template([], ["dev.mini.notes"]);
    await mount(h(JoinResult, { workspace: WS }));
    expect(text(), "zero reported installs do not verify required app readiness").toContain("The template reported no new app installs.");
    expect(text()).not.toContain("required apps were already here");
    expect(button("Add Notes")).toBeDefined();
    expect(host.installs).toHaveLength(0);
  });

  it("lists suggested apps beside the required ones, Skip by default, and adds one only through the install flow", async () => {
    template(["dev.mini.agent"], ["dev.mini.notes", "dev.mini.terminal"]);
    await mount(h(JoinResult, { workspace: WS }));
    const rows = [...document.body.querySelectorAll("[data-suggested]")].map((r) => r.getAttribute("data-suggested"));
    expect(rows).toEqual(["dev.mini.notes", "dev.mini.terminal"]);
    expect(text()).not.toContain("Capital");
    expect(button("Skip Notes")?.getAttribute("aria-pressed")).toBe("true");
    expect(host.installs).toHaveLength(0);

    await click("Add Notes");
    // The usual install flow opens before anything is installed; a member adds it for themselves alone.
    expect(text()).toContain("Installs for just you");
    expect(host.installs).toHaveLength(0);
    await click("Install");
    expect(host.installs).toHaveLength(1);
    expect(host.installs[0].source).toMatchObject({ kind: "catalog", from: "acct_1", packageId: "dev.mini.notes" });
    expect(host.installs[0].scope).toEqual({ kind: "user" });
    apps.value = [...apps.value, app("dev.mini.notes", "Notes")];
    await settle();
    const notes = document.body.querySelector('[data-suggested="dev.mini.notes"]');
    expect(notes?.textContent).toContain("Added");
    expect(text()).toContain("Sidebar updated: 2 apps added (Agent and Notes).");
    expect(button("Skip Terminal")?.getAttribute("aria-pressed")).toBe("true");
  });

  it.each([false, true])("shows a suggested app without a catalog offer separately from Add (mixed: %s)", async mixed => {
    host.catalog = mixed ? [entry("example.ready", "Ready app", true)] : [];
    apps.value = [...apps.value, app("example.installed", "Already installed suggestion")];
    const suggestions = ["example.review", "example.installed", ...(mixed ? ["example.ready"] : [])];
    template([], suggestions);
    await mount(h(JoinResult, { workspace: WS }));
    const list = () => document.body.querySelector('[aria-label="Suggested apps"]');
    expect(list()?.textContent, "suggested but unoffered must not look like no recommendations").toContain("example.review");
    expect(list()?.textContent).toContain("Not offered in this workspace’s catalog");
    expect(list()?.textContent).not.toContain("Your organisation suggests no other apps");
    expect(list()?.textContent).not.toContain("example.installed");
    expect(button("Add example.review")).toBeUndefined();
    expect(!!button("Add Ready app")).toBe(mixed);
    expect(host.installs).toHaveLength(0);

    host.catalog = [...host.catalog, entry("example.review", "Review app", true)];
    handleEvent({ type: "catalog.changed", at: 2, workspace: WS, installed: [],
      suggested: suggestions.map(packageId => ({ packageId, required: false })) });
    await settle();
    expect(list()?.textContent).not.toContain("Not offered in this workspace’s catalog");
    expect(button("Add Review app")).toBeDefined();
    await click("Add Review app");
    expect(text()).toContain("Installs for just you");
    expect(host.installs).toHaveLength(0);
  });

  it("closing the install flow without installing leaves the app skipped", async () => {
    template([], ["dev.mini.notes"]);
    await mount(h(JoinResult, { workspace: WS }));
    await click("Add Notes");
    await click("Cancel");
    expect(host.installs).toHaveLength(0);
    expect(button("Skip Notes")?.getAttribute("aria-pressed")).toBe("true");
    expect(text()).toContain("Sidebar: no additions reported.");
  });

  it("outside first run, says it once per workspace with Review for the suggested apps", async () => {
    onboarded.value = true;
    await mount(h(JoinAppsMount, {}));
    template(["dev.mini.agent"], ["dev.mini.notes"]);
    await settle();
    const said = toasts.value.filter((t) => /template installed Agent/.test(t.text));
    expect(said).toHaveLength(1);
    expect(said[0].action).toBe("Review");
    said[0].onAction?.();
    await settle();
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Apps from Acme");
    joinAppsFor.value = null; await settle();
    // Opening the workspace again sends the event again: nothing more is said.
    template([], ["dev.mini.notes"]);
    await settle();
    expect(toasts.value.filter((t) => /template|suggests/.test(t.text))).toHaveLength(1);
  });

  it.each(["old toast", "open review"] as const)("retires onboarding suggestions when the teammate switches workspace: %s", async mode => {
    onboarded.value = true;
    root.ownerDocument.body.append(root);
    await mount(h(JoinAppsMount, {}));
    template(["dev.mini.agent"], ["dev.mini.notes"]);
    await settle();
    const firstToast = toasts.value.find(t => t.action === "Review");
    expect(firstToast?.onAction).toBeDefined();
    if (mode === "open review") {
      firstToast?.onAction?.();
      await settle();
      await click("Add Notes");
      expect(text()).toContain("Installs for just you");
    }
    const tree = must(contexts.peek());
    const dest = "acct_1/art";
    host.catalog = [entry("dev.mini.sketch", "Sketch", true)];
    contexts.value = {
      ...tree, active: { ...tree.active, workspace: dest },
      accounts: tree.accounts.map(account => ({ ...account, orgs: account.orgs.map(org => ({ ...org,
        workspaces: [...org.workspaces, { id: "art", name: "Art", role: "member", projects: [] }],
      })) })),
    };
    await settle();
    firstToast?.onAction?.();
    await settle();
    expect(text(), "old onboarding offer must close before switching workspaces").not.toContain("Apps from Acme");
    expect(text()).not.toContain("Installs for just you");
    expect(button("Add Notes")).toBeUndefined();
    expect(button("Add Sketch")).toBeUndefined();
    expect(host.installs).toHaveLength(0);

    handleEvent({ type: "catalog.changed", at: 2, workspace: dest, installed: [], suggested: [{ packageId: "dev.mini.sketch", required: false }] });
    await settle();
    const currentToast = [...toasts.value].reverse().find(t => t.action === "Review");
    expect(currentToast).toBeDefined();
    expect(currentToast).not.toBe(firstToast);
    currentToast?.onAction?.();
    await settle();
    expect(button("Add Sketch")).toBeDefined();
    expect(button("Add Notes")).toBeUndefined();
    expect(host.installs).toHaveLength(0);
  });

});

describe("before accepting (ACC-03)", () => {
  it("shows the invite's portal and nothing the invite does not carry, and reads nothing", async () => {
    const fetches = vi.spyOn(globalThis, "fetch");
    await mount(h(ConnectDialog, { onClose: () => {}, onDone: () => {}, initial: { mode: "invite", invite: "https://acme.mini.host/invite/tok_1234567890abcdef", portal: "https://acme.mini.host" } }));
    const card = document.body.querySelector("[data-invite-card]");
    expect(card?.textContent).toContain("acme.mini.host (from the invite link)");
    expect(card?.textContent).not.toMatch(/Organisation|Role|Invited by/);
    expect(fetches).not.toHaveBeenCalled();
    fetches.mockRestore();
  });

  it("gives way to The door when that lab is on", async () => {
    labDoor.value = true;
    await mount(h(ConnectDialog, { onClose: () => {}, onDone: () => {}, initial: { mode: "invite", invite: "https://acme.mini.host/invite/tok_1234567890abcdef", portal: "https://acme.mini.host" } }));
    expect(document.body.querySelector("[data-invite-card]")).toBeNull();
  });
});
