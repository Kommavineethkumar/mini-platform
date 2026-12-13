// @vitest-environment happy-dom
// Labs: Stain, round one hundred and thirteen (round one hundred and ten's gap). The Agent's memory sheet ("Values from web pages
// the agent put into Mini", ui/StainWritten.tsx) opened a file at the path the Agent kept when it wrote, so a file the person
// renamed in Files since opened nothing or another file, and it opened a note moved to Trash as if nothing had happened. Now
// Mini's window tells the Agent's frames of a rename it kept, paths only (`command labs.stain.moved {from, path, workspace}`,
// ui/stainMovedHeard.ts), and the view follows it in its own storage as it follows its own run's renames; and a press on a
// note's Open first asks Notes' own read-only Trash list, so a note in Trash says so and is not opened. Nothing with the lab off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAIN_CARRY_KEY, cleanCarried, moveCarriedIn, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { MemoryKv } from "../src/core/store";
import { Controller } from "../src/ui/controller";
import { StainWritten } from "../src/ui/StainWritten";
import { STAIN_MOVED_COMMAND, stainMovedOf, watchStainMoved } from "../src/ui/stainMovedHeard";
import { spotButton, spotLabel, spotTrashSaid } from "../src/ui/stainSpot";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const NOTE_A: Extract<CarriedSpot, { app: "notes" }> = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const NOTE_B: Extract<CarriedSpot, { app: "notes" }> = { app: "notes", note: "n_def2" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
const entry = (value: string, ago: number, spots: CarriedSpot[], workspace = "test"): CarriedStain =>
  ({ value, origin: SITE, via: "Editor", workspace, at: NOW - ago, spots });

describe("the window's word of a rename (Labs: Stain)", () => {
  it("reads only two different workspace paths and a workspace, and drops every other field", () => {
    expect(stainMovedOf({ from: "docs/refund.md", path: "docs/refund-final.md", workspace: "w1", value: ADDR, site: SITE }))
      .toEqual({ workspace: "w1", from: "docs/refund.md", to: "docs/refund-final.md" });
    expect(stainMovedOf({ from: "docs/refund.md", path: "docs/refund.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf({ from: "../x.md", path: "y.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf({ from: "/etc/x", path: "y.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf({ from: "a\\b.md", path: "y.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf({ from: "C:/x.md", path: "y.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf({ from: "x.md", path: "docs//y.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf({ from: "x.md", path: "y\n.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf({ from: "x.md", path: "y.md" })).toBeUndefined();
    expect(stainMovedOf({ from: "x.md", path: "y.md", workspace: "" })).toBeUndefined();
    expect(stainMovedOf({ from: "x.md", to: "y.md", workspace: "w1" })).toBeUndefined();
    expect(stainMovedOf(["x.md", "y.md"])).toBeUndefined();
    expect(stainMovedOf(null)).toBeUndefined();
  });

  it("hears only its own command, and only a well-formed rename", () => {
    let listener: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const heard: unknown[] = [];
    const off = watchStainMoved({ on: (_ev, fn) => { listener = fn; return () => { listener = undefined; }; } }, (m) => heard.push(m));
    listener?.({ name: "labs.stain", args: { from: "a.md", path: "b.md", workspace: "w1" } });
    listener?.({ name: STAIN_MOVED_COMMAND, args: { from: "a.md", path: "a.md", workspace: "w1" } });
    listener?.({ name: STAIN_MOVED_COMMAND, args: { from: "a.md", path: "b.md", workspace: "w1" } });
    expect(heard).toEqual([{ workspace: "w1", from: "a.md", to: "b.md" }]);
    off();
    expect(listener).toBeUndefined();
  });

  it("follows only that workspace's kept files in storage, by the same rule as a run's own rename", async () => {
    const kv = new MemoryKv();
    await kv.set(STAIN_CARRY_KEY, [entry(ADDR, H, [NOTE_A, FILE_E, FILE_F], "w1"), entry("ops@harbourferries-claims.example", H, [FILE_E], "w2")]);
    expect(await moveCarriedIn(kv, "w1", "docs/old", "docs/2024", NOW)).toBe(1);
    expect(await moveCarriedIn(kv, "w1", "docs/refund.md", "docs/refund-final.md", NOW)).toBe(1);
    expect(await moveCarriedIn(kv, "w1", "nothing.md", "here.md", NOW)).toBe(0);
    const kept = cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW);
    expect(kept.find((e) => e.workspace === "w1")?.spots).toEqual([NOTE_A, { app: "editor", path: "docs/refund-final.md" }, { app: "files", path: "docs/2024/claims.txt" }]);
    expect(kept.find((e) => e.workspace === "w1")?.at).toBe(NOW - H);
    expect(kept.find((e) => e.workspace === "w2")?.spots).toEqual([FILE_E]);
  });

  it("the words of a note in Trash", () => {
    expect(spotButton(NOTE_A, true)).toBe("Note “Ferry refund” is in Trash");
    expect(spotLabel(NOTE_A, true)).toBe("Note “Ferry refund” is in Trash in Notes");
    expect(spotButton(NOTE_B, true)).toBe("Note is in Trash");
    expect(spotButton(FILE_E, true)).toBe("Open refund.md");
    expect(spotTrashSaid(NOTE_A)).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
    expect(spotTrashSaid(NOTE_B)).toBe("The note is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
  });
});

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const opened: unknown[] = [];
  const commands = new Set<(cmd: { name: string; args?: unknown }) => void>();
  const trash = { ids: [] as string[], fail: false };
  const ui = { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) };
  return {
    data, opened, ui, commands, trash,
    context: { workspace: "test" }, settings,
    on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => {
      if (ev !== "command") return () => undefined;
      commands.add(fn);
      return () => { commands.delete(fn); };
    },
    command(name: string, args: unknown) { for (const fn of [...commands]) fn({ name, args }); },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      const cur = data.get(a.key);
      if (JSON.stringify(cur) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
      if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
      else data.delete(a.key);
      return { swapped: true };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    invoke: async (a: string) => {
      if (a !== "notes.trash.list.v1") return { status: "ok", output: {} };
      if (trash.fail) throw new Error("Notes is not installed");
      return { status: "ok", output: { notes: trash.ids.map((id) => ({ id, title: "Kept title", text: "Kept text" })) } };
    },
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const LIST = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry("desk@harbourferries.example", 3 * H, [FILE_E], "other")];

async function setup(settings: Record<string, unknown>, kept: CarriedStain[] = LIST) {
  const s = stub(settings);
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  c.watchStainMoved();
  return { c, s };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const opens = () => [...root.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button")];
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const press = async (b: HTMLButtonElement | undefined) => {
  if (!b) throw new Error("no button");
  b.focus();
  await act(() => b.click());
  await settle();
};
const keptSpots = (s: ReturnType<typeof stub>, workspace = "test") =>
  cleanCarried(s.data.get(STAIN_CARRY_KEY), Date.now()).find((e) => e.workspace === workspace)?.spots;

describe("the memory sheet follows a rename the person made in Files (Labs: Stain)", () => {
  it("the window's word moves this workspace's kept file, the open sheet reads again and opens it at its new path", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    expect(opens().map((b) => b.textContent?.trim())).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-final.md", workspace: "test" });
    await settle();
    expect(keptSpots(s)).toEqual([NOTE_A, { app: "editor", path: "docs/refund-final.md" }]);
    // Another workspace's kept file of the same path stays where it was.
    expect(keptSpots(s, "other")).toEqual([FILE_E]);
    const file = opens()[1];
    expect(file?.textContent?.trim()).toBe("Open refund-final.md");
    expect(file?.getAttribute("aria-label")).toBe("Open refund-final.md in Editor, at docs/refund-final.md");
    await press(file);
    expect(s.opened).toEqual([{ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund-final.md" } }]);
    expect(status()).toBe("Opened docs/refund-final.md in Editor.");
  });

  it("a word for another workspace changes only that workspace, and a malformed or other command changes nothing", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "../escape.md", workspace: "test" });
    s.command("labs.stain", { from: "docs/refund.md", path: "docs/x.md", workspace: "test" });
    await settle();
    expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/x.md", workspace: "other" });
    await settle();
    expect(keptSpots(s, "other")).toEqual([{ app: "editor", path: "docs/x.md" }]);
    expect(keptSpots(s)).toEqual([NOTE_A, FILE_E]);
    expect(opens().map((b) => b.textContent?.trim())).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
  });

  it("with the lab off the word changes nothing", async () => {
    const { c, s } = await setup({});
    const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-final.md", workspace: "test" });
    await settle();
    expect(await c.noteStainMoved({ workspace: "test", from: "docs/refund.md", to: "docs/refund-final.md" })).toBe(0);
    expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
  });
});

describe("a note in Trash in the memory sheet (Labs: Stain)", () => {
  it("a press on a note Notes lists in its Trash says so, opens nothing and keeps the keyboard; only Notes' Trash list is asked", async () => {
    const { c, s } = await setup({ labsStain: true });
    s.trash.ids = ["n_zzz9", "n_abc1"];
    const invoke = vi.spyOn(s, "invoke");
    await show(c);
    const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
    const note = opens()[0];
    await press(note);
    expect(s.opened).toEqual([]);
    expect(note?.textContent?.trim()).toBe("Note “Ferry refund” is in Trash");
    expect(note?.getAttribute("aria-label")).toBe("Note “Ferry refund” is in Trash in Notes");
    expect(status()).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
    expect(document.activeElement).toBe(note);
    expect(invoke.mock.calls).toEqual([["notes.trash.list.v1", { limit: 500 }]]);
    // Nothing of the answer is kept: the Agent's storage is as it was.
    expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
    expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).not.toContain("Kept text");
    // A file's Open asks nothing of Notes.
    await press(opens()[1]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(s.opened).toEqual([{ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund.md" } }]);
  });

  it("restored in Notes, the next press opens it; a note not in Trash opens as before", async () => {
    const { c, s } = await setup({ labsStain: true });
    s.trash.ids = ["n_abc1"];
    await show(c);
    await press(opens()[0]);
    expect(s.opened).toEqual([]);
    s.trash.ids = [];
    await press(opens()[0]);
    expect(opens()[0]?.textContent?.trim()).toBe("Open note “Ferry refund”");
    expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
    expect(status()).toBe("Opened the note “Ferry refund” in Notes.");
  });

  it("when Notes cannot be asked, the Open opens as before", async () => {
    const { c, s } = await setup({ labsStain: true });
    s.trash.fail = true;
    await show(c);
    await press(opens()[0]);
    expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
  });

  it("with the lab off Notes is not asked", async () => {
    const { c, s } = await setup({});
    const invoke = vi.spyOn(s, "invoke");
    expect(await c.stainNoteInTrash("n_abc1")).toBeUndefined();
    expect(invoke).not.toHaveBeenCalled();
  });
});
