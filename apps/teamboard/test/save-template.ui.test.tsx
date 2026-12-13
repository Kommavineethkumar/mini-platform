// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { SaveTemplateDialog } from "../src/Templates";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};

vi.mock("@mini/sdk", () => ({ mini: { ui: { toast: vi.fn() } } }));
const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("saves the finished organisation template once and keeps it on refusal", async () => {
  let refuse!: (error: Error) => void;
  const held = new Promise<never>((_, reject) => { refuse = reject; });
  const saveTemplate = vi.fn().mockReturnValueOnce(held).mockResolvedValue({ id:"fixture-template", name:"Design review" });
  const onClose = vi.fn();
  document.body.append(root);
  await act(() => { render(<SaveTemplateDialog api={{ saveTemplate } as never}
    board={{ workspaceId: "fixture-ws", projectId: "fixture-p" } as never} onClose={onClose} />, root); });
  const name = need(document.querySelector<HTMLInputElement>("#tpl-name"), "name");
  const desc = need(document.querySelector<HTMLInputElement>("#tpl-desc"), "desc");
  const button = (label: string) => need([...document.querySelectorAll("button")].find(b => b.textContent === label), "button");
  const type = (el: HTMLInputElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const enter = (init: KeyboardEventInit = {}) => name.dispatchEvent(new KeyboardEvent("keydown",
    { key: "Enter", bubbles: true, cancelable: true, ...init }));
  await act(() => { type(name, "Draft name"); });
  await act(() => { enter({ isComposing: true }); enter({ repeat: true }); });
  expect(saveTemplate).not.toHaveBeenCalled();
  await act(() => {
    type(name, "Design review");
    type(desc, "Use after peer review");
    enter();
    button("Save template").click();
    button("Cancel").click();
  });
  const source = { workspaceId: "fixture-ws", projectId: "fixture-p" };
  expect(saveTemplate).toHaveBeenCalledExactlyOnceWith("Design review", "Use after peer review", source);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { refuse(new Error("Template not saved")); await held.catch(() => {}); });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Template not saved");
  expect(name.value).toBe("Design review");
  expect(desc.value).toBe("Use after peer review");
  await act(async () => { button("Save template").click(); });
  expect(saveTemplate).toHaveBeenCalledTimes(2);
  expect(saveTemplate).toHaveBeenLastCalledWith("Design review", "Use after peer review", source);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each([undefined, { id:"other", name:"Another template" }])("keeps the form open for an unconfirmed template save: %j", async reply => {
  const saveTemplate = vi.fn().mockResolvedValue(reply);
  const onClose = vi.fn();
  document.body.append(root);
  await act(() => render(<SaveTemplateDialog api={{ saveTemplate } as never}
    board={{ workspaceId: "fixture-ws", projectId: "fixture-p" } as never} onClose={onClose} />, root));
  const name = need(root.querySelector<HTMLInputElement>("#tpl-name"), "name");
  const desc = need(root.querySelector<HTMLInputElement>("#tpl-desc"), "description");
  await act(() => {
    name.value = "New template"; name.dispatchEvent(new Event("input", { bubbles:true }));
    desc.value = "Keep this description"; desc.dispatchEvent(new Event("input", { bubbles:true }));
  });
  const save = need([...root.querySelectorAll("button")].find(b => b.textContent === "Save template"), "Save template");
  await act(async () => { save.click(); save.click(); });
  expect(saveTemplate).toHaveBeenCalledExactlyOnceWith("New template", "Keep this description", { workspaceId:"fixture-ws", projectId:"fixture-p" });
  expect(onClose).not.toHaveBeenCalled();
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Check the saved templates before trying again.");
  expect(name.value).toBe("New template");
  expect(desc.value).toBe("Keep this description");
});

it("never creates a template from a dismissed draft", async () => {
  const saveTemplate = vi.fn().mockResolvedValue({});
  const onClose = vi.fn();
  document.body.append(root);
  await act(() => render(<SaveTemplateDialog api={{ saveTemplate } as never}
    board={{ workspaceId: "fixture-ws", projectId: "fixture-p" } as never} onClose={onClose} />, root));
  const name = need(document.querySelector<HTMLInputElement>("#tpl-name"), "name");
  const button = (label: string) => need([...document.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => {
    name.value = "Canceled template";
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    const oldSave = button("Save template");
    button("Cancel").click();
    oldSave.click();
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(saveTemplate).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each(["name", "desc"] as const)("waits for completed composition in the template %s before saving", async field => {
  const saveTemplate = vi.fn().mockResolvedValue({});
  document.body.append(root);
  await act(() => render(<SaveTemplateDialog api={{ saveTemplate } as never}
    board={{ workspaceId: "fixture-ws", projectId: "fixture-p" } as never} onClose={vi.fn()} />, root));
  const name = need(root.querySelector<HTMLInputElement>("#tpl-name"), "name");
  const desc = need(root.querySelector<HTMLInputElement>("#tpl-desc"), "description");
  const save = () => need([...root.querySelectorAll("button")].find(b => b.textContent === "Save template"), "Save template");
  const type = (el: HTMLInputElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => { type(name, "Initial name"); type(desc, "Initial description"); });
  const input = field === "name" ? name : desc;
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    type(input, "途中");
    save().click();
  });
  expect(saveTemplate).not.toHaveBeenCalled();
  expect(save().disabled).toBe(true);
  await act(() => {
    input.value = "設計レビュー";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await act(() => save().click());
  expect(saveTemplate).toHaveBeenCalledExactlyOnceWith(field === "name" ? "設計レビュー" : "Initial name",
    field === "desc" ? "設計レビュー" : "Initial description", { workspaceId: "fixture-ws", projectId: "fixture-p" });
});
