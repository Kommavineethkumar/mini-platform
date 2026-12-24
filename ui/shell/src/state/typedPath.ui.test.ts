// @vitest-environment happy-dom
// Path fields on Windows: the example, the sentence for a path that is not a full one, and a path pasted from Explorer.
import { afterEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { validateFolderPath, validatePackagePath } from "../pages/library/paths";
import { validateWorkspace } from "../pages/settings/workspacesLogic";
import { demoCommand } from "../pages/settings/accountsLogic";
import { FileDialog } from "../pages/library/FileDialog";
import { configPath, isFullPath, pathExample, typedPath } from "./typedPath";

const on = (platform: string) => Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
afterEach(() => { on(""); document.body.innerHTML = ""; });

describe("path fields", () => {
  it("shows an example of this system's own", () => {
    on("Win32");
    expect(pathExample("~/projects/mini")).toBe("C:\\Users\\you\\projects\\mini");
    expect(configPath("~/.codex/config.toml")).toBe("%USERPROFILE%\\.codex\\config.toml");
    on("MacIntel");
    expect(pathExample("~/projects/mini")).toBe("~/projects/mini");
    expect(configPath("~/.codex/config.toml")).toBe("~/.codex/config.toml");
  });

  it("asks for a drive on Windows and for / or ~/ elsewhere", () => {
    expect(validateFolderPath("my-app", "windows")).toBe("Use a full path, starting with a drive, like C:\\Users\\you .");
    expect(validatePackagePath("a.minipkg", "windows")).toContain("starting with a drive");
    expect(validateWorkspace({ name: "x", folder: "mini" }, [], undefined, "windows").folder).toBe("Use a full folder path, starting with a drive, like C:\\Users\\you .");
    for (const p of ["mac", "linux"] as const) expect(validateFolderPath("my-app", p)).toBe("Use a full path, starting with / or ~/ .");
  });

  it("takes a network share and ~\\ as full paths", () => {
    for (const p of ["C:\\x", "c:/x", "\\\\nas\\work", "~\\mini", "~/mini", "/opt/mini"]) expect(isFullPath(p), p).toBe(true);
    for (const p of ["mini", "src\\a", "\\temp", "C:"]) expect(isFullPath(p), p).toBe(false);
  });

  it("takes a path as Explorer's Copy as path gives it, quotes and all", async () => {
    on("Win32");
    expect(typedPath('"C:\\My files\\notes.minipkg"')).toBe("C:\\My files\\notes.minipkg");
    const root = document.body.appendChild(document.createElement("div"));
    const installed: string[] = [];
    await act(() => { render(h(FileDialog, { onClose: () => {}, onInstall: (source: { kind: string; path?: string }) => { installed.push(source.path ?? source.kind); } }), root); });
    const input = document.querySelector<HTMLInputElement>('input[placeholder$="notes-1.0.0.minipkg"]')!;
    expect(input).toBeTruthy();
    await act(() => { input.value = '"C:\\My files\\notes.minipkg"'; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Continue")!.click(); });
    expect(installed).toEqual(["C:\\My files\\notes.minipkg"]);
    await act(() => render(null, root));
    on("MacIntel");
    expect(typedPath('"C:\\x"')).toBe('"C:\\x"');
  });

  it("gives a demo command that works in Command Prompt and PowerShell", () => {
    expect(demoCommand("windows")).toBe("mini portal --data mini-demo-portal --listen 127.0.0.1:7421 --seed-demo");
    expect(demoCommand("mac")).toContain("--data ~/mini-demo-portal ");
  });
});
