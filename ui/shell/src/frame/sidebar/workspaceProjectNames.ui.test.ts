// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { contexts, switchContext } from "../../state/store";

vi.hoisted(() => { vi.stubGlobal("fetch", vi.fn(async () => Response.json([], { status: 404 }))); });
vi.mock("../../state/store", async () => {
  const { signal } = await import("@preact/signals");
  return { contexts: signal<ContextsTree | null>(null), contextFor: (target: Context) => target,
    newWorkspaceOpen: signal(false), switchContext: vi.fn(), toast: vi.fn(), dismissToast: vi.fn() };
});

const project = (id: string, name = "Delivery") => ({ id, name, role: "viewer" });
const workspace = (id: string, name: string, projects: ReturnType<typeof project>[]) => ({ id, name, projects, role: "member" });
const org = (id: string, name: string, workspaces: ReturnType<typeof workspace>[]) => ({ id, name, workspaces, role: "member" });
const account = (id: string, orgs: ReturnType<typeof org>[]) => ({ id, orgs, portalUrl: "http://127.0.0.1",
  user: { id, name: id, email: id + "@example.invalid" } });

it("qualifies repeated projects only as far as needed and keeps exact current and activation", () => {
  const current = { account: "alpha", org: "studio", workspace: "alpha/client", project: "a-delivery" };
  contexts.value = { active: current, local: [], accounts: [
    account("alpha", [org("studio", "Studio", [
      workspace("alpha/client", "Client Work", [project("a-delivery"), project("design", "Design"), project("a-unknown", "Identical"), project("b-unknown", "Identical")]),
      workspace("alpha/ops", "Field Ops", [project("ops-delivery", "delivery")]),
    ]), org("research", "Research", [
      workspace("alpha/research", "Client Work", [project("research-delivery")]),
    ])]),
    account("beta", [org("beta-studio", "Studio", [
      workspace("beta/client", "Client Work", [project("b-delivery")]),
    ])]),
  ] };
  const root = document.createElement("div");
  document.body.append(root);
  const close = vi.fn();
  try {
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: close }), root));
    const rows = [...document.querySelectorAll<HTMLElement>('[aria-label="Switch workspace"] [role="menuitem"]')];
    const subtext = (row: HTMLElement) => row.querySelector(".mi-sub")?.textContent?.replace(/^,\s*/, "");
    const delivery = rows.filter((row) => row.textContent?.toLowerCase().startsWith("delivery"));
    expect(delivery.map(subtext)).toEqual([
      "Client Work · Studio · alpha@example.invalid", "Field Ops", "Client Work · Research", "Client Work · Studio · beta@example.invalid",
    ]);
    expect(rows.filter((row) => row.textContent === "Design")).toHaveLength(1);
    expect(rows.filter((row) => row.textContent === "Identical")).toHaveLength(2);
    expect(delivery.map((row) => row.getAttribute("aria-current"))).toEqual(["true", null, null, null]);
    act(() => delivery[0].click());
    expect(switchContext).not.toHaveBeenCalled();
    act(() => delivery[3].click());
    expect(close).toHaveBeenCalledTimes(2);
    expect(switchContext).toHaveBeenCalledExactlyOnceWith({ account: "beta", org: "beta-studio", workspace: "beta/client", project: "b-delivery" });
  } finally {
    act(() => render(null, root)); root.remove();
    contexts.value = null; vi.unstubAllGlobals();
  }
});
