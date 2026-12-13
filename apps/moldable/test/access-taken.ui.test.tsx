// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { FOLDER_CAP } from "../src/accessTaken";
import { FolderGate } from "../src/folderGate";
import { hostGlobals } from "../src/workspace";
import { Session } from "../src/core/session";
import { App } from "../src/ui/App";
import { makeProps, memoryWorkspace } from "./surface-fixtures";
import { click, key, mount, settle } from "./ui-helpers";

const FILES = { "README.md": "# Title\n", "src/a.ts": "export const a = 1;\n" };
const refusal = () => Object.assign(new Error("Moldable has not been allowed to use host.fs."), { code: "capability_not_granted" });

let current: ReturnType<typeof mount> | undefined;
afterEach(() => { current?.unmount(); current = undefined; });

/** The App over a workspace whose every call reaching the host is counted, behind the gate Moldable's host builds. */
async function open(script = "1", refuse = false) {
  const raw = memoryWorkspace(FILES);
  const calls: string[] = [];
  const answer = { refuse };
  const host = {
    ...raw,
    list: async (dir: string) => { calls.push(`list:${dir}`); if (answer.refuse) throw refusal(); return raw.list(dir); },
    read: async (path: string) => { calls.push(`read:${path}`); if (answer.refuse) throw refusal(); return raw.read(path); },
  };
  const gate = new FolderGate<unknown>({ context: () => "local:one", same: (a, b) => a === b });
  const workspace = gate.guard(host);
  const openLibrary = vi.fn();
  const t = makeProps({ workspace, session: new Session(hostGlobals(workspace)), folder: { gate, openLibrary } });
  await t.store.set("play:source", script);
  current = mount(<App services={t.services} />);
  await settle();
  const word = (lost: string[], back: string[] = []) => act(() => { gate.access({ lost, back }); });
  return { ...t, gate, calls, answer, openLibrary, word, host, ui: current };
}
const banner = () => current?.q("[data-access-taken]") ?? null;
const run = () => key(current?.q("textarea") as HTMLElement, "Enter", { ctrlKey: true });
const toCode = async () => {
  key(current?.q(".mo") as HTMLElement, "4", { altKey: true, code: "Digit4" });
  await vi.waitFor(() => { expect(current?.q(".sf-code")).not.toBeNull(); });
  await settle();
};
const treeNames = () => (current?.qa('[role="treeitem"]') ?? []).map((n) => n.textContent);
const item = (name: string) => current?.qa('[role="treeitem"]').find((n) => n.textContent === name);

describe("Moldable when its workspace folder is taken back", () => {
  it("shows one calm banner with Open in Library, asking the host nothing", async () => {
    const t = await open();
    expect(banner()).toBeNull();
    await t.word([FOLDER_CAP]);
    const b = banner();
    expect(b?.getAttribute("data-access-taken")).toBe("word");
    expect(b?.textContent).toContain("Moldable can no longer read your workspace folder.");
    expect(b?.textContent).toContain("You can allow it again on Moldable's page in the Library.");
    expect(b?.textContent).not.toMatch(/host\.fs|capability|dev\.mini/);
    expect(current?.qa("[data-access-taken]")).toHaveLength(1);
    await click(current?.byText("button", "Open in Library"));
    expect(t.openLibrary).toHaveBeenCalledTimes(1);
    expect(t.calls).toEqual([]);
  });

  it("stops a script that reads a file with plain words, and reads again once put back", async () => {
    const t = await open('await fs.read("README.md")');
    await t.word([FOLDER_CAP]);
    run();
    await settle();
    const alert = current?.q('[role="alert"]');
    expect(alert?.textContent).toContain("README.md was not read: Moldable can no longer read your workspace folder.");
    expect(alert?.textContent).not.toMatch(/host\.fs|capability_not_granted/);
    expect(t.calls).toEqual([]);
    await t.word([], [FOLDER_CAP]);
    expect(banner()).toBeNull();
    run();
    await settle();
    expect(current?.q('[role="alert"]')).toBeNull();
    expect(t.calls).toEqual(["read:README.md"]);
  });

  it("keeps the Code view's tree, opens nothing while taken, and lists and reads again once put back", async () => {
    const t = await open();
    await toCode();
    expect(treeNames()).toEqual(["src", "README.md"]);
    await t.word([FOLDER_CAP]);
    t.calls.length = 0;
    await click(item("README.md"));
    await settle();
    expect(current?.host.textContent).toContain("Could not read README.md. README.md was not read: Moldable can no longer read your workspace folder. It can be read once access comes back.");
    await click(item("src"));
    await settle();
    expect(treeNames()).toEqual(["src", "README.md"]);
    expect(t.calls).toEqual([]);
    await t.word([], [FOLDER_CAP]);
    await settle();
    expect(banner()).toBeNull();
    expect(t.calls).toEqual(["list:", "read:README.md"]);
    expect(current?.host.textContent).toContain("# Title");
  });

  it("a word about another area changes nothing", async () => {
    const t = await open();
    await toCode();
    await t.word(["storage.kv", "host.process"]);
    expect(banner()).toBeNull();
    await click(item("README.md"));
    await settle();
    expect(t.calls).toContain("read:README.md");
  });

  it("refused from the first look: the banner says Mini did not allow it, the tree waits, and no raw words show", async () => {
    const t = await open("1", true);
    await toCode();
    expect(t.calls).toEqual(["list:"]);
    expect(banner()?.getAttribute("data-access-taken")).toBe("refusal");
    expect(banner()?.textContent).toContain("Moldable is not allowed to read your workspace folder.");
    expect(current?.host.textContent).toContain("The folder's files show here once access comes back.");
    expect(current?.host.textContent).not.toContain("This folder is empty.");
    expect(current?.host.textContent).not.toContain("has not been allowed to use");
    // A look the person caused, allowed now (a put-back that sent no word), lists the folder again.
    t.answer.refuse = false;
    await act(async () => { await t.gate.lookAgain(() => t.host.list("")); });
    await settle();
    expect(banner()).toBeNull();
    expect(treeNames()).toEqual(["src", "README.md"]);
  });
});
