// @vitest-environment happy-dom
// Settings › Vault: a copy says that it worked and when the clipboard is cleared, or that it did not; a password copied after the
// user name keeps its own minute. Settings › Diagnostics: a log that could not be copied says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { vaultLocked } from "../../state";
import { must } from "../../testSupport";
import { LogActions } from "./LogActions";
import { NOT_COPIED } from "./logActionsModel";
import { Vault } from "./Vault";
import { COPY_CLEARS_MS, copyFromVault } from "./vaultCopy";

const writeText = vi.fn(async (_text: string): Promise<void> => {});
const readText = vi.fn(async (): Promise<string> => "");
const query = vi.fn(async (_d: { name: string }): Promise<{ state: string }> => ({ state: "prompt" }));
const define = (name: "clipboard" | "permissions", value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true });

beforeEach(() => {
  writeText.mockReset(); writeText.mockResolvedValue(undefined);
  readText.mockReset(); readText.mockResolvedValue("");
  query.mockReset(); query.mockResolvedValue({ state: "prompt" });
  define("clipboard", { writeText, readText }); define("permissions", { query });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the clipboard's minute", () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it("starts again with each copy, so a user name does not take the password copied after it", async () => {
    await copyFromVault("mia");
    await vi.advanceTimersByTimeAsync(COPY_CLEARS_MS - 5000);
    await copyFromVault("p4ss");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writeText.mock.calls.map((c) => c[0])).toEqual(["mia", "p4ss"]);
    await vi.advanceTimersByTimeAsync(COPY_CLEARS_MS);
    expect(writeText.mock.calls.map((c) => c[0])).toEqual(["mia", "p4ss", ""]);
  });

  it("leaves what was copied since alone, where Mini may already read the clipboard, and never asks to", async () => {
    query.mockResolvedValue({ state: "granted" });
    readText.mockResolvedValue("a shopping list");
    await copyFromVault("p4ss");
    await vi.advanceTimersByTimeAsync(COPY_CLEARS_MS);
    expect(writeText).toHaveBeenCalledTimes(1);
    readText.mockClear(); query.mockResolvedValue({ state: "prompt" });
    await copyFromVault("p4ss");
    await vi.advanceTimersByTimeAsync(COPY_CLEARS_MS);
    expect(readText).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenLastCalledWith("");
  });

  it("says no when the system refused, and clears nothing", async () => {
    writeText.mockRejectedValue(new Error("NotAllowedError"));
    expect(await copyFromVault("p4ss")).toBe(false);
    writeText.mockResolvedValue(undefined);
  });
});

describe("what a person is told", () => {
  let root: HTMLElement;
  const toast = vi.fn();
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
  const press = async (label: string) => { act(() => button(label).click()); await settle(); };
  beforeEach(() => { toast.mockClear(); root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("a copy from the Vault says what was copied and when it goes, or that it could not", async () => {
    vaultLocked.value = false;
    vi.spyOn(api, "vaultStatus").mockResolvedValue({ initialized: true, locked: false, itemCount: 1 });
    vi.spyOn(api, "vaultItems").mockResolvedValue([{ id: "v1", kind: "login", title: "figma.com", username: "mia", createdAt: 1, updatedAt: 1 }]);
    act(() => render(h(Vault, { navigate: vi.fn(), openApp: vi.fn(), toast }), root));
    await settle();
    await press("Copy username");
    expect(writeText).toHaveBeenLastCalledWith("mia");
    expect(toast).toHaveBeenLastCalledWith("Username copied. The clipboard is cleared after 60 seconds.");
    writeText.mockRejectedValueOnce(new Error("NotAllowedError"));
    await press("Copy username");
    expect(toast).toHaveBeenLastCalledWith("Mini could not copy it. Your system did not allow it.", undefined, "error");
  });

  it("a log that could not be copied says so, beside the folder that has it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ dir: "/tmp/mini/logs", files: [], lines: ["one"] }), { status: 200 })));
    writeText.mockRejectedValueOnce(new Error("NotAllowedError"));
    act(() => render(h(LogActions, {}), root));
    await press("Copy last 200 lines");
    expect(root.querySelector('[role="status"]')?.textContent).toBe(NOT_COPIED);
    await press("Copy last 200 lines");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Copied the last 1 line.");
  });
});
