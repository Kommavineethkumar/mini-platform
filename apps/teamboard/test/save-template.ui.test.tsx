// @vitest-environment happy-dom
import { mini } from "@mini/sdk";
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
  const saveTemplate = vi.fn().mockReturnValueOnce(held).mockResolvedValue({ id:"fixture-template", name:"Design review", description:"Use after peer review" });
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
    for (const gesture of dismissGestures) dismissTemplate(gesture);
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

it.each([
  undefined,
  { id:"other", name:"Another template" },
  { id:"fixture-template", name:"New template", description:"Earlier handoff details" },
  { id:"fixture-template", name:"New template" },
])("keeps the form open for an unconfirmed template save: %j", async reply => {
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

const dismissTemplate = (gesture: "Escape" | "backdrop" | "header Close") => {
  if (gesture === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  else need(root.querySelector<HTMLElement>(gesture === "backdrop" ? ".mini-scrim" : 'button[aria-label="Close"]'), gesture).click();
};

const templateButton = (label: string) =>
  need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);

async function templateDraft() {
  const saveTemplate = vi.fn(), onClose = vi.fn();
  document.body.append(root);
  await act(() => render(<SaveTemplateDialog api={{ saveTemplate } as never}
    board={{ workspaceId: "fixture-ws", projectId: "fixture-p" } as never} onClose={onClose} />, root));
  const name = need(root.querySelector<HTMLInputElement>("#tpl-name"), "name");
  const description = need(root.querySelector<HTMLInputElement>("#tpl-desc"), "description");
  const set = (el: HTMLInputElement, value: string) => {
    el.value = value; el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return { name, description, saveTemplate, onClose, set };
}

const dismissGestures = ["Escape", "backdrop", "header Close"] as const;

it.each([
  { draft: "  Add the reviewer handoff  ", sent: "Add the reviewer handoff", saved: "Add the reviewer handoff" },
  { draft: "\u0085Handoff notes\u0085", sent: "\u0085Handoff notes\u0085", saved: "Handoff notes" },
  { draft: "   ", sent: undefined, saved: "" },
])("closes on the exact saved template description: $saved", async ({ draft, sent, saved }) => {
  const { name, description, saveTemplate, onClose, set } = await templateDraft();
  saveTemplate.mockResolvedValue({ id:"fixture-template", name:"New template", description:saved });
  await act(() => { set(name, "New template"); set(description, draft); });
  await act(async () => templateButton("Save template").click());
  expect(saveTemplate).toHaveBeenCalledExactlyOnceWith("New template", sent,
    { workspaceId:"fixture-ws", projectId:"fixture-p" });
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(onClose).toHaveBeenCalledOnce();
});

it.each([
  { name: "the canonical name", returned: "Design review", confirmed: true },
  { name: "an untrimmed receipt", returned: "\u0085Design review\u0085", confirmed: false },
  { name: "a stale name", returned: "Earlier review", confirmed: false },
])("checks the Portal-normalized template name with $name", async ({ returned, confirmed }) => {
  const { name, description, saveTemplate, onClose, set } = await templateDraft();
  const toast = vi.mocked(mini.ui.toast);
  toast.mockClear();
  const entered = "\u0085Design review\u0085";
  saveTemplate.mockResolvedValue({ id: "fixture-template", name: returned, description: "Use after peer review" });
  await act(() => { set(name, entered); set(description, "Use after peer review"); });
  await act(async () => templateButton("Save template").click());
  expect(saveTemplate).toHaveBeenCalledExactlyOnceWith(entered, "Use after peer review",
    { workspaceId: "fixture-ws", projectId: "fixture-p" });
  if (confirmed) {
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(toast).toHaveBeenCalledExactlyOnceWith('Saved as "Design review"');
    expect(onClose).toHaveBeenCalledOnce();
  } else {
    expect(onClose).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Check the saved templates before trying again.");
    expect(name.value).toBe(entered);
    expect(description.value).toBe("Use after peer review");
    expect(toast).not.toHaveBeenCalled();
  }
});

it.each(dismissGestures)("keeps the exact dirty template draft through %s", async gesture => {
  const { name, description, saveTemplate, onClose, set } = await templateDraft();
  const title = gesture === "backdrop" ? "" : "  Design review  ";
  const details = gesture === "header Close" ? "" : "  Agree on the handoff before sending  ";
  await act(() => { set(name, title); set(description, details); });
  await act(() => dismissTemplate(gesture));
  expect(onClose).not.toHaveBeenCalled();
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Save the template or choose Cancel to discard this draft.");
  expect(root.querySelector("#tpl-name")).toBe(name);
  expect(root.querySelector("#tpl-desc")).toBe(description);
  expect([name.value, description.value]).toEqual([title, details]);
  expect(saveTemplate).not.toHaveBeenCalled();

  await act(() => templateButton("Cancel").click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(saveTemplate).not.toHaveBeenCalled();
});

it.each(dismissGestures)("keeps an active template composition through %s without submitting it", async gesture => {
  const { name, saveTemplate, onClose } = await templateDraft();
  await act(() => { name.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  // The platform may have edited its input before an ordinary input event is emitted.
  name.value = "途中";
  await act(() => dismissTemplate(gesture));
  expect(onClose).not.toHaveBeenCalled();
  expect(root.querySelector("#tpl-name")).toBe(name);
  expect(name.value).toBe("途中");
  expect(templateButton("Save template").disabled).toBe(true);

  await act(() => {
    name.value = "設計レビュー";
    name.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(name.value).toBe("設計レビュー");
  expect(templateButton("Save template").disabled).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  expect(saveTemplate).not.toHaveBeenCalled();
});

it.each(dismissGestures)("still closes an empty new template through %s", async gesture => {
  const { saveTemplate, onClose } = await templateDraft();
  await act(() => dismissTemplate(gesture));
  expect(onClose).toHaveBeenCalledOnce();
  expect(saveTemplate).not.toHaveBeenCalled();
});
