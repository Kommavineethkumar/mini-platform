// @vitest-environment happy-dom
// UI tests for Builder's guided Agent setup creation inside StartNew (with Canvas board kit shelf) and AppDetails setup summary.
import type { BoardKit } from "@mini/boardkit";
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAgentHarnessDraft, HARNESS_PRESETS } from "../src/core/agentHarnessApp";
import { agentSetupOf } from "../src/core/app/agentSetup";
import { draftOf } from "../src/core/blueprints";
import type { KitShelf } from "../src/core/kitShelf";
import type { Draft } from "../src/core/types";
import { AppDetails } from "../src/ui/AppDetails";
import { StartNew } from "../src/ui/StartNew";

let root: HTMLElement | undefined;
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = undefined; }
  vi.restoreAllMocks();
});

const SAVED_KIT: BoardKit = {
  v: 1,
  id: "ops-kit",
  name: "Ops board",
  colors: { blue: "#1d6fb8", sun: "#f4b942", leaf: "#2a9d8f" },
};

function fakeShelf(): KitShelf {
  return {
    async list() { return { kits: [SAVED_KIT], using: SAVED_KIT.id }; },
    async inUse() { return true; },
    async save() {},
    async use() {},
    async remove() {},
  };
}

describe("StartNew -> Agent setup maker", () => {
  it("loads Canvas board kits, renders live Canvas preview, and creates a complete harness app draft", async () => {
    const onCreate = vi.fn(async (_next: Draft, _base: Draft) => true);
    const onClose = vi.fn();
    root = document.createElement("div");
    document.body.append(root);

    await act(async () => {
      render(h(StartNew, {
        draft: draftOf("focus"),
        onCreate,
        onClose,
        boardKits: { shelf: fakeShelf() },
      }), root!);
    });

    const kindBtn = [...document.querySelectorAll<HTMLButtonElement>(".kind")].find((b) => b.textContent?.startsWith("Agent setup"));
    expect(kindBtn).toBeDefined();
    await act(async () => { kindBtn?.click(); });

    await vi.waitFor(() => expect(document.querySelector("[data-testid=agent-setup-maker]")).not.toBeNull(), { timeout: 5000 });
    // Wait for shelf.list() to populate the saved Canvas kit and auto-select it.
    await vi.waitFor(() => expect(document.body.textContent).toContain("Ops board (from Canvas)"));
    expect(document.querySelector<HTMLImageElement>(".asm-preview img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    expect(document.body.textContent).toContain("Export setup file");
    expect(document.body.textContent).toContain("Import setup file");

    // Switch to Speed work preset and press Create.
    const speedBtn = [...document.querySelectorAll<HTMLButtonElement>(".asm-preset")].find((b) => b.textContent?.includes("Speed work"));
    expect(speedBtn).toBeDefined();
    await act(async () => { speedBtn?.click(); });

    const createBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Create");
    expect(createBtn).toBeDefined();
    await act(async () => { createBtn?.click(); });

    await vi.waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    const created = onCreate.mock.calls[0]![0];
    expect(created.name).toBe("Speed work");
    expect(created.app).toBeDefined();
    const setup = agentSetupOf(created.app!.html)!;
    expect(setup.name).toBe("Speed work");
    expect(setup.kit).toMatchObject({ id: "ops-kit", name: "Ops board" });
    expect(setup.spec.stages?.length).toBeGreaterThanOrEqual(2);
    expect(setup.spec.controls?.length).toBeGreaterThanOrEqual(1);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("AppDetails Agent setup summary", () => {
  it("shows stages, live controls, and Canvas board kit details for a custom Agent setup app", async () => {
    const built = await buildAgentHarnessDraft({ ...HARNESS_PRESETS[0]!.draft, kit: SAVED_KIT }, draftOf("focus"), "p_1");
    root = document.createElement("div");
    document.body.append(root);
    const onAsk = vi.fn();
    await act(async () => {
      render(h(AppDetails, {
        name: built.name,
        version: "Version 1",
        description: built.description,
        app: built.app!,
        check: async () => ({ problems: [], run: { passed: true, errors: [] } } as never),
        onAsk,
        onDownload: () => {},
        onClose: () => {},
      }), root!);
    });
    expect(document.body.textContent).toContain("Agent setup");
    expect(document.body.textContent).toContain("Gather changes → Check tests and risk");
    expect(document.body.textContent).toContain("Canvas board kit: Ops board");
  });
});
