// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Template } from "./types";

const fixture = vi.hoisted(() => ({
  actor: "usr_first",
  account: "account-first",
  workspace: "account-first/ws_one",
  kv: new Map<string, unknown>(),
  get: vi.fn(), create: vi.fn(), check: vi.fn(), close: vi.fn(), confirm: vi.fn(), legacy: vi.fn(),
}));
vi.mock("./session", () => ({ useSession: () => ({
  org: { id: "org_one" }, me: { user: { id: fixture.actor } },
}) }));
vi.mock("./host", async original => ({
  ...(await original<typeof import("./host")>()),
  mini: {
    get context() { return { workspace: fixture.workspace }; },
    kv: {
      get: async (key: string, workspace?: string) => fixture.get(key, workspace),
      compareExchange: async (key: string, before: unknown, after: unknown) => {
        if (fixture.kv.get(key) !== before) return false;
        if (after === undefined) fixture.kv.delete(key);
        else fixture.kv.set(key, after);
        return true;
      },
    },
  },
}));
vi.mock("./portal", async original => ({
  ...(await original<typeof import("./portal")>()),
  getAccount: () => fixture.account, createReviewedTemplate: fixture.create,
  readTemplateCreation: fixture.check, closeTemplateCreation: fixture.close, createTemplate: fixture.legacy,
}));
vi.mock("./kitx", async original => ({ ...(await original<typeof import("./kitx")>()), confirmDialog: fixture.confirm }));
const { TemplateEditor } = await import("./sections/Catalog");
const root = document.createElement("div");
const refresh = vi.fn(async () => {});
const opened = vi.fn();
const draft = { packageId: "dev.fixture.notes", required: false };
const created = { id: "tpl_created", orgId: "org_one", scopeKind: "workspace", scopeId: "ws_one", name: "Project defaults", updatedAt: 123, items: [draft] } satisfies Template;
const neighbor = { ...created, id: "tpl_neighbor", items: [] };
const renderEditor = async (target = "ws_one", existing?: Template, onCreated = opened, location = root) => {
  document.body.append(location);
  await act(() => render(h(TemplateEditor, {
    target, targetName: "Project", existing,
    catalog: [{ id: draft.packageId, name: "Notes" }], onSaved: refresh, onCreated,
  }), location));
};
const button = (label: string, location = root) =>
  [...location.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label)!;
const click = (label: string, location = root) => act(() => { expect(button(label, location)).toBeTruthy(); button(label, location).click(); });
const addDraft = async (location = root) => {
  const input = location.querySelector("select")!;
  await vi.waitFor(() => expect(input.disabled).toBe(false));
  await act(() => { input.value = draft.packageId; input.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(button("Add", location).disabled).toBe(false));
  await click("Add", location);
  await vi.waitFor(() => expect(button("Save template", location).disabled).toBe(false));
};
beforeEach(() => { fixture.get.mockReset().mockImplementation(async (key: string) => fixture.kv.get(key)); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove(); fixture.kv.clear(); vi.clearAllMocks();
  fixture.create.mockReset(); fixture.check.mockReset(); fixture.close.mockReset(); fixture.confirm.mockReset();
  fixture.workspace = "account-first/ws_one";
});

it.each([undefined, "12345678-1234-4123-8123-123456789abc"])("retries a temporarily unreadable private template check without writing (%s)", async saved => {
  let finish!: (value: string | undefined) => void;
  const held = new Promise<string | undefined>(resolve => { finish = resolve; });
  fixture.get.mockRejectedValueOnce(new Error("Temporary private storage outage")).mockReturnValueOnce(held);
  try {
    await renderEditor();
    const retry = await vi.waitFor(() => {
      const current = button("Retry saved template check");
      expect(current).toBeDefined();
      return current;
    });
    expect(button("Save template").disabled).toBe(true);
    await act(() => { retry.click(); retry.click(); });
    expect(fixture.get).toHaveBeenCalledTimes(2);
    expect(fixture.get.mock.calls[1]).toEqual(fixture.get.mock.calls[0]);
    expect(button("Save template").disabled).toBe(true);
    await act(async () => { finish(saved); await held; });
    if (saved) {
      await vi.waitFor(() => expect(button("Check template creation")).toBeDefined());
      expect(button("Save template").disabled).toBe(true);
    } else {
      await addDraft();
      expect(button("Save template").disabled).toBe(false);
    }
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.check).not.toHaveBeenCalled();
    expect(fixture.close).not.toHaveBeenCalled();
    expect(fixture.legacy).not.toHaveBeenCalled();
    expect(fixture.kv.size).toBe(0);
    await act(() => retry.click());
    expect(fixture.get).toHaveBeenCalledTimes(2);
  } finally { finish(saved); }
});

