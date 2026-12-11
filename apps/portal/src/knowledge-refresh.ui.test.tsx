// @vitest-environment happy-dom
// Knowledge (PTL-10): Refresh says how many entries of the folder on screen changed, a failed refresh says nothing about
// changes, and the page says where read access comes from.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ trees: [] as unknown[], fail: false }));
vi.mock("./session", () => ({
  useSession: () => ({ account: "acme", org: { id: "org-1", name: "Halcyon Works" }, role: "member", isOperator: false }),
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: { on: () => () => {}, activeInterval: () => () => {}, onActive: () => () => {} },
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  knowledgeTree: async () => {
    if (fx.fail) throw { code: "unreachable", message: "Mini cannot reach the portal right now." };
    return fx.trees.length > 1 ? fx.trees.shift() : fx.trees[0];
  },
}));
import { Knowledge } from "./sections/Knowledge";
import { normTree } from "./knowledge";

const entry = (path: string, updatedAt: number) => ({ path, title: path, kind: "note", share: "portal", state: "reviewed", author: "", updatedAt });
const tree = (entries: unknown[]) => normTree({ connected: true, path: "", folders: [], entries, stamp: { commit: "abc", syncedAt: Date.now() - 60_000 } });

const root = document.createElement("div");
beforeEach(() => { fx.fail = false; document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const refresh = () => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes("Refresh"));
  if (!b) throw new Error("Missing Refresh");
  return b;
};

it("says how many entries changed after Refresh, and where read access comes from", async () => {
  fx.trees = [tree([entry("org/a.md", 1), entry("org/b.md", 1)]), tree([entry("org/a.md", 2), entry("org/c.md", 1)])];
  await act(async () => { render(h(Knowledge, null), root); });
  await settle();
  expect(root.textContent).toContain("ACCESS files");
  expect(root.textContent).toContain("Last refresh from the repository");
  expect(root.textContent).not.toContain("Refreshed just now");
  await act(async () => { refresh().click(); });
  await settle();
  expect(root.textContent).toContain("Refreshed just now: 3 entries changed in this folder.");
});

it("says nothing about changes when the refresh fails", async () => {
  fx.trees = [tree([entry("org/a.md", 1)])];
  await act(async () => { render(h(Knowledge, null), root); });
  await settle();
  fx.fail = true;
  await act(async () => { refresh().click(); });
  await settle();
  expect(root.textContent).not.toContain("Refreshed just now");
});
