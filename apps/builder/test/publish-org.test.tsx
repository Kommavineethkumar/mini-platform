// @vitest-environment happy-dom
// Publish › share with the organisation (build plan §2, phase U7): the row's words for each role, the fallback when the
// project's name is not known, no row outside an organisation project (or for a viewer), and what `submit` receives: the
// draft as it is now, frozen with the smoke run that passed for it. Plan-review item 6: the frozen sha is the sha of the
// package bytes, so it must equal `sha256Hex(installPackage(draft))` of the draft at submit time.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { sha256Hex, type FrozenDraft } from "../src/core/workshop";
import { orgShareOf, type OrgShare, type ScopeLike, type SubmissionRow, type WorkshopStore } from "../src/core/workshopStore";
import { App, type Host } from "../src/ui/App";
import { shareLabel } from "../src/ui/PublishMenu";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1></main></body></html>`;

async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page, header, ask: "A tally", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), id: "com.acme.projectabc123", name: "Tally", version: "1.0.0", surfaces: ["main"] };
}

const model: HostModel = {
  complete: async function* () { yield { type: "done" as const }; },
  catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
};
const smokeRun = { fixture: "Smoke run", passed: true, steps: [{ action: "open", ok: true }] };
const passed = (): SmokeResult => ({ run: smokeRun, problems: [], sample: {} });
const failed = (): SmokeResult => ({
  run: { fixture: "Smoke run", passed: false, steps: [] },
  problems: [{ code: "js.error", severity: "error", message: "count is not defined" }],
  sample: {},
});

const projectScope = (over: Partial<ScopeLike> = {}): ScopeLike => ({
  kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1", projectId: "prj_1",
  role: "member", self: { id: "usr_1", name: "Ada" }, label: { workspace: "Studio", project: "Design", org: "Acme" }, ...over,
});
const request = async () => ({});
const noStore = async (): Promise<WorkshopStore> => { throw new Error("not opened in this test"); };

let submitted: FrozenDraft[];
function share(over: Partial<OrgShare> = {}, status: SubmissionRow["status"] = "pending"): OrgShare {
  return {
    project: "Design", role: "member", author: "usr_1",
    submit: async (f) => {
      submitted.push(f);
      return { id: "lst_1", appId: f.appId, name: f.name, version: f.version, status, author: f.author, authorName: "Ada", sha256: f.sha256, submittedAt: f.submittedAt };
    },
    ...over,
  };
}
const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  model, smoke: async () => passed(), install: () => {}, ...over,
});

let root: HTMLElement;
beforeEach(() => { submitted = []; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  render(null, root); root.remove();
  for (const m of document.querySelectorAll('[role="menu"], [role="dialog"], .mini-toasts')) m.remove();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await settle();
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")];
const publishButton = () => buttons(root.querySelector(".bd-work-head") ?? root).find((b) => b.textContent?.trim() === "Publish");
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"][aria-label="Publish"] button')].filter((b) => b.textContent !== "Change");
const rowNamed = (label: string) => rows().find((b) => b.textContent?.startsWith(label));
const page$ = () => document.body.textContent ?? "";

async function mount(over: Partial<Host> = {}, initial?: Draft) {
  const d = initial ?? await appDraft();
  await act(async () => { render(h(App, { initial: d, host: host(over) }), root); });
  await settle();
}
const openMenu = () => act(async () => { publishButton()?.click(); });

describe("who can share, and the row's words", () => {
  it("an approver publishes; anyone else sends for review", () => {
    expect(shareLabel({ project: "Design", role: "maintainer" })).toBe("Publish to Design");
    expect(shareLabel({ project: "Design", role: "member" })).toBe("Send to Design for review");
  });

  it("falls back to the team when the project's name is not known", () => {
    expect(shareLabel({ project: null, role: "maintainer" })).toBe("Share with your team");
    expect(shareLabel({ project: null, role: "member" })).toBe("Share with your team");
    expect(orgShareOf(projectScope({ label: { workspace: "Studio", project: "  " } }), request, noStore)?.project).toBeNull();
    expect(orgShareOf(projectScope({ label: undefined }), request, noStore)?.project).toBeNull();
  });

  it("maps the collab role and takes the name and author from the scope", () => {
    const approver = orgShareOf(projectScope({ role: "approver" }), request, noStore);
    expect(approver).toMatchObject({ project: "Design", role: "maintainer", author: "usr_1" });
    expect(orgShareOf(projectScope({ role: "developer" }), request, noStore)?.role).toBe("member");
  });

  it("is absent outside an organisation project, without the host, and for a viewer", () => {
    expect(orgShareOf(null, request, noStore)).toBeNull();
    expect(orgShareOf({ kind: "personal", key: "p:local" }, request, noStore)).toBeNull();
    expect(orgShareOf(projectScope({ kind: "workspace", projectId: undefined }), request, noStore)).toBeNull();
    expect(orgShareOf(projectScope({ orgId: undefined }), request, noStore)).toBeNull();
    expect(orgShareOf(projectScope(), null, noStore)).toBeNull();
    expect(orgShareOf(projectScope({ role: "viewer" }), request, noStore)).toBeNull();
    expect(orgShareOf(projectScope({ role: "guest" }), request, noStore)).toBeNull();
  });
});

describe("Publish › share with the organisation", () => {
  it("shows each role's row next to Add to my Mini", async () => {
    await mount({ share: share({ role: "member" }) });
    await openMenu();
    expect(rowNamed("Add to my Mini")).toBeTruthy();
    expect(rowNamed("Send to Design for review")?.disabled).toBe(false);
    render(null, root);
    for (const m of document.querySelectorAll('[role="menu"], [role="dialog"]')) m.remove();
    await mount({ share: share({ role: "maintainer" }) });
    await openMenu();
    expect(rowNamed("Publish to Design")?.disabled).toBe(false);
    expect(rows().some((r) => r.textContent?.includes("for review"))).toBe(false);
  });

  it("shows the fallback row when the project's name is not known", async () => {
    await mount({ share: share({ project: null }) });
    await openMenu();
    expect(rowNamed("Share with your team")).toBeTruthy();
  });

  it("has no share row outside an organisation", async () => {
    await mount({ share: null });
    await openMenu();
    expect(rowNamed("Add to my Mini")).toBeTruthy();
    expect(rows()).toHaveLength(1);
    expect(page$()).not.toMatch(/Publish to|Send to|Share with your team/);
  });

  it("submits the current draft frozen with the passing smoke run; its sha is the package's", async () => {
    await mount({ share: share() });
    await openMenu();
    await act(async () => { rowNamed("Send to Design for review")?.click(); });
    await until(() => submitted.length === 1, "the submission");
    const f = submitted[0];
    if (!f) throw new Error("nothing was submitted");
    // The draft at submit time: this html, the stable minted id and the next patch version.
    expect(f.draft.app?.html).toBe(page);
    expect(f.version).toBe("1.0.1");
    expect(f.appId).toMatch(/^com\.acme\.tally-[0-9a-f]{6}$/);
    expect(f.author).toBe("usr_1");
    expect(f.fixtureRun).toEqual(smokeRun);
    expect(f.sha256).toBe(await sha256Hex(installPackage(f.draft as Draft)));
    expect(f.sha256).toBe(await sha256Hex(f.bytes));
    await until(() => page$().includes("Sent for review."), "the review toast");
  });

  it("says Published when the portal lists it at once (an approver's own submission)", async () => {
    await mount({ share: share({ role: "maintainer" }, "approved") });
    await openMenu();
    await act(async () => { rowNamed("Publish to Design")?.click(); });
    await until(() => page$().includes("Published to Design."), "the published toast");
    expect(submitted).toHaveLength(1);
  });

  it("a failed smoke run blocks sharing", async () => {
    await mount({ share: share(), smoke: async () => failed() });
    await openMenu();
    await act(async () => { rowNamed("Send to Design for review")?.click(); });
    await until(() => page$().includes("Fix the problems first"), "the failure");
    expect(submitted).toHaveLength(0);
  });

  it("says why when the portal refuses", async () => {
    const refuse = share({ submit: vi.fn(async () => { throw new Error("Tally is already waiting for review."); }) });
    await mount({ share: refuse });
    await openMenu();
    await act(async () => { rowNamed("Send to Design for review")?.click(); });
    await until(() => page$().includes("Couldn't share it."), "the refusal");
    expect(page$()).toContain("Tally is already waiting for review.");
  });
});
