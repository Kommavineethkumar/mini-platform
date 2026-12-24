// @vitest-environment happy-dom
// An organisation's mark in the workspace menu: its logo, its colour where it has no logo, or the plain icon.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { contexts } from "../../state/store";
import { WorkspaceMenu } from "./WorkspaceMenu";

const org = (id: string, name: string, look: object) => ({ id, name, role: "member", ...look, workspaces: [{ id: `acct/${id}`, name: `${name} work`, role: "member", projects: [] }] });
const tree = () => ({
  local: [{ id: "local:ws_1", name: "Personal" }],
  accounts: [{ id: "acct", portalUrl: "https://mini.test", user: { id: "u", email: "ana@mini.test", name: "Ana" }, orgs: [
    org("o1", "Acme", { color: "#2c9f6b", logoSvg: "<svg/>" }), org("o2", "Birch", { color: "#c2477d" }), org("o3", "Plain", {}),
  ] }],
  active: { workspace: "local:ws_1" },
});
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, contexts: async () => tree() } };
});

let root: HTMLElement;
beforeEach(() => { contexts.value = tree() as never; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; });
const markOf = (name: string) => [...document.querySelectorAll("b")].find((b) => b.textContent === name)?.previousElementSibling as HTMLElement | null | undefined;

describe("the organisation's mark", () => {
  it("is the logo as a picture, else its colour, else the icon, and is never read out", () => {
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} }), root));
    const logo = markOf("Acme");
    expect(logo?.tagName).toBe("IMG");
    expect(logo?.getAttribute("src")).toBe("data:image/svg+xml;utf8,%3Csvg%2F%3E");
    expect(logo?.getAttribute("alt")).toBe("");
    expect(markOf("Birch")?.className).toBe("team-mark");
    expect(markOf("Birch")?.getAttribute("aria-hidden")).toBe("true");
    expect(markOf("Plain")?.className).not.toBe("team-mark");
  });

  it("falls back to the colour when the logo cannot be drawn", () => {
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} }), root));
    act(() => { markOf("Acme")?.dispatchEvent(new Event("error")); });
    expect(markOf("Acme")?.tagName).toBe("SPAN");
  });
});