it("recovers the exact creation through a same-name arrival and editor reopen without another post", async () => {
  await renderEditor();
  fixture.create.mockRejectedValueOnce(new Error("Reply was lost"));
  await addDraft();
  await click("Save template");
  await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(1));
  const scope = fixture.create.mock.calls[0][0];
  expect(fixture.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    account: fixture.account, actor: fixture.actor, org: "org_one", scopeKind: "workspace", scopeId: "ws_one",
  }), { name: "Project defaults", items: [draft] });
  expect([...fixture.kv.values()]).toEqual([scope.operation]);
  expect(root.textContent).toContain("App settings for new members");
  await renderEditor("ws_one", neighbor);
  expect(button("Save template").disabled).toBe(true);
  expect(button("Check template creation")).toBeTruthy();
  await act(() => render(null, root));
  await renderEditor("ws_one", neighbor);
  expect(fixture.create).toHaveBeenCalledTimes(1);
  fixture.check.mockResolvedValueOnce({ state: "recorded", templateId: created.id, createdAt: created.updatedAt });
  await vi.waitFor(() => expect(button("Check template creation")?.disabled).toBe(false));
  await click("Check template creation");
  expect(fixture.check).toHaveBeenCalledExactlyOnceWith(scope);
  await vi.waitFor(() => expect(opened).toHaveBeenCalledExactlyOnceWith(created.id));
  expect(opened).not.toHaveBeenCalledWith(neighbor.id);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(fixture.create).toHaveBeenCalledTimes(1);
  expect(fixture.legacy).not.toHaveBeenCalled();
  expect(button("Delete").disabled).toBe(true);
  await renderEditor("ws_one", created);
  await vi.waitFor(() => expect(button("Delete")?.disabled).toBe(false));
});

it("won't publish a second template if two views submit the same target at once", async () => {
  const second = document.createElement("div");
  fixture.create.mockRejectedValue(new Error("Reply was lost"));
  try {
    await renderEditor();
    await renderEditor("ws_one", undefined, opened, second);
    await addDraft();
    await addDraft(second);
    await act(() => { button("Save template").click(); button("Save template", second).click(); });
    await vi.waitFor(() => expect(button("Check template creation", second)).toBeTruthy());
    expect(fixture.create).toHaveBeenCalledTimes(1);
    expect(fixture.legacy).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, second));
    second.remove();
  }
});

it("opens neither the old receipt nor its draft when the target changes during Check", async () => {
  await renderEditor();
  await addDraft();
  fixture.create.mockRejectedValueOnce(new Error("Reply was lost"));
  await click("Save template");
  await vi.waitFor(() => expect(button("Check template creation")).toBeTruthy());
  let finish!: (value: { state: "recorded"; templateId: string; createdAt: number }) => void;
  fixture.check.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click("Check template creation");
  await vi.waitFor(() => expect(fixture.check).toHaveBeenCalledTimes(1));
  await renderEditor("ws_two");
  await act(() => finish({ state: "recorded", templateId: created.id, createdAt: created.updatedAt }));
  expect(button("Check template creation")).toBeUndefined();
  expect(root.textContent).not.toContain("App settings for new members");
  expect(opened).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  expect(fixture.create).toHaveBeenCalledTimes(1);
});

it("closes an unrecorded save explicitly and recovers a lost close response without repeating it", async () => {
  await renderEditor();
  await addDraft();
  fixture.create.mockRejectedValueOnce(new Error("Reply was lost"));
  await click("Save template");
  await vi.waitFor(() => expect(button("Check template creation")?.disabled).toBe(false));
  const scope = fixture.create.mock.calls[0][0];
  fixture.check.mockResolvedValueOnce({ state: "not_recorded" });
  await click("Check template creation");
  await vi.waitFor(() => expect(button("Close unconfirmed save")?.disabled).toBe(false));
  fixture.confirm.mockResolvedValueOnce(false);
  await click("Close unconfirmed save");
  expect(fixture.close).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(button("Close unconfirmed save")?.disabled).toBe(false));
  fixture.confirm.mockResolvedValueOnce(true);
  fixture.close.mockRejectedValueOnce(new Error("Close reply was lost"));
  await click("Close unconfirmed save");
  await vi.waitFor(() => expect(button("Check template creation")?.disabled).toBe(false));
  expect(button("Close unconfirmed save")).toBeUndefined();
  expect(fixture.close).toHaveBeenCalledExactlyOnceWith(scope);
  expect(button("Save template").disabled).toBe(true);
  fixture.check.mockResolvedValueOnce({ state: "closed" });
  await click("Check template creation");
  await vi.waitFor(() => expect(button("Continue editing")?.disabled).toBe(false));
  await click("Continue editing");
  await vi.waitFor(() => expect(button("Save template").disabled).toBe(false));
  expect(root.textContent).toContain("App settings for new members");
  expect(fixture.kv.size).toBe(0);
  expect(fixture.check.mock.calls).toEqual([[scope], [scope]]);
  expect(fixture.close).toHaveBeenCalledTimes(1);
  expect(fixture.create).toHaveBeenCalledTimes(1);
  expect(fixture.legacy).not.toHaveBeenCalled();
});
