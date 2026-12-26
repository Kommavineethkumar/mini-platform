// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { current } from "../../state/environments";
import type { MiniEnvironment } from "../../state/mini";
import { contexts } from "../../state/store";
import { Workspaces } from "./Workspaces";

const binding = vi.hoisted(() => ({
  target: { id: "local", name: "This computer", kind: "local" } as MiniEnvironment,
}));

vi.mock("../../state/environments", async (orig) => {
  const m = await orig<typeof import("../../state/environments")>();
  return { ...m, current: { get value() { return binding.target; } } };
});

const rows = [
  { id: "local:one", name: "Drafts", folder: "/fixture/drafts" },
  { id: "local:two", name: "Review" },
];

describe("Settings workspaces location", () => {
  let host: HTMLDivElement;
  const fetch = vi.fn();
  const mount = () => act(() => {
    render(h(Workspaces, { openApp: vi.fn(), navigate: vi.fn(), toast: vi.fn() }), host);
  });
  const listTitle = () => host.querySelector('[data-setting="local-workspaces"] h3')?.textContent;
  const row = (id: string) => {
    const el = host.querySelector(`[data-setting="workspace-${id}"]`);
    if (!el) throw new Error(`Missing workspace ${id}`);
    return el;
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    binding.target = { id: "local", name: "This computer", kind: "local" };
    contexts.value = { local: rows, accounts: [], active: { workspace: "local:one" } };
    fetch.mockReset();
    vi.stubGlobal("fetch", fetch);
  });
  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    contexts.value = null;
    vi.unstubAllGlobals();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the current local host caption and exact row controls", () => {
    expect(current.value.kind).toBe("local");
    mount();
    expect(host.textContent).toContain("Your own workspaces. They never leave this computer.");
    expect(listTitle()).toBe("On this computer");
    expect(row("local:one").textContent).toContain("Open");
    expect(row("local:two").querySelector("button")?.textContent).toBe("Open");
  });

  it("names the paired computer that actually owns the listed workspaces", () => {
    binding.target = { id: "fixture-studio", name: "Studio <Workstation>", kind: "remote" };
    mount();
    expect(row("local:one").textContent).toContain("/fixture/drafts");
    expect(row("local:two").querySelector("button")?.textContent).toBe("Open");
    expect(listTitle()).toBe("On Studio <Workstation>");
    expect(host.textContent).toContain("Your own workspaces on Studio <Workstation>.");
    expect(host.textContent).not.toContain("They never leave this computer");
    expect(host.querySelector("workstation")).toBeNull();
  });

  it("names the bound remote even before its workspace list arrives", () => {
    binding.target = { id: "fixture-studio", name: "Studio", kind: "remote" };
    contexts.value = null;
    mount();
    expect(listTitle()).toBeUndefined();
    expect(host.textContent).toContain("Your own workspaces on Studio.");
    expect(host.textContent).not.toContain("They never leave this computer");
  });

  it("uses a remote computer fallback when the bound window has no device label", () => {
    binding.target = { id: "fixture-unnamed", name: "  ", kind: "remote" };
    mount();
    expect(listTitle()).toBe("On the remote computer");
    expect(host.textContent).toContain("Your own workspaces on the remote computer.");
  });
});
