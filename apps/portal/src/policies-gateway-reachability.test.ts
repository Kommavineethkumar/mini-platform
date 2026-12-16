// @vitest-environment happy-dom
// Package 4 (Policies, AI budgets): the controls moved behind "More actions" or a fold are all still in the page.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Gateway } from "./sections/Gateway";
import { Policies } from "./sections/Policies";
import { setAccount } from "./portal";

const fx = vi.hoisted(() => ({ request: vi.fn(), kv: new Map<string, unknown>() }));
vi.mock("./session", () => ({
  useSession: () => ({
    account: "fixture", org: { id: "org-1", name: "Acme" }, role: "admin", me: { user: { id: "me" } }, isOperator: false,
    go: () => {}, nav: { params: {} }, badges: { members: 1 }, people: [],
  }),
}));
vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "w" }, settings: {}, on: () => () => {}, visible: true, onActive: (cb: (a: boolean) => void) => { cb(true); return () => {}; }, activeInterval: () => () => {},
    portal: { request: fx.request },
    kv: { get: async (k: string, w: string) => fx.kv.get(w + k), set: async (k: string, v: unknown, w: string) => { fx.kv.set(w + k, v); }, compareExchange: async () => true },
  },
}));

const root = document.createElement("div");
beforeEach(() => {
  setAccount("fixture");
  fx.kv.clear();
  fx.request.mockReset().mockImplementation(async (_a: string, _m: string, path: string) => {
    if (path === "/orgs/org-1/gateway") return { supportsConditionalSave: true, gateway: { enabled: false, updatedAt: 1, workspaceBudgetsMicros: {}, providers: [] }, usage: { requests: 0 }, canManage: true };
    if (path === "/orgs/org-1/workspaces") return { workspaces: [{ id: "ws-1", name: "Design" }] };
    if (path.includes("/gateway/requests")) return { requests: [], canSeeEveryone: false };
    if (path === "/orgs/org-1/policies") return { policies: [{ area: "agent", published: { area: "agent", version: 2, isDraft: false, json: { allowFull: false }, publishedAt: 1 }, draft: null }] };
    throw { status: 404, code: "not_found", message: "No fixture route" };
  });
});
afterEach(() => { render(null, root); setAccount(""); });

const labels = (sel: string, scope: ParentNode = root) => [...scope.querySelectorAll(sel)].map((el) => (el.textContent ?? "").trim());

it("keeps every AI budgets control in the page, with the rarely used ones folded", async () => {
  await act(async () => { render(h(Gateway, {}), root); });
  await vi.waitFor(() => expect(root.querySelector('input[aria-label="Monthly budget for Design, in dollars"]')).toBeTruthy());
  const text = root.textContent ?? "";
  for (const t of ["Advanced tools", "Past requests", "Default model", "Allowed models", "Add provider", "Open rehearsal file", "Find shared rehearsal reviews", "Monthly budget (USD)"]) expect(text, t).toContain(t);
  expect(text.match(/.{0,30}gateway.{0,30}/i)?.[0]).toBeUndefined();
  // Past requests stays closed (but mounted); Advanced tools opens by itself while no provider is set up.
  const fold = (name: string) => [...root.querySelectorAll("button[aria-expanded]")].find((x) => x.textContent?.includes(name));
  expect(fold("Past requests")?.getAttribute("aria-expanded")).toBe("false");
  expect(fold("Advanced tools")?.getAttribute("aria-expanded")).toBe("true");
});

it("keeps Preview impact, Restore published and Discard behind More actions, and enforcement notes in a fold", async () => {
  await act(async () => { render(h(Policies, {}), root); });
  await vi.waitFor(() => expect(labels("button")).toContain("Save draft"));
  expect(labels("button")).toContain("Publish…");
  for (const gone of ["Preview impact…", "Discard changes", "Restore published to draft"]) expect(labels("button"), gone).not.toContain(gone);
  // The More actions menu can mount a beat after the buttons when the run is busy, so wait for it too.
  await vi.waitFor(() => expect(root.querySelector('button[aria-label="More actions"]')).toBeTruthy());
  const more = root.querySelector<HTMLElement>('button[aria-label="More actions"]');
  await act(async () => { more?.click(); });
  expect(labels('[role="menuitem"]', document)).toContain("Preview impact…");
  expect(root.textContent).toContain("How this is enforced");
  expect(root.querySelector("[data-enforcement]")).toBeTruthy();
});
