// @vitest-environment happy-dom
// The Environment switcher and the remote-window badge (frame/EnvironmentMenu.tsx). The environments state is replaced by plain signals
// the tests set; the API is a stub so what the form and the menu asked for can be watched.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import type { EnvironmentView, LinkState } from "../api/client";

const state = vi.hoisted(() => ({
  switchEnvironment: vi.fn(),
  refreshEnvironments: vi.fn(async () => {}),
  setEnvironmentMenuOpen: vi.fn(),
  addEnvironment: vi.fn(),
  removeEnvironment: vi.fn(),
  askConfirm: vi.fn(),
}));

vi.mock("../state/environments", async () => {
  const { signal, computed } = await import("@preact/signals");
  const environments = signal<unknown[]>([]);
  const currentEnv = signal<{ id: string; name: string; kind: string }>({ id: "local", name: "This Mac", kind: "local" });
  const available = signal(true);
  const current = computed(() => currentEnv.value);
  const currentLink = computed(() => (environments.value as EnvironmentView[]).find((e) => e.id === currentEnv.value.id)?.link ?? { state: "connected" });
  const labels: Record<string, string> = { connected: "connected", connecting: "connecting…", offline: "offline", revoked: "pair again", mismatch: "update needed", "port-in-use": "port in use" };
  return {
    environments, current, currentLink, environmentsAvailable: available,
    __currentEnv: currentEnv,
    linkLabel: (l: { state: string }) => labels[l.state],
    switchEnvironment: state.switchEnvironment,
    refreshEnvironments: state.refreshEnvironments,
    setEnvironmentMenuOpen: state.setEnvironmentMenuOpen,
  };
});
vi.mock("../api/client", () => ({ api: { addEnvironment: state.addEnvironment, removeEnvironment: state.removeEnvironment } }));
vi.mock("../state/store", () => ({ askConfirm: state.askConfirm }));

import { EnvironmentBadge, EnvironmentList } from "./EnvironmentMenu";
import * as envState from "../state/environments";

const mock = envState as unknown as {
  environments: { value: EnvironmentView[] };
  environmentsAvailable: { value: boolean };
  __currentEnv: { value: { id: string; name: string; kind: string } };
};

const LOCAL: EnvironmentView = { id: "local", name: "This Mac", kind: "local", link: { state: "connected" } };
const remote = (id: string, name: string, link: LinkState = { state: "connected" }): EnvironmentView => ({ id, name, kind: "remote", link });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  root.id = "app";
  document.body.appendChild(root);
  mock.environmentsAvailable.value = true;
  mock.environments.value = [LOCAL, remote("env_1", "Studio", { state: "offline" })];
  mock.__currentEnv.value = { id: "local", name: "This Mac", kind: "local" };
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
});

