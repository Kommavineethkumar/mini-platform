// @vitest-environment happy-dom
// Allow, on an app's page in the Library: what the person declined in a review ("Update without new access") or revoked stays
// in the Access table as Not allowed, and one press, after the review's own words, allows it. Only its name is sent; what the
// installed version does not ask for has no Allow; a refusal (the organisation's) is said and nothing changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { api } from "../../api/client";
import { accessRows } from "../library/appAccess";
import { AppSettings } from "../library/AppSettings";
import { labTouch, resetLabsForTest } from "../../state/labs";

const told = vi.hoisted(() => vi.fn(() => undefined));
vi.mock("../../frame/touchTold", async (original) => ({ ...(await original<object>()), tellAccess: told }));

const APP = "dev.mini.habits";
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); told.mockClear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const grant = (id: string, capability: string, decision: string, o: Partial<Grant> = {}): Grant =>
  ({ id, appId: APP, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy: "user", createdAt: 1, ...o }) as Grant;
const capabilities = [{ id: "storage.kv", reason: "Keep your habits" }, { id: "schedule", reason: "Tell you in the evening when a habit is still left" }, { id: "net.fetch", reason: "", hosts: ["api.example.com"] }];

const mountPage = async (initial: Grant[], allow?: (appId: string, cap: string) => Promise<unknown>) => {
  let grants = initial;
  vi.spyOn(api, "app").mockImplementation((async () => ({
    id: APP, version: "0.2.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: APP, name: "Habits", version: "0.2.0", publisher: { name: "Mini" }, views: [], actions: [], capabilities, settings: [] }, grants, settings: {},
  })) as never);
  vi.spyOn(api, "activity").mockResolvedValue([]);
  vi.spyOn(api, "revokeGrant").mockImplementation((async (id: string) => { grants = grants.filter((g) => g.id !== id); return {}; }) as never);
  const allowGrant = vi.spyOn(api, "allowGrant").mockImplementation((allow ?? (async (_a: string, cap: string) => {
    const g = grant("g9", cap, "allow"); grants = [...grants.filter((x) => x.capability !== cap), g]; return { grant: g };
  })) as never);
  const toast = vi.fn();
  act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast, onGone: () => {} }), root));
  await flush();
  return { toast, allowGrant };
};
const row = (name: string) => must([...root.querySelectorAll("table tr")].find((r) => r.textContent?.startsWith(name)));
const rowSays = (name: string) => [row(name).querySelectorAll("td")[1]?.textContent, ...[...row(name).querySelectorAll("button")].map((b) => b.textContent)];
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };
const inDialog = (name: string) => must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === name));

