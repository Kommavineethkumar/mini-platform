import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { ui: { toastError }, intents: { send: vi.fn() } } }));
import { canOpen, FILES_APP, openTerminalIn, pathWithLine, sentPath, showInFiles } from "../src/handOff";
import { WORKSPACE } from "../src/paths";

const at = (doc: string, anchor: number, head = anchor) => EditorState.create({ doc, selection: { anchor, head } });

describe("the place that is copied", () => {
  const doc = "one\ntwo\n\nfour\n";
  it("names the caret's line, an empty one too", () => {
    expect(pathWithLine("src/a.ts", at(doc, 0))).toBe("src/a.ts:1");
    expect(pathWithLine("src/a.ts", at(doc, 8))).toBe("src/a.ts:3");
  });
  it("names both ends of a selection, whichever way it was made", () => {
    expect(pathWithLine("a.ts", at(doc, 1, 11))).toBe("a.ts:1-4");
    expect(pathWithLine("a.ts", at(doc, 11, 1))).toBe("a.ts:1-4");
  });
  it("does not count a line the selection only touches the start of", () => {
    expect(pathWithLine("a.ts", at(doc, 0, 4))).toBe("a.ts:1");
    expect(pathWithLine("a.ts", at(doc, 0, 8))).toBe("a.ts:1-2");
  });
});

describe("the hand-offs", () => {
  it("send the file, or its folder, by its place in the workspace, and no command", async () => {
    const send = vi.fn(async () => ({ ok: true }));
    await showInFiles("src/a.ts", send);
    await openTerminalIn("src", send);
    await openTerminalIn("", send);
    expect(send.mock.calls.map(([r]: unknown[]) => r)).toEqual([
      { intent: "show.file", data: { path: sentPath("src/a.ts") } },
      { intent: "open.terminal", data: { cwd: sentPath("src") } },
      { intent: "open.terminal", data: { cwd: `${WORKSPACE}/` } },
    ]);
    expect(sentPath("src/a.ts")).toBe(`${WORKSPACE}/src/a.ts`);
  });
  it("leaves a refusal to the shell, and says a lost answer", async () => {
    await showInFiles("a.ts", async () => ({ ok: false, status: "none" }));
    expect(toastError).not.toHaveBeenCalled();
    await showInFiles("a.ts", async () => { throw new Error("timeout"); });
    expect(toastError).toHaveBeenCalledExactlyOnceWith("Could not show the file in Files. Try again.");
  });
});

it("offers an app that is installed and on, and one the list says nothing of because it could not be read", () => {
  expect(canOpen([{ id: FILES_APP, enabled: true }], FILES_APP)).toBe(true);
  expect(canOpen([{ id: FILES_APP, enabled: false }], FILES_APP)).toBe(false);
  expect(canOpen([], FILES_APP)).toBe(false);
  expect(canOpen(null, FILES_APP)).toBe(true);
});
