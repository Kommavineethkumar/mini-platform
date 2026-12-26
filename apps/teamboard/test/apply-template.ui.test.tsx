// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ChooseTemplateCard, TemplatePicker } from "../src/Templates";
const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};


const { toast, toastError } = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { ui: { toast, toastError } } }));

it.each(["cancel", "confirm", "change scope", "switch board"] as const)("keeps the current template move decision when you %s", async action => {
  const blocked = { detail: { reason: "columns_in_use", boards: [
    { board: "Review board", column: "Doing", tasks: 2, firstColumn: "Ready" },
  ] } };
  const applyTemplate = vi.fn().mockRejectedValueOnce(blocked).mockImplementation(async (template, { level, workspaceId, projectId }) => ({
    applied: { template, level, scopeId: level === "project" ? projectId : workspaceId },
  }));
  const api = { applyTemplate, templates: async () => [{ id: "fixture", name: "Review", columns: [], fields: [], builtin: true }] };
  const board = { workspaceId: "fixture-ws", projectId: "fixture-project", project: { id: "fixture-project", name: "Review board" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: true, org: false } };
  const applied = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const requiredButton = (label: string) => {
    const item = button(label);
    if (!item) throw new Error(`Missing ${label}`);
    return item;
  };
  const show = (target = board) => render(<TemplatePicker api={api as never} board={target as never} can={can} onApplied={applied} />, root);
  try {
    await act(() => show());
    await vi.waitFor(() => expect(button("Use this template")).toBeDefined());
    await act(() => requiredButton("Use this template").click());
    await vi.waitFor(() => expect(button("Move tasks and apply")).toBeDefined());
    expect(applyTemplate).toHaveBeenCalledExactlyOnceWith("fixture", {
      level: "project", workspaceId: "fixture-ws", projectId: "fixture-project", moveTasks: false, resetBelow: undefined,
    });
    const confirm = requiredButton("Move tasks and apply");
    if (action === "switch board") await act(() => show({ ...board, projectId: "other-project" }));
    await act(async () => {
      if (action === "cancel") requiredButton("Cancel").click();
      if (action === "change scope") {
        const select = root.querySelector("select");
        if (!select) throw new Error("Missing target scope");
        select.value = "workspace";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      confirm.click();
      confirm.click();
    });
    if (action === "confirm") {
      expect(applyTemplate).toHaveBeenCalledTimes(2);
      expect(applyTemplate).toHaveBeenLastCalledWith("fixture", {
        level: "project", workspaceId: "fixture-ws", projectId: "fixture-project", moveTasks: true, resetBelow: undefined,
      });
      expect(applied).toHaveBeenCalledTimes(1);
    } else {
      expect(applyTemplate).toHaveBeenCalledTimes(1);
      expect(applied).not.toHaveBeenCalled();
      expect(button("Move tasks and apply")).toBeUndefined();
      if (action === "switch board") {
        await act(async () => requiredButton("Use this template").click());
        expect(applyTemplate).toHaveBeenCalledTimes(2);
        expect(applyTemplate).toHaveBeenLastCalledWith("fixture", expect.objectContaining({ projectId: "other-project", moveTasks: false }));
      }
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["already visible", "still loading"] as const)("never offers the previous Portal’s templates when they were %s", async previous => {
  const root = document.body.appendChild(document.createElement("div"));
  const template = (id: string, name: string) => ({ id, name, columns: [], fields: [], builtin: false });
  const old = [template("old", "Previous organisation")];
  const fresh = [template("fresh", "Current organisation")];
  let finishOld!: (items: typeof old) => void;
  let finishFresh!: (items: typeof fresh) => void;
  const oldRead = new Promise<typeof old>(resolve => { finishOld = resolve; });
  const freshRead = new Promise<typeof fresh>(resolve => { finishFresh = resolve; });
  const prior = { applyTemplate: vi.fn().mockResolvedValue({}), templates: () => oldRead };
  const current = { applyTemplate: vi.fn().mockResolvedValue({ applied: { template: "fresh", level: "project", scopeId: "same-project" } }), templates: () => freshRead };
  const board = { workspaceId: "same-workspace", projectId: "same-project", project: { id: "same-project", name: "Board" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: false, org: false } };
  const show = (api: typeof prior) => act(() => render(<TemplatePicker api={api as never} board={board as never} can={can} onApplied={vi.fn()} />, root));
  const tile = () => [...root.querySelectorAll("button")].find(button => button.textContent === "Use this template");
  try {
    await show(prior);
    if (previous === "already visible") {
      await act(async () => { finishOld(old); await oldRead; });
      expect(root.textContent).toContain("Previous organisation");
    }
    await show(current);
    expect(root.textContent).not.toContain("Previous organisation");
    expect(tile()).toBeUndefined();
    await act(async () => { finishFresh(fresh); await freshRead; });
    await act(async () => { finishOld(old); await oldRead; });
    expect(root.textContent).not.toContain("Previous organisation");
    expect(root.textContent).toContain("Current organisation");
    await act(() => tile()?.click());
    expect(prior.applyTemplate).not.toHaveBeenCalled();
    expect(current.applyTemplate).toHaveBeenCalledExactlyOnceWith("fresh", expect.objectContaining({ projectId: "same-project", moveTasks: false }));
  } finally {
    finishOld(old); finishFresh(fresh);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["refused", "closed", "changed board"] as const)("keeps an onboarding default submission scoped after it is %s", async outcome => {
  toastError.mockClear();
  let settle!: (value: object) => void;
  let refuse!: (error: Error) => void;
  const held = new Promise<object>((resolve, reject) => { settle = resolve; refuse = reject; });
  const putConfig = vi.fn().mockReturnValueOnce(held).mockResolvedValue({});
  const api = { putConfig };
  const board = { workspaceId: "ws", projectId: "one", project: { id: "one", name: "First" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: false, org: false } };
  const done = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (projectId = "one") => render(<ChooseTemplateCard api={api as never} board={{ ...board, projectId } as never} can={can} onDone={done} />, root);
  const keep = () => {
    const button = [...root.querySelectorAll("button")].find(b => b.textContent === "Keep the simple default");
    if (!button) throw new Error("Missing onboarding default button");
    return button;
  };
  try {
    await act(() => show());
    await act(() => { const button = keep(); button.click(); button.click(); });
    expect(putConfig).toHaveBeenCalledExactlyOnceWith({ level: "project", workspaceId: "ws", projectId: "one" }, { onboarded: true });
    expect(keep().disabled).toBe(true);
    if (outcome === "refused") {
      await act(async () => { refuse(new Error("No save")); await held.catch(() => {}); });
      expect(toastError).toHaveBeenCalledTimes(1);
      expect(keep().disabled).toBe(false);
    } else {
      await act(() => outcome === "closed" ? render(null, root) : show("two"));
      await act(async () => { settle({}); await held; });
      expect(toastError).not.toHaveBeenCalled();
    }
    expect(done).not.toHaveBeenCalled();
    const next = outcome === "refused" ? "one" : "two";
    await act(() => show(next));
    await act(async () => { keep().click(); });
    expect(putConfig).toHaveBeenCalledTimes(2);
    expect(putConfig).toHaveBeenLastCalledWith({ level: "project", workspaceId: "ws", projectId: next }, { onboarded: true });
    expect(done).toHaveBeenCalledTimes(1);
  } finally {
    settle({});
    await act(() => render(null, root));
    root.remove();
  }
});

it("retires an organisation template move when only project access remains", async () => {
  const blocked = { detail: { reason: "columns_in_use", boards: [
    { board: "Review board", column: "Doing", tasks: 2, firstColumn: "Ready" },
  ] } };
  const applyTemplate = vi.fn().mockRejectedValueOnce(blocked).mockImplementation(async (template, { level, workspaceId, projectId }) => ({
    applied: { template, level, scopeId: level === "project" ? projectId : workspaceId },
  }));
  const api = { applyTemplate, templates: async () => [{ id: "fixture", name: "Review", columns: [], fields: [], builtin: true }] };
  const board = { workspaceId: "fixture-ws", projectId: "fixture-project", project: { id: "fixture-project", name: "Review board" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: false, org: true } };
  const applied = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (org: boolean) => act(() => render(<TemplatePicker api={api as never} board={board as never}
    can={{ ...can, levels: { ...can.levels, org } }} onApplied={applied} />, root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const required = (label: string) => {
    const b = button(label);
    if (!b) throw new Error(`Missing ${label}`);
    return b;
  };
  try {
    await show(true);
    await vi.waitFor(() => expect(button("Use this template")).toBeDefined());
    const scope = root.querySelector("select");
    if (!scope) throw new Error("Missing target scope");
    const choose = (value: string) => act(() => { scope.value = value; scope.dispatchEvent(new Event("change", { bubbles: true })); });
    await choose("org");
    await act(() => required("Use this template").click());
    await vi.waitFor(() => expect(button("Move tasks and apply")).toBeDefined());
    const confirm = required("Move tasks and apply");
    expect(applyTemplate).toHaveBeenCalledExactlyOnceWith("fixture", expect.objectContaining({ level: "org", moveTasks: false }));

    await show(false);
    await act(() => { confirm.click(); required("Use this template").click(); });
    expect(applyTemplate).toHaveBeenCalledTimes(1);
    expect(applied).not.toHaveBeenCalled();
    expect(button("Move tasks and apply")).toBeUndefined();
    expect(required("Use this template").disabled).toBe(true);
    expect(scope.value).toBe("");

    await choose("project");
    await act(() => required("Use this template").click());
    expect(applyTemplate).toHaveBeenCalledTimes(2);
    expect(applyTemplate).toHaveBeenLastCalledWith("fixture", expect.objectContaining({ level: "project", projectId: "fixture-project", moveTasks: false }));
    expect(applied).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  { name: "Shipped workflow", source: { builtin: true }, badge: "Built-in" },
  { name: "Teammate’s review flow", source: { builtin: false, createdBy: "fixture-teammate" }, badge: "Organisation template" },
  { name: "Older workflow", source: {}, badge: undefined },
  { name: "Unclassified workflow", source: { builtin: "false" }, badge: undefined },
])("labels only the confirmed source of a board template: $name", async ({ name, source, badge }) => {
  const item = { id: "fixture", name, columns: [], fields: [], cardFields: [], ...source };
  const templates = vi.fn(async () => [item]);
  const applyTemplate = vi.fn(), saveTemplate = vi.fn(), applied = vi.fn();
  const api = { templates, applyTemplate, saveTemplate };
  const board = { template: item.id, workspaceId: "fixture-ws", projectId: "fixture-project", project: { id: "fixture-project", name: "Review board" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: true, org: false } };
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<TemplatePicker api={api as never} board={board as never} can={can} onApplied={applied} />, root));
    const header = await vi.waitFor(() => must(root.querySelector(".tpl.sel .tpl-head"), "the selected template"));
    expect(header.querySelector("b")?.textContent).toBe(name);
    if (badge) expect(header.textContent).toContain(badge);
    else expect(header.textContent).toBe(name);
    expect(header.textContent).not.toContain("Yours");
    expect(header.textContent).not.toContain("fixture-teammate");
    expect(templates).toHaveBeenCalledTimes(1);
    expect(applyTemplate).not.toHaveBeenCalled();
    expect(saveTemplate).not.toHaveBeenCalled();
    expect(applied).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("recovers a failed template list in the open setup without applying anything", async () => {
  const templates = vi.fn().mockRejectedValueOnce(new Error("Templates temporarily unavailable"))
    .mockResolvedValue([{ id: "restored", name: "Sprint planning", columns: [], fields: [], builtin: true }]);
  const applyTemplate = vi.fn().mockResolvedValue({ applied: { template: "restored", level: "workspace", scopeId: "fixture-ws" } });
  const api = { templates, applyTemplate };
  const board = { workspaceId: "fixture-ws", projectId: "fixture-project", project: { id: "fixture-project", name: "Board" } };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: true, org: false } };
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  try {
    await act(() => render(<TemplatePicker api={api as never} board={board as never} can={can} onApplied={vi.fn()} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Templates temporarily unavailable"));
    const scope = must(root.querySelector("select"), "scope select");
    await act(() => {
      scope.value = "workspace";
      scope.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const retry = button("Retry templates");
    expect(retry).toBeDefined();
    const retryButton = must(retry, "Retry templates button");
    await act(() => { retryButton.click(); retryButton.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Sprint planning"));
    expect(root.textContent).not.toContain("Templates temporarily unavailable");
    expect(templates).toHaveBeenCalledTimes(2);
    expect(applyTemplate).not.toHaveBeenCalled();
    await act(() => button("Use this template")?.click());
    expect(applyTemplate).toHaveBeenCalledExactlyOnceWith("restored", expect.objectContaining({ level: "workspace", moveTasks: false }));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  { kind: "missing", level: "project", scopeId: "fixture-project" },
  { kind: "preview only", level: "project", scopeId: "fixture-project" },
  { kind: "confirmed", level: "project", scopeId: "fixture-project" },
  { kind: "confirmed", level: "workspace", scopeId: "fixture-ws" },
  { kind: "confirmed", level: "org", scopeId: "fixture-org" },
] as const)("checks the exact shared template apply result: $kind at $level", async ({ kind, level, scopeId }) => {
  toast.mockClear();
  const data = { template: "fixture", level, scopeId };
  const receipt = kind === "missing" ? {} : kind === "preview only" ? { dryRun: true, ...data, moves: [] } : { applied: data };
  const applyTemplate = vi.fn().mockResolvedValue(receipt);
  const api = { applyTemplate, templates: async () => [{ id: "fixture", name: "Release review", columns: [], fields: [], builtin: true }] };
  const board = { orgId: "fixture-org", workspaceId: "fixture-ws", projectId: "fixture-project", project: { id: "fixture-project", name: "Release" } };
  const can = { write: true, columns: true, delete: false, levels: { project: level === "project", workspace: level === "workspace", org: level === "org" } };
  const applied = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<TemplatePicker api={api as never} board={board as never} can={can} onApplied={applied} />, root));
    const button = await vi.waitFor(() => {
      const control = [...root.querySelectorAll("button")].find(button => button.textContent === "Use this template");
      if (!control) throw new Error("Expected the template control");
      return control;
    });
    await act(async () => { button.click(); button.click(); });
    expect(applyTemplate).toHaveBeenCalledExactlyOnceWith("fixture", expect.objectContaining({ level, moveTasks: false }));
    if (kind === "confirmed") {
      expect(toast).toHaveBeenCalledExactlyOnceWith("Template applied");
      expect(applied).toHaveBeenCalledOnce();
    } else {
      expect.soft(toast).not.toHaveBeenCalled();
      expect.soft(applied).not.toHaveBeenCalled();
      expect.soft(root.textContent).toContain("Check the board settings before applying it again.");
      expect(button.disabled).toBe(false);
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("names the template on each button, and says in words which one is in use", async () => {
  const templates = [{ id: "a", name: "Launch", columns: [], fields: [], builtin: true }, { id: "b", name: "Bugs", columns: [], fields: [], builtin: true }];
  const board = { workspaceId: "ws", projectId: "prj", project: { id: "prj", name: "Board" }, template: "b" };
  const can = { write: true, columns: true, delete: false, levels: { project: true, workspace: true, org: false } };
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<TemplatePicker api={{ templates: async () => templates } as never} board={board as never} can={can} onApplied={() => {}} />, root));
    await vi.waitFor(() => expect(root.querySelectorAll(".tpl")).toHaveLength(2));
    expect([...root.querySelectorAll(".tpl button")].map(b => b.getAttribute("aria-label"))).toEqual(["Use this template Launch", "Use this template Bugs, in use now"]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
