// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Context, ContextsTree, Layout } from "@mini/types";
import { ResumeStrip } from "./ResumeStrip";
import { politeText } from "../state/announce";
import { layout, loadContext, refreshContexts, resumeInfo, resumeStripEnabled, switchContext } from "../state/store";

const design = { account: "acct", org: "studio", workspace: "acct/shared", project: "design" };
const delivery = { ...design, project: "delivery" };
const tree = (active: Context): ContextsTree => ({
  active, local: [], accounts: [{
    id: "acct", portalUrl: "http://127.0.0.1", user: { id: "person", name: "Person", email: "person@example.invalid" },
    orgs: [{ id: "studio", name: "Studio", role: "member",
      workspaces: [{ id: "acct/shared", name: "Shared", role: "member", projects: [
        { id: "design", name: "Design", role: "member" }, { id: "delivery", name: "Delivery", role: "viewer" },
      ] }],
    }],
  }],
});
function saved(active: Context): Layout {
  return { mode: "1", panes: [{ id: active.project!, appId: "core", viewId: "settings", slot: "pane" }], dock: null, sidebarPanel: null };
}

// Always use a fixture response, including for incidental Shell startup HTTP.
vi.hoisted(() => { vi.stubGlobal("fetch", vi.fn(async () => Response.json([], { status: 404 }))); });
let active = design;
let refused = false;
vi.mock("../api/client", async (original) => {
  const m = await original<typeof import("../api/client")>();
  return { ...m, api: {
    ...m.api, coreSettings: async () => ({}), contexts: async () => tree(active),
    shellApps: async () => [], layout: async () => saved(active),
    requests: async () => [], sessions: async () => [], saveLayout: async () => ({}),
    setActive: async (next: typeof design) => { if (refused) throw new Error("Switch refused."); active = next; return next; },
  } };
});

it("keeps the opted-in launch strip only until the restored project is left", async () => {
  vi.useFakeTimers();
  const root = document.createElement("div");
  document.body.append(root);
  const strip = () => root.querySelector('[aria-label="Session restored"]');
  try {
    expect(resumeStripEnabled.value).toBe(false);
    await act(async () => { await loadContext(); });
    act(() => render(h(ResumeStrip, {}), root));
    expect(layout.value.items[0]?.id).toBe("design");
    expect(strip()).toBeNull();

    act(() => { resumeStripEnabled.value = true; });
    expect(strip()?.textContent).toContain("Restored 1 pane: Settings");
    await act(async () => { await refreshContexts(); await switchContext(design); });
    refused = true;
    await act(async () => { await switchContext(delivery); });
    expect(layout.value.items[0]?.id).toBe("design");
    expect(strip()).not.toBeNull();

    refused = false;
    await act(async () => { await switchContext(delivery); });
    expect(layout.value.items[0]?.id).toBe("delivery");
    expect(strip()).toBeNull();
    act(() => { vi.advanceTimersByTime(350); });
    await Promise.resolve();
    expect(politeText.value).not.toContain("Restored 1 pane");
    expect(resumeInfo.value?.paneNames).toEqual(["Settings"]); // What’s New still knows what actually happened.

    await act(async () => { await switchContext(design); });
    expect(layout.value.items[0]?.id).toBe("design");
    expect(strip()).toBeNull();
    expect(resumeStripEnabled.value).toBe(true);
  } finally {
    act(() => render(null, root)); root.remove();
    vi.useRealTimers(); vi.unstubAllGlobals();
  }
});
