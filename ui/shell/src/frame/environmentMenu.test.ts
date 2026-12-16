// @vitest-environment happy-dom
// The Environment switcher and the remote-window badge (frame/EnvironmentMenu.tsx). The environments state is replaced by plain signals
// the tests set; the API is a stub so what the form and the menu asked for can be watched.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { Popover } from "@mini/kit";
import { act } from "preact/test-utils";
import type { EnvironmentView, LinkState } from "../api/client";

const state = vi.hoisted(() => ({
  switchEnvironment: vi.fn(),
  refreshEnvironments: vi.fn(async () => {}),
  setEnvironmentMenuOpen: vi.fn(),
  addEnvironment: vi.fn(),
  removeEnvironment: vi.fn(),
  askConfirm: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("../state/environments", async () => {
  const { signal, computed } = await import("@preact/signals");
  const environments = signal<unknown[]>([]);
  const currentEnv = signal<{ id: string; name: string; kind: string }>({ id: "local", name: "This Mac", kind: "local" });
  const available = signal(true);
  const current = computed(() => currentEnv.value);
  const currentLink = computed(() => (environments.value as EnvironmentView[]).find((e) => e.id === currentEnv.value.id)?.link ?? { state: "connected" });
  const labels: Record<string, string> = { connected: "connected", connecting: "connecting…", offline: "offline", revoked: "pair again", mismatch: "update needed", "port-in-use": "port in use" };
  const currentView = computed(() => (environments.value as EnvironmentView[]).find((e) => e.id === currentEnv.value.id && e.kind === "remote"));
  // Stands in for the real note (unit-tested in pages/relay/relayFlows.test.ts): the badge shows whatever it returns.
  const lastConnectedNote = (l: { state: string }, at: number | null | undefined) => (l.state !== "connected" && l.state !== "connecting" && typeof at === "number" ? `Last connected at ${at}.` : undefined);
  return {
    environments, current, currentLink, currentView, lastConnectedNote, environmentsAvailable: available,
    __currentEnv: currentEnv,
    linkLabel: (l: { state: string }) => labels[l.state],
    switchEnvironment: state.switchEnvironment,
    refreshEnvironments: state.refreshEnvironments,
    setEnvironmentMenuOpen: state.setEnvironmentMenuOpen,
  };
});
vi.mock("../api/client", () => ({ api: { addEnvironment: state.addEnvironment, removeEnvironment: state.removeEnvironment } }));
vi.mock("../state/store", () => ({ askConfirm: state.askConfirm, toast: state.toast }));

import { EnvironmentBadge, EnvironmentList } from "./EnvironmentMenu";
import * as envState from "../state/environments";
import { must } from "../testSupport";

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
const field = (label: string, scope: ParentNode = root) => [...scope.querySelectorAll("label")].find((l) => l.textContent === label)?.control as HTMLInputElement;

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

  test("Cancel retires the old Add request before the form redraws", async () => {
    state.addEnvironment.mockResolvedValue(remote("env_9", "Office"));
    mountList();
    await click(byText("+ Add environment…", root));
    await type(field("Name"), "Old choice");
    await type(field("Pairing link"), "mini://pair/old-fixture");
    const old = must(root.querySelector('form[aria-label="Add environment"]'), "Add form");
    const cancel = must(byText("Cancel", root), "Cancel button");
    await act(async () => {
      cancel.click();
      old.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(state.addEnvironment).not.toHaveBeenCalled();
    await click(byText("+ Add environment…", root));
    await type(field("Name"), "New choice");
    await type(field("Pairing link"), "mini://pair/new-fixture");
    await click(byText("Add", root));
    expect(state.addEnvironment).toHaveBeenCalledExactlyOnceWith("mini://pair/new-fixture", "New choice");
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

  test("the menu key and Shift+F10 on a remote row open its actions, so Remove is in reach from the keyboard", async () => {
    const press = (el: Element, init: KeyboardEventInit) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      act(() => { el.dispatchEvent(e); });
      return e;
    };
    const item = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith(name));
    const remove = () => buttons().find((b) => b.getAttribute("role") === "menuitem" && b.textContent === "Remove…");

    mountList();
    expect(press(must(item("Studio")), { key: "ContextMenu" }).defaultPrevented).toBe(true);
    expect(remove()?.disabled).toBe(false);
    await click(remove());
    expect(state.askConfirm).toHaveBeenCalledTimes(1);

    act(() => { render(null, root); });
    document.getElementById("mini-overlay-root")?.remove();
    mountList();
    press(must(item("Studio")), { key: "F10", shiftKey: true });
    expect(remove()).toBeTruthy();

    // This Mac has no actions, and F10 without Shift is not the menu key.
    act(() => { render(null, root); });
    document.getElementById("mini-overlay-root")?.remove();
    mountList();
    expect(press(must(item("This Mac")), { key: "ContextMenu" }).defaultPrevented).toBe(false);
    press(must(item("Studio")), { key: "F10" });
    expect(remove()).toBeUndefined();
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
  test("while the link is down, the badge says when the other computer was last reached (SYN-10)", () => {
    mock.environments.value = [LOCAL, { ...remote("env_1", "Studio", { state: "offline" }), lastConnectedAt: 1234 }];
    mock.__currentEnv.value = { id: "env_1", name: "Studio", kind: "remote" };
    mount(h(EnvironmentBadge, { rail: false }));
    expect(root.querySelector('[data-testid="environment-last-connected"]')?.textContent).toBe("Last connected at 1234.");
    act(() => { render(null, root); });
    mount(h(EnvironmentBadge, { rail: true }));
    // The rail has no room for it: it rides in the dot's tooltip.
    expect(root.querySelector('[data-testid="environment-last-connected"]')).toBeNull();
    expect(root.querySelector<HTMLElement>(".env-dot")?.title).toContain("Last connected at 1234.");
    act(() => { render(null, root); });
    mock.environments.value = [LOCAL, { ...remote("env_1", "Studio", { state: "connected" }), lastConnectedAt: 1234 }];
    mount(h(EnvironmentBadge, { rail: false }));
    expect(root.querySelector('[data-testid="environment-last-connected"]')).toBeNull();
  });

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
    // The 68px rail shows a state dot, red when the person has to act; the name, state and sentence ride in its name and tooltip.
    expect(root.querySelector(".sb-env")).toBeNull();
    const revoked = root.querySelector<HTMLElement>(".quiet-dot.env-dot") as HTMLElement;
    expect(revoked.dataset.state).toBe("revoked");
    expect(revoked.dataset.tone).toBe("needs");
    expect(revoked.getAttribute("role")).toBe("status");
    expect(revoked.textContent).toBe("");
    expect(revoked.title).toBe("Studio · pair again · Pair this Mini again to reconnect.");
    expect(revoked.getAttribute("aria-label")).toBe("Environment: Studio · pair again · Pair this Mini again to reconnect.");

    mock.environments.value = [LOCAL, remote("env_1", "Studio", { state: "connected" })];
    act(() => { render(null, root); });
    mount(h(EnvironmentBadge, { rail: true }));
    expect(must(root.querySelector<HTMLElement>(".env-dot")).dataset.tone).toBeUndefined();

    mock.environments.value = [LOCAL, remote("env_1", "Studio", { state: "mismatch", message: "Studio runs an older Mini." })];
    act(() => { render(null, root); });
    mount(h(EnvironmentBadge, { rail: false }));
    expect(root.textContent).toContain("Studio runs an older Mini.");
    expect(must(root.querySelector<HTMLElement>(".sb-env")).title).toBe("");
  });
});

describe("the add form inside the real menu Popover", () => {
  const key = (target: Element, k: string) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  const openForm = async (onClose = vi.fn()) => {
    mount(h(Popover, { x: 0, y: 0, onClose }, h(EnvironmentList, { onClose })));
    await click(byText("+ Add environment", document));
    return onClose;
  };

  test("Home, End and the arrows stay in the input instead of moving to a menu item", async () => {
    await openForm();
    const name = field("Name", document);
    name.focus();
    for (const k of ["Home", "End", "ArrowDown", "ArrowUp"]) {
      key(name, k);
      expect(document.activeElement).toBe(name);
    }
    const link = field("Pairing link", document);
    link.focus();
    key(link, "Home");
    expect(document.activeElement).toBe(link);
  });

  test("Escape in the form returns to the list and does not close the menu", async () => {
    const onClose = await openForm();
    key(field("Name", document), "Escape");
    expect(document.querySelector("form")).toBeNull();
    expect(byText("+ Add environment", document)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(byText("+ Add environment", document));
  });

  test("Tab steps from Name to Pairing link and back without closing the menu", async () => {
    const onClose = await openForm();
    const name = field("Name", document), link = field("Pairing link", document);
    name.focus();
    act(() => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(link);
    act(() => { link.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(name);
    expect(document.querySelector("form")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  test("Escape that ends an IME composition keeps the form, its text and the menu", async () => {
    const onClose = await openForm();
    const name = field("Name", document);
    await type(name, "にほ");
    act(() => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })); });
    expect(document.querySelector("form")).toBeTruthy();
    expect(field("Name", document).value).toBe("にほ");
    expect(onClose).not.toHaveBeenCalled();
  });

  test("Cancel returns to the list with focus on + Add environment…", async () => {
    await openForm();
    await click(byText("Cancel", document));
    expect(document.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(byText("+ Add environment", document));
  });

  test("two submits in the same tick add once", async () => {
    state.addEnvironment.mockReturnValue(new Promise(() => {}));
    mountList();
    await click(byText("+ Add environment…", root));
    await type(field("Name", document), "Office");
    await type(field("Pairing link", document), "mini://pair/abc");
    const form = root.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(state.addEnvironment).toHaveBeenCalledTimes(1);
  });

  test("a refresh failure after a successful add is not shown as an add error, and the form closes", async () => {
    state.addEnvironment.mockResolvedValue(undefined);
    mountList();
    await click(byText("+ Add environment…", root));
    await type(field("Name", document), "Office");
    await type(field("Pairing link", document), "mini://pair/abc");
    state.refreshEnvironments.mockRejectedValueOnce(new Error("offline"));
    await click(byText("Add", root.querySelector("form") as HTMLElement));
    expect(root.querySelector("form")).toBeNull();
    expect(root.textContent).not.toContain("Could not add");
  });

  test("a failed remove is reported with a toast, and a refresh failure after a remove is not", async () => {
    state.removeEnvironment.mockRejectedValueOnce(new Error("The server said no."));
    mountList();
    await click(byLabel("Actions for Studio"));
    await click(byText("Remove"));
    const ask = state.askConfirm.mock.calls[0]?.[0] as { run: () => Promise<void> };
    await act(async () => { await ask.run(); });
    expect(state.toast).toHaveBeenCalledWith("The server said no.", { icon: "warn" });
    state.toast.mockClear();
    state.removeEnvironment.mockResolvedValueOnce(undefined);
    state.refreshEnvironments.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await ask.run(); });
    expect(state.toast).not.toHaveBeenCalled();
  });
});
