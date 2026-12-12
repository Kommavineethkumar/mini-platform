// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { BUNDLE_FORMAT, BUNDLE_VERSION } from "./projectmove";
import { ImportProjectDialog } from "./sections/ProjectMove";

const mock = vi.hoisted(() => ({
  members: vi.fn(async () => [{ userId: "target-a", name: "Member A" }, { userId: "target-b", name: "Member B" }]),
  importProject: vi.fn(async () => { throw new Error("Fixture refuses the import after recording its arguments."); }),
}));
vi.mock("./portal", async original => ({ ...(await original<object>()), ...mock }));

it.each([false, true])("imports only into the current workspace with the complete mapping (composition: %s)", async composing => {
  mock.importProject.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  const workspaces = [{ id: "first", name: "First" }, { id: "second", name: "Second" }];
  const identity = (id: string) => ({ sourceUserId: id, name: id, usedAs: ["assignee"] });
  const bundle = { manifest: {
    format: BUNDLE_FORMAT, version: BUNDLE_VERSION, exportId: "fake-export", createdAt: 1, createdBy: "fixture",
    source: { orgId: "org", workspaceId: "source", projectId: "demo", projectName: "Fixture" },
    payloadSha256: "ab", counts: { tasks: 0 }, identities: [identity("first-person"), identity("second-person")],
    excluded: [], unavailableLinks: 0,
  }, payload: {} };
  const get = <T extends HTMLElement>(selector: string) => {
    const result = document.querySelector<T>(selector);
    if (!result) throw new Error(`Missing fixture control: ${selector}`);
    return result;
  };
  const change = (el: HTMLSelectElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  try {
    await act(() => render(<ImportProjectDialog org="org" workspaces={workspaces} onClose={() => {}} />, root));
    const input = get<HTMLInputElement>('[role="dialog"] input[type="file"]');
    const file = new File([JSON.stringify(bundle)], "fixture.miniproject.json");
    Object.defineProperty(file, "text", { value: async () => JSON.stringify(bundle) });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    const fields = () => [...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')];
    await vi.waitFor(() => expect(fields()).toHaveLength(3));
    const [destination, a, b] = fields();
    await act(() => change(a, "-"));
    await act(() => change(b, "-"));
    const submit = [...document.querySelectorAll("button")].find(el => el.textContent === "Import") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    const name = get<HTMLInputElement>('[role="dialog"] input:not([type="file"])');
    if (composing) {
      await act(() => {
        name.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        name.value = "yi"; name.dispatchEvent(new Event("input", { bubbles: true }));
        submit.click();
      });
      expect(mock.importProject).not.toHaveBeenCalled();
    }
    await act(() => {
      change(destination, "second");
      change(a, "target-a"); change(b, "target-b");
      name.value = "Imported fixture";
      name.dispatchEvent(composing ? new CompositionEvent("compositionend", { bubbles: true }) : new Event("input", { bubbles: true }));
      expect(mock.importProject).not.toHaveBeenCalled();
      submit.click(); submit.click();
    });
    expect(mock.importProject).toHaveBeenCalledExactlyOnceWith("second", {
      bundle, identityMap: { "first-person": "target-a", "second-person": "target-b" }, name: "Imported fixture",
    });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not import a project after its dialog was cancelled", async () => {
  mock.importProject.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  const onClose = vi.fn();
  const payload = JSON.stringify({ manifest: {
    format: BUNDLE_FORMAT, version: BUNDLE_VERSION, exportId: "cancelled-export", createdAt: 1, createdBy: "fixture",
    source: { orgId: "org", workspaceId: "source", projectId: "cancelled", projectName: "Cancelled fixture" },
    payloadSha256: "ab", counts: { tasks: 0 }, identities: [], excluded: [], unavailableLinks: 0,
  }, payload: {} });
  const button = (label: string) => [...document.querySelectorAll("button")].find(el => el.textContent === label);
  try {
    await act(() => render(<ImportProjectDialog org="org" workspaces={[{ id: "fixture-ws", name: "Fixture" }]} onClose={onClose} />, root));
    const picker = document.querySelector('[role="dialog"] input[type="file"]') as HTMLInputElement;
    const file = new File([payload], "cancelled.miniproject.json");
    Object.defineProperty(file, "text", { value: async () => payload });
    Object.defineProperty(picker, "files", { value: [file], configurable: true });
    await act(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(button("Import")?.disabled).toBe(false));
    const stale = button("Import");
    await act(() => { button("Cancel")?.click(); stale?.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mock.importProject).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
