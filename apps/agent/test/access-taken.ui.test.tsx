// @vitest-environment happy-dom
// What it can touch (round one hundred and forty-eight): the "New worktree thread" dialog while the person has taken the
// workspace folder back from the Agent. One calm line with Open in Library stands where the file's content would be, nothing
// from the file is sent, and the file is read again once the folder is put back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupHash, type WorktreeSeedPlan } from "../src/core/worktree-config";
import { FOLDER_CAP, TAKEN_LINE, type AccessWord, type FolderWord } from "../src/ui/accessTaken";
import { Controller } from "../src/ui/controller";
import { reviewNoteQueues } from "../src/ui/reviewNotes";
import { WorktreeDialog } from "../src/ui/WorktreeDialog";
import { CONFIG, REPO, WT, config, seedHost, seedInit } from "./worktreeSeedFixture";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  reviewNoteQueues.reset();
});

const lost: AccessWord = { lost: [FOLDER_CAP], back: [] };
const back: AccessWord = { lost: [], back: [FOLDER_CAP] };
const buttons = (label: string) => [...root.querySelectorAll("button")].filter((el) => el.textContent?.trim() === label);
const button = (label: string) => {
  const found = buttons(label)[0];
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
};
const section = () => root.querySelector(".ag-wt-seed");
const settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve(); };

const SCRIPT = "pnpm install --offline";
const HASH = setupHash(SCRIPT);
const TAKEN: WorktreeSeedPlan = { share: [], copy: [], taken: true };
const FOUND: WorktreeSeedPlan = { share: ["node_modules"], copy: [".env.local"], setup: { script: SCRIPT, hash: HASH, trusted: true } };

describe("New worktree thread dialog: the folder taken back", () => {
  /** A dialog over a stub controller whose plan answers are `plans`, in turn, the last one from then on. */
  async function dialog(plans: WorktreeSeedPlan[], withLibrary = true) {
    const make = vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("thread");
    const listeners = new Set<(word: FolderWord) => void>();
    const worktreeSeedPlan = vi.fn(async () => (plans.length > 1 ? plans.shift() : undefined) ?? plans[0] ?? null);
    const openFolderLibrary = vi.fn();
    const c = {
      newWorktreeThread: make,
      gitBranches: vi.fn<Controller["gitBranches"]>().mockResolvedValue({ branches: [], current: "main" }),
      worktreeSeedPlan,
      watchFolder: (fn: (word: FolderWord) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
      ...(withLibrary ? { openFolderLibrary } : {}),
    };
    await act(async () => { render(<WorktreeDialog c={c} onClose={() => {}} />, root); await settle(); });
    const tell = async () => { await act(async () => { for (const fn of [...listeners]) fn({ moved: false }); await settle(); }); };
    return { make, worktreeSeedPlan, openFolderLibrary, tell, listeners };
  }

  it("shows one calm line with Open in Library in place of the file, and sends nothing from it", async () => {
    const { make, openFolderLibrary } = await dialog([TAKEN]);
    expect(section()?.getAttribute("aria-label")).toBe("From .mini/worktree.json");
    expect(section()?.querySelector('[role="status"]')?.textContent).toBe(TAKEN_LINE);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(section()?.textContent).not.toContain("could not be");
    expect(section()?.querySelector("pre")).toBeNull();
    expect(section()?.querySelector('input[type="checkbox"]')).toBeNull();
    expect(buttons("Open in Library")).toHaveLength(1);
    await act(async () => button("Open in Library").click());
    expect(openFolderLibrary).toHaveBeenCalledTimes(1);
    expect(make).not.toHaveBeenCalled();
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "" });
  });

  it("shows the line alone where there is no way to the Library", async () => {
    await dialog([TAKEN], false);
    expect(section()?.textContent).toContain(TAKEN_LINE);
    expect(buttons("Open in Library")).toHaveLength(0);
  });

  it("reads the file again once put back, and the line goes", async () => {
    const { make, worktreeSeedPlan, tell } = await dialog([TAKEN, FOUND]);
    expect(section()?.textContent).toContain(TAKEN_LINE);
    await tell();
    expect(worktreeSeedPlan).toHaveBeenCalledTimes(2);
    expect(section()?.textContent).not.toContain(TAKEN_LINE);
    expect(buttons("Open in Library")).toHaveLength(0);
    expect(section()?.textContent).toContain("Link from the main checkout: node_modules");
    expect(section()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "", seed: { share: ["node_modules"], copy: [".env.local"], setupHash: HASH } });
  });

  it("keeps setup unticked after folder access returns in the same dialog", async () => {
    const { make, tell } = await dialog([FOUND, TAKEN, FOUND]);
    const box = () => section()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const first = box();
    if (!first) throw new Error("Missing setup checkbox");
    expect(first.checked).toBe(true);
    await act(async () => first.click());
    expect(first.checked).toBe(false);
    await tell();
    expect(section()?.textContent).toContain(TAKEN_LINE);
    await tell();
    expect(box()?.checked).toBe(false);
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "", seed: { share: FOUND.share, copy: FOUND.copy } });
  });

  it("takes the file's lists and script away when the folder is taken while open", async () => {
    const { make, tell } = await dialog([FOUND, TAKEN]);
    expect(section()?.textContent).toContain("Copy: .env.local");
    await tell();
    expect(section()?.textContent).toContain(TAKEN_LINE);
    expect(section()?.textContent).not.toContain("Copy: .env.local");
    expect(section()?.querySelector("pre")).toBeNull();
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "" });
  });

  it("stops listening once closed", async () => {
    const { listeners } = await dialog([TAKEN]);
    expect(listeners.size).toBe(1);
    await act(() => render(null, root));
    expect(listeners.size).toBe(0);
  });
});

describe("New worktree thread dialog over the Agent's own controller", () => {
  const controllers: Controller[] = [];
  afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

  it("asks the host nothing while taken, reads again once put back, and ignores another area", async () => {
    const FULL = config({ share: ["node_modules"], copy: [], setup: SCRIPT });
    const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: FULL, [`${WT}/${CONFIG}`]: FULL } });
    const heard = new Set<(change: AccessWord) => void>();
    const openView = vi.fn();
    const mini = {
      ...host.mini,
      ui: { ...host.mini.ui, openView },
      on: (type: string, cb: (change: AccessWord) => void) => {
        if (type !== "access") return () => {};
        heard.add(cb);
        return () => { heard.delete(cb); };
      },
    };
    const c = new Controller(mini as never, seedInit as never);
    controllers.push(c);
    await c.load();
    const word = async (change: AccessWord) => { await act(async () => { for (const cb of [...heard]) cb(change); await settle(); }); };

    await word(lost);
    await act(async () => { render(<WorktreeDialog c={c} onClose={() => {}} />, root); await settle(); });
    await vi.waitFor(() => expect(section()?.textContent).toContain(TAKEN_LINE));
    expect(host.reads).toEqual([]);
    await act(async () => button("Open in Library").click());
    expect(openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ view: "library", params: expect.objectContaining({ appId: "dev.mini.agent" }) }));

    await word({ lost: ["host.git"], back: [] });
    expect(host.reads).toEqual([]);
    expect(section()?.textContent).toContain(TAKEN_LINE);

    await word(back);
    await vi.waitFor(() => expect(section()?.textContent).toContain("Link from the main checkout: node_modules"));
    expect(section()?.textContent).not.toContain(TAKEN_LINE);
    expect(host.reads).toEqual([`${REPO}/${CONFIG}`]);
  });
});