describe("the Access table", () => {
  it("a declined access reads Not allowed with Allow, never Denied with Revoke", async () => {
    await mountPage([grant("g1", "schedule", "deny"), grant("g2", "net.fetch", "allow")]);
    expect(rowSays("Schedule")).toEqual(["Not allowed", "Allow"]);
    expect(rowSays("Network")).toEqual(["Allowed", "Revoke"]);
    expect(must(row("Schedule").querySelector("button")).getAttribute("aria-label")).toBe("Allow Schedule");
    expect(root.textContent).not.toContain("Denied");
  });

  it("Allow shows the review's words first, sends the name alone, and the app hears it", async () => {
    const { toast, allowGrant } = await mountPage([grant("g1", "schedule", "deny")]);
    await press(must(row("Schedule").querySelector("button")));
    expect(must(dialog()).textContent).toContain("Allow Schedule for Habits?");
    expect(must(dialog()).textContent).toContain("Run its own actions on a schedule while Mini is open");
    expect(must(dialog()).textContent).toContain("Why: Tell you in the evening when a habit is still left");
    expect(allowGrant).not.toHaveBeenCalled();
    await press(inDialog("Allow"));
    expect(allowGrant.mock.calls).toEqual([[APP, "schedule"]]);
    expect(dialog()).toBeNull();
    expect(rowSays("Schedule")).toEqual(["Allowed", "Revoke"]);
    expect(told).toHaveBeenCalledWith(APP, [], ["schedule"]);
    expect(toast).toHaveBeenCalledWith("Habits can reach Schedule now");
  });

  it("Not now allows nothing", async () => {
    const { allowGrant } = await mountPage([grant("g1", "schedule", "deny")]);
    await press(must(row("Schedule").querySelector("button")));
    await press(inDialog("Not now"));
    expect(dialog()).toBeNull();
    expect(allowGrant).not.toHaveBeenCalled();
    expect(rowSays("Schedule")).toEqual(["Not allowed", "Allow"]);
  });

  it("after Revoke the row stays, with Allow, and the app hears it", async () => {
    await mountPage([grant("g1", "schedule", "allow")]);
    await press(must(row("Schedule").querySelector("button")));
    expect(rowSays("Schedule")).toEqual(["Not allowed", "Allow"]);
    expect(told).toHaveBeenCalledWith(APP, ["schedule"]);
  });

  it("a refusal is said in the dialog and nothing changes", async () => {
    const no = "Your organisation does not let apps use reminders and schedules, so it can't be allowed here.";
    const { toast } = await mountPage([grant("g1", "schedule", "deny")], async () => { throw new Error(no); });
    await press(must(row("Schedule").querySelector("button")));
    await press(inDialog("Allow"));
    expect(must(dialog()).querySelector('[role="alert"]')?.textContent).toContain(no);
    expect(toast).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
    expect(rowSays("Schedule")).toEqual(["Not allowed", "Allow"]);
  });

  it("the map marks it Not allowed, and a press there asks the same way", async () => {
    labTouch.value = true;
    const { allowGrant } = await mountPage([grant("g1", "schedule", "deny")]);
    const tile = must(root.querySelector<HTMLElement>('[data-cap="schedule"]'));
    expect(tile.tagName).toBe("BUTTON");
    expect(tile.textContent).toContain("Not allowed. Press to allow it.");
    // What the app never asked for is only out of reach, and in the whole map.
    expect(root.querySelector('[data-cap="vault"]')).toBeNull();
    await press(must(root.querySelector<HTMLElement>(".cmap-more")));
    expect(must(root.querySelector('[data-cap="vault"]')).tagName).toBe("DIV");
    await press(tile);
    expect(must(dialog()).textContent).toContain("Allow Schedule for Habits?");
    expect(allowGrant).not.toHaveBeenCalled();
  });
});

describe("accessRows", () => {
  const app = (grants: Grant[], o: object = {}) => ({ manifest: { capabilities }, scope: { kind: "user" }, grants, ...o }) as never;
  const said = (a: never, now = 100) => accessRows(a, now).map((r) => `${r.id}:${r.allowed ? "yes" : "no"}${r.asked ? "" : " (not asked)"}`);

  it("has a row for each access that needs a yes, in the manifest's order, whatever was decided", () => {
    expect(said(app([]))).toEqual(["schedule:no", "net.fetch:no"]);
    expect(said(app([grant("g1", "net.fetch", "allow"), grant("g2", "schedule", "deny")]))).toEqual(["schedule:no", "net.fetch:yes"]);
  });
  it("answers as the host does: the newest live decision for this install, else a yes given on a request", () => {
    expect(said(app([grant("g1", "schedule", "allow", { createdAt: 1 }), grant("g2", "schedule", "deny", { createdAt: 2 })]))[0]).toBe("schedule:no");
    expect(said(app([grant("g1", "schedule", "allow", { expiresAt: 99 })]))[0]).toBe("schedule:no");
    const elsewhere = { scope: { kind: "workspace", id: "w1" } } as Partial<Grant>;
    expect(said(app([grant("g1", "schedule", "allow", elsewhere)]))[0]).toBe("schedule:no");
    expect(said(app([grant("g1", "schedule", "allow", { grantedBy: "request" })], elsewhere))[0]).toBe("schedule:yes");
    expect(said(app([grant("g1", "schedule", "allow")], elsewhere))[0]).toBe("schedule:no");
  });
  it("keeps a row for a yes to something the app no longer asks for, with nothing to allow", () => {
    expect(said(app([grant("g1", "vault", "allow")]))).toContain("vault:yes (not asked)");
    expect(said(app([grant("g1", "vault", "deny")]))).toEqual(["schedule:no", "net.fetch:no"]);
  });
  it("counts top bar alerts for an app from outside Mini only", () => {
    const topbar = { activities: [{ id: "x", triggers: [{}] }] };
    expect(said(app([], { firstParty: false, manifest: { capabilities, topbar } }))).toContain("topbar.alerts:no");
    expect(said(app([], { firstParty: true, manifest: { capabilities, topbar } }))).not.toContain("topbar.alerts:no");
  });
});
