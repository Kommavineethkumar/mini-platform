// @vitest-environment happy-dom
// UI tests for Builder's guided Add-on maker inside StartNew: live sandbox testing and creating an installable Mini add-on.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMMAND_BAR_TARGET, EDITOR_TARGET } from "../src/core/addonApp";
import { draftOf } from "../src/core/blueprints";
import type { Draft } from "../src/core/types";
import { StartNew } from "../src/ui/StartNew";

let root: HTMLElement | undefined;
afterEach(() => {
  if (root) {
    render(null, root);
    root.remove();
    root = undefined;
  }
  vi.restoreAllMocks();
});

describe("StartNew -> Add-on maker", () => {
  it("tests an Editor add-on live and creates a complete plugin draft", async () => {
    const onCreate = vi.fn(async (_next: Draft, _base: Draft) => true);
    const onClose = vi.fn();
    root = document.createElement("div");
    document.body.append(root);

    await act(async () => {
      render(
        h(StartNew, {
          draft: draftOf("focus"),
          onCreate,
          onClose,
          addonTargets: [COMMAND_BAR_TARGET, EDITOR_TARGET],
        }),
        root!,
      );
    });

    const kindBtn = [...document.querySelectorAll<HTMLButtonElement>(".kind")].find((b) => b.textContent?.startsWith("Add-on"));
    expect(kindBtn).toBeDefined();
    await act(async () => { kindBtn?.click(); });

    await vi.waitFor(() => expect(document.querySelector("[data-testid=start-addon]")).not.toBeNull());

    const testBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Test command");
    expect(testBtn).toBeDefined();
    await act(async () => { testBtn?.click(); });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Sorted 5 lines."));

    const createBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Create");
    expect(createBtn).toBeDefined();
    await act(async () => { createBtn?.click(); });

    await vi.waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    const created = onCreate.mock.calls[0]![0];
    expect(created.name).toBe("Line tools");
    expect(created.addon?.hostApp).toBe("dev.mini.editor");
    expect(created.addon?.point).toBe("editor.command");
    expect(created.addon?.commands.length).toBe(2);
    expect(onClose).toHaveBeenCalled();
  });

  it("supports opening directly on Add-on maker targeted at Mini's command bar", async () => {
    const onCreate = vi.fn(async (_next: Draft, _base: Draft) => true);
    const onClose = vi.fn();
    root = document.createElement("div");
    document.body.append(root);

    await act(async () => {
      render(
        h(StartNew, {
          draft: draftOf("focus"),
          onCreate,
          onClose,
          initialKind: "addon",
          initialTarget: { app: "mini.shell", point: "palette.commands" },
          addonTargets: [COMMAND_BAR_TARGET, EDITOR_TARGET],
        }),
        root!,
      );
    });

    await vi.waitFor(() => expect(document.querySelector("[data-testid=start-addon]")).not.toBeNull());
    const nameInput = document.querySelector<HTMLInputElement>("[data-testid=start-addon] input");
    expect(nameInput?.value).toBe("Quick text tools");
    const createBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Create");
    await act(async () => { createBtn?.click(); });
    await vi.waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    const created = onCreate.mock.calls[0]![0];
    expect(created.addon?.slot).toBe("palette.commands");
    expect(created.addon?.hostApp).toBe("mini.shell");
  });
});