const mount = (node: ComponentChildren) => { act(() => { render(node, root); }); };
const mountList = (onClose = vi.fn()) => { mount(h(EnvironmentList, { onClose })); return onClose; };
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")];
const byText = (text: string, scope: ParentNode = document) => buttons(scope).find((b) => b.textContent?.includes(text));
const byLabel = (label: string) => buttons(root).find((b) => b.getAttribute("aria-label") === label);
const click = async (el: Element | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const type = async (el: HTMLInputElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const field = (label: string) => [...root.querySelectorAll("label")].find((l) => l.textContent === label)?.control as HTMLInputElement;

describe("EnvironmentList", () => {
  test("the group is absent in a browser over Relay", () => {
    mock.environmentsAvailable.value = false;
    mountList();
    expect(root.innerHTML).toBe("");
    expect(state.setEnvironmentMenuOpen).not.toHaveBeenCalled();
    expect(state.refreshEnvironments).not.toHaveBeenCalled();
  });

  test("lists This Mac first, then remotes with their link labels, then Add environment…", () => {
    mock.environments.value = [LOCAL, remote("env_1", "Studio", { state: "offline" }), remote("env_2", "Lab", { state: "revoked" })];
    mountList();
    expect(root.querySelector("fieldset")?.getAttribute("aria-label")).toBe("Environment");
    const items = [...root.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent ?? "");
    expect(items).toHaveLength(4);
    expect(items[0]).toContain("This Mac");
    expect(items[1]).toContain("Studio");
    expect(items[1]).toContain("offline");
    expect(items[2]).toContain("Lab");
    expect(items[2]).toContain("pair again");
    expect(items[3]).toContain("+ Add environment…");
    expect(state.setEnvironmentMenuOpen).toHaveBeenCalledWith(true);
    expect(state.refreshEnvironments).toHaveBeenCalled();
  });

  test("the current environment is the checked radio", () => {
    mock.__currentEnv.value = { id: "env_1", name: "Studio", kind: "remote" };
    mountList();
    const items = [...root.querySelectorAll('[role="menuitem"]')];
    expect(items.filter((e) => e.getAttribute("aria-current") === "true").map((e) => e.textContent)).toEqual([expect.stringContaining("Studio")]);
  });

  test("choosing a remote calls switchEnvironment with its id", async () => {
    state.switchEnvironment.mockReturnValue(new Promise(() => {}));
    const onClose = mountList();
    await click(byText("Studio", root));
    expect(state.switchEnvironment).toHaveBeenCalledWith("env_1");
    expect(byText("switching…", root)?.disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  test("a failed switch shows the message and keeps the menu open", async () => {
    state.switchEnvironment.mockResolvedValue({ ok: false, code: "offline", message: "Studio is not reachable." });
    const onClose = mountList();
    await click(byText("Studio", root));
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Studio is not reachable.");
    expect(onClose).not.toHaveBeenCalled();
  });

  test("a superseded switch shows nothing", async () => {
    state.switchEnvironment.mockResolvedValue({ ok: false, code: "superseded", message: "" });
    const onClose = mountList();
    await click(byText("Studio", root));
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  test("Add rejects an empty name and an empty link without calling the API", async () => {
    mountList();
    await click(byText("+ Add environment…", root));
    expect(document.activeElement).toBe(field("Name"));
    await click(byText("Add", root));
    const alerts = [...root.querySelectorAll('[role="alert"]')].map((e) => e.textContent);
    expect(alerts).toEqual(["Enter a name.", "Enter the pairing link."]);
    await type(field("Name"), "   ");
    await type(field("Pairing link"), "mini://pair/abc");
    await click(byText("Add", root));
    expect(state.addEnvironment).not.toHaveBeenCalled();
  });

  test("Add shows the server's message on failure", async () => {
    state.addEnvironment.mockRejectedValue(Object.assign(new Error("That link has expired."), { code: "link_expired" }));
    mountList();
    await click(byText("+ Add environment…", root));
    await type(field("Name"), "  Office  ");
    await type(field("Pairing link"), "mini://pair/abc");
    await click(byText("Add", root));
    expect(state.addEnvironment).toHaveBeenCalledWith("mini://pair/abc", "Office");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("That link has expired.");
    expect(field("Name")).toBeTruthy();
  });

  test("Add refreshes the list and closes the form on success, and Cancel returns to the list", async () => {
    state.addEnvironment.mockResolvedValue(remote("env_9", "Office"));
    mountList();
    await click(byText("+ Add environment…", root));
    await click(byText("Cancel", root));
    expect(byText("+ Add environment…", root)).toBeTruthy();
    await click(byText("+ Add environment…", root));
    await type(field("Name"), "Office");
    await type(field("Pairing link"), "mini://pair/abc");
    await click(byText("Add", root));
    expect(state.refreshEnvironments).toHaveBeenCalledTimes(2);
    expect(byText("+ Add environment…", root)).toBeTruthy();
    expect(state.switchEnvironment).not.toHaveBeenCalled();
  });

  test("Remove asks first and is disabled for the current environment", async () => {
    mountList();
    await click(byLabel("Actions for Studio"));
    const remove = byText("Remove");
    expect(remove?.disabled).toBe(false);
    await click(remove);
    expect(state.removeEnvironment).not.toHaveBeenCalled();
    expect(state.askConfirm).toHaveBeenCalledTimes(1);
    const ask = state.askConfirm.mock.calls[0]?.[0] as { body: string; confirm: string; run: () => Promise<void> };
    expect(ask.body).toBe("Remove Studio? This Mini will need to be paired again to reconnect.");
    expect(ask.confirm).toBe("Remove");
    state.removeEnvironment.mockResolvedValue(undefined);
    await act(async () => { await ask.run(); });
    expect(state.removeEnvironment).toHaveBeenCalledWith("env_1");
    expect(state.refreshEnvironments).toHaveBeenCalledTimes(2);

    act(() => { render(null, root); });
    document.getElementById("mini-overlay-root")?.remove();
    mock.__currentEnv.value = { id: "env_1", name: "Studio", kind: "remote" };
    mountList();
    await click(byLabel("Actions for Studio"));
    expect(byText("Remove")?.disabled).toBe(true);
  });

  test("an environment name with markup is rendered as text", async () => {
    const evil = '<img src=x onerror="alert(1)"><b>Mallory</b>';
    mock.environments.value = [LOCAL, remote("env_1", evil)];
    state.switchEnvironment.mockResolvedValue({ ok: false, code: "failed", message: "<script>alert(2)</script>" });
    mountList();
    await click(byText("Mallory", root));
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("b")).toBeNull();
    expect(root.querySelector("script")).toBeNull();
    expect(root.textContent).toContain(evil);
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("<script>alert(2)</script>");
    act(() => { render(null, root); });
    mock.__currentEnv.value = { id: "env_1", name: evil, kind: "remote" };
    mount(h(EnvironmentBadge, { rail: false }));
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain(evil);
  });
});

describe("EnvironmentBadge", () => {
  test("the badge renders nothing for local", () => {
    mount(h(EnvironmentBadge, { rail: false }));
    expect(root.innerHTML).toBe("");
  });

  test("the badge shows the name and state, and the re-pair line when revoked", () => {
    mock.environments.value = [LOCAL, remote("env_1", "Studio", { state: "offline" })];
    mock.__currentEnv.value = { id: "env_1", name: "Studio", kind: "remote" };
    mount(h(EnvironmentBadge, { rail: false }));
    const badge = root.querySelector<HTMLElement>(".sb-env") as HTMLElement;
    expect(badge.dataset.state).toBe("offline");
    expect(badge.textContent).toBe("Studiooffline");

    mock.environments.value = [LOCAL, remote("env_1", "Studio", { state: "revoked" })];
    act(() => { render(null, root); });
    mount(h(EnvironmentBadge, { rail: true }));
    const revoked = root.querySelector<HTMLElement>(".sb-env") as HTMLElement;
    expect(revoked.dataset.state).toBe("revoked");
    expect(revoked.classList.contains("rail")).toBe(true);
    expect(revoked.textContent).toContain("pair again");
    expect(revoked.textContent).toContain("Pair this Mini again to reconnect.");

    mock.environments.value = [LOCAL, remote("env_1", "Studio", { state: "mismatch", message: "Studio runs an older Mini." })];
    act(() => { render(null, root); });
    mount(h(EnvironmentBadge, { rail: false }));
    expect(root.textContent).toContain("Studio runs an older Mini.");
  });
});
