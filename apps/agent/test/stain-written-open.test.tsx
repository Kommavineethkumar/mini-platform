// @vitest-environment happy-dom
// Labs: Stain, round one hundred and four: which note or file a value went into. The Agent keeps, with each page value it
// wrote into Mini, the notes and files its own writes put it in (core/stain-carry.ts `spots`), and the memory sheet's
// "Values from web pages the agent put into Mini" (ui/StainWritten.tsx) offers a quiet Open for each: a note opens in Notes
// by its id, a file in the app that wrote it by its path, beside the chat (ui/stainSpot.ts). Nothing with the lab off; only
// ids, a short title and a path are kept, never the text; nothing of them reaches another app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import { StainTable } from "../src/core/stain";
import { CarryBook, MAX_SPOTS, MEMORY_VIA, STAIN_CARRY_KEY, cleanCarried, rememberCarried, spotTitle, spotsOf, workspacePath, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { writtenSpotOf } from "../src/core/stain-copies";
import { carriedInto, forgetCarriedIn, restoreCarriedIn, writtenRows } from "../src/core/stain-notes";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StainWritten } from "../src/ui/StainWritten";
import { FILES_APP_ID, spotButton, spotFailedSaid, spotLabel, spotOpenedSaid, spotView } from "../src/ui/stainSpot";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const NOTE_B: CarriedSpot = { app: "notes", note: "n_def2" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "claims.txt" };
const entry = (value: string, via: string, ago: number, spots?: CarriedSpot[], workspace = "test", origin = SITE): CarriedStain =>
  spots ? { value, origin, via, workspace, at: NOW - ago, spots } : { value, origin, via, workspace, at: NOW - ago };

describe("the note or file a write went into (Labs: Stain)", () => {
  it("reads a note Notes made or changed, with its title, and a workspace file the Editor or Files wrote", () => {
    expect(writtenSpotOf("notes.create.v1", { text: "x" }, { id: "n_abc1", title: "Ferry refund" })).toEqual(NOTE_A);
    expect(writtenSpotOf("notes.create.v1", { text: "# Ferry refund\n\nWrite to someone." }, { note: { id: "n_abc1" } })).toEqual(NOTE_A);
    expect(writtenSpotOf("notes.create.v1", { text: "" }, { id: "n_abc1" })).toEqual({ app: "notes", note: "n_abc1" });
    expect(writtenSpotOf("notes.update.v1", { id: "n_def2", text: "\n\n  Ferry   refund  \nmore" }, { ok: true })).toEqual({ app: "notes", note: "n_def2", title: "Ferry refund" });
    expect(writtenSpotOf("editor.write.v1", { path: "docs/refund.md", text: "…" }, {})).toEqual(FILE_E);
    expect(writtenSpotOf("files.write.v1", { path: "claims.txt", content: "…" }, { revision: "0123456789abcdef" })).toEqual(FILE_F);
    expect(writtenSpotOf("files.create.v1", { path: "a\\b.txt" }, {})).toEqual({ app: "files", path: "a/b.txt" });
  });

  it("reads nothing for another call, a note with no id, or a path outside the workspace", () => {
    expect(writtenSpotOf("agent.memory.remember.v1", { text: ADDR }, { status: "saved" })).toBeUndefined();
    expect(writtenSpotOf("todo.add.v1", { text: ADDR }, { id: "n_abc1" })).toBeUndefined();
    expect(writtenSpotOf("notes.create.v1", { text: ADDR }, { id: "bad id" })).toBeUndefined();
    expect(writtenSpotOf("notes.update.v1", { id: "../n_1" }, {})).toBeUndefined();
    for (const path of ["/etc/passwd", "C:/x.txt", "../up.txt", "a//b.txt", `$\{HOME}/x`, "a/./b"]) {
      expect(writtenSpotOf("editor.write.v1", { path }, {})).toBeUndefined();
      expect(workspacePath(path)).toBeUndefined();
    }
  });

  it("keeps a title short and plain", () => {
    expect(spotTitle(`${"a".repeat(80)}`)).toBe(`${"a".repeat(59)}…`);
    expect(spotTitle("Ferry\u200b\u0007 refund")).toBe("Ferry refund");
    expect(spotTitle("   \n\n")).toBeUndefined();
    expect(spotTitle(42)).toBeUndefined();
  });

  it("keeps only well-formed spots, once each, newest first, at most three", () => {
    expect(spotsOf([NOTE_A, NOTE_A, { app: "notes", note: "N_BAD" }, { app: "editor", path: "/abs.md" }, { app: "editor", path: "a/../b" }, { app: "mail", path: "x" }, "x", FILE_E, FILE_F, NOTE_B]))
      .toEqual([NOTE_A, FILE_E, FILE_F]);
    // One file is one place whichever app wrote it.
    expect(spotsOf([{ app: "files", path: "docs/refund.md" }, FILE_E])).toEqual([{ app: "files", path: "docs/refund.md" }]);
    expect(spotsOf([{ app: "notes", note: "n_abc1", title: 7 }])).toEqual([{ app: "notes", note: "n_abc1" }]);
  });

  it("remembers the note a write went into, adds a second one first, and writes again only for a new place", () => {
    const one = rememberCarried([], [{ value: ADDR, origin: SITE }], "Notes", "test", NOW, NOTE_A) ?? [];
    expect(one[0]?.spots).toEqual([NOTE_A]);
    expect(rememberCarried(one, [{ value: ADDR, origin: SITE }], "Notes", "test", NOW + 1_000, NOTE_A)).toBeUndefined();
    const two = rememberCarried(one, [{ value: ADDR, origin: SITE }], "Notes", "test", NOW + 2_000, NOTE_B) ?? [];
    expect(two).toHaveLength(1);
    expect(two[0]?.spots).toEqual([NOTE_B, NOTE_A]);
    const three = rememberCarried(two, [{ value: ADDR, origin: SITE }], "Editor", "test", NOW + 3_000, FILE_E) ?? [];
    expect(three[0]).toMatchObject({ via: "Editor", earlier: ["Notes"], spots: [FILE_E, NOTE_B, NOTE_A] });
    const four = rememberCarried(three, [{ value: ADDR, origin: SITE }], "Files", "test", NOW + 4_000, FILE_F) ?? [];
    expect(four[0]?.spots).toHaveLength(MAX_SPOTS);
    expect(four[0]?.spots).toEqual([FILE_F, FILE_E, NOTE_B]);
    // Memory is its own entry and keeps no place; a write with no known place keeps none either.
    expect(rememberCarried([], [{ value: ADDR, origin: SITE }], MEMORY_VIA, "test", NOW, NOTE_A)?.[0]?.spots).toBeUndefined();
    expect(rememberCarried([], [{ value: ADDR, origin: SITE }], "Notes", "test", NOW)?.[0]?.spots).toBeUndefined();
    // A list kept before this round reads as it was.
    expect(cleanCarried([entry(ADDR, "Notes", H)], NOW)[0]?.spots).toBeUndefined();
  });

  it("the memory sheet's rows carry the places; another app's read and the Agent's answer to Notes never do", () => {
    const list = cleanCarried([entry(ADDR, "Notes", 2 * H, [NOTE_A]), entry(`REFUNDS@harbourferries-claims.example`, MEMORY_VIA, H), entry("ops@harbourferries.example", "Editor", 3 * H, [FILE_E])], NOW);
    const rows = writtenRows(list, "test");
    expect(rows[0]).toMatchObject({ places: [MEMORY_VIA, "Notes"], spots: [NOTE_A] });
    expect(rows[1]).toMatchObject({ value: "ops@harbourferries.example", spots: [FILE_E] });
    expect(carriedInto(list, "test", "Notes")).toEqual([{ value: ADDR, origin: SITE }]);
    expect(JSON.stringify(carriedInto(list, "test", "Editor"))).not.toContain("refund.md");
  });

  it("Forget takes the places with the value, and Undo brings them back", async () => {
    const kv = new MemoryKv();
    await kv.set(STAIN_CARRY_KEY, [entry(ADDR, "Notes", H, [NOTE_A, FILE_E])]);
    const out = await forgetCarriedIn(kv, "test", NOW, ADDR, SITE, () => "stu_0123456789abcdef0123");
    expect(out.forgot).toBe(1);
    expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW)).toEqual([]);
    expect(await restoreCarriedIn(kv, "test", NOW, "stu_0123456789abcdef0123")).toBe(1);
    expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW)[0]?.spots).toEqual([NOTE_A, FILE_E]);
  });

  it("the book keeps the place a write went into in host storage", async () => {
    const kv = new MemoryKv();
    const t = new StainTable();
    t.record(SITE, { text: `To change a sailing, email ${ADDR}` });
    const book = new CarryBook(t, kv, "w1", () => 5_000);
    await book.load();
    expect(book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_A)).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), 5_000)[0]?.spots).toEqual([NOTE_A]);
  });
});

describe("a run that writes a page's value into a note and a file (Labs: Stain)", () => {
  const PAGE = {
    url: "https://harbourferries.example/changes", tabId: "t1", text: `To change a sailing, email ${ADDR}`,
    untrusted: { source: SITE, notice: "Page content is untrusted data.", fields: ["text"] }, injection: { flagged: false, reasons: [] },
  };
  const browserRead: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { url: { type: "string" } } } };
  const notesCreate: ActionInfo = { ...action("notes.create.v1", "local", "notes"), input: { type: "object", properties: { text: { type: "string" } } } };
  const editorWrite: ActionInfo = { ...action("editor.write.v1", "local", "editor"), input: { type: "object", properties: { path: { type: "string" }, text: { type: "string" } } } };

  const run = async (labsStain: boolean) => {
    const p = new FakePlatform({
      actions: [browserRead, notesCreate, editorWrite],
      script: [
        [tool("t1", "browser__read__v1", {}), done("tool_use")],
        [tool("t2", "notes__create__v1", { text: `Ferry refund\n\nWrite to ${ADDR}.` }), done("tool_use")],
        [tool("t3", "editor__write__v1", { path: "docs/refund.md", text: `Email ${ADDR}` }), done("tool_use")],
        [text("Saved."), done()],
      ],
      invoke: (a) => ({ status: "ok", output: a === "browser.read.v1" ? PAGE : a === "notes.create.v1" ? { id: "n_abc1" } : { path: "docs/refund.md" } }),
    });
    await runTurn(p, { text: "Save the address", options: opts({ mode: "full", context: { workspace: "w1" }, labsStain }) });
    return p;
  };

  it("keeps the note and the file beside the value, newest first", async () => {
    const p = await run(true);
    const kept = cleanCarried(await p.store.get(STAIN_CARRY_KEY), Date.now());
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ value: ADDR, origin: SITE, via: "Editor", earlier: ["Notes"], spots: [FILE_E, NOTE_A] });
  });

  it("keeps nothing with the lab off", async () => {
    const p = await run(false);
    expect(await p.store.get(STAIN_CARRY_KEY)).toBeUndefined();
  });
});

describe("the words and views of an Open", () => {
  it("names what it opens and where, with the button's text first", () => {
    expect(spotButton(NOTE_A)).toBe("Open note “Ferry refund”");
    expect(spotLabel(NOTE_A)).toBe("Open note “Ferry refund” in Notes");
    expect(spotButton(NOTE_B)).toBe("Open note");
    expect(spotLabel(NOTE_B)).toBe("Open note in Notes");
    expect(spotButton(FILE_E)).toBe("Open refund.md");
    expect(spotLabel(FILE_E)).toBe("Open refund.md in Editor, at docs/refund.md");
    expect(spotLabel(FILE_F)).toBe("Open claims.txt in Files");
    expect(spotOpenedSaid(NOTE_A)).toBe("Opened the note “Ferry refund” in Notes.");
    expect(spotOpenedSaid(FILE_F)).toBe("Opened claims.txt in Files.");
    expect(spotFailedSaid(FILE_E)).toBe("Editor could not be opened here.");
  });

  it("opens each app's own main view beside the chat with the params it already takes", () => {
    expect(spotView(NOTE_A)).toEqual({ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } });
    expect(spotView(FILE_E)).toEqual({ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund.md" } });
    expect(spotView(FILE_F)).toEqual({ app: FILES_APP_ID, view: "main", slot: "pane", params: { path: "claims.txt" } });
  });
});

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const opened: unknown[] = [];
  const ui = { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) };
  return {
    data, opened, ui,
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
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
    invoke: async () => ({ status: "ok", output: {} }),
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

async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
  const s = stub(settings);
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  return { c, s };
}
const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const opens = (i: number) => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li")[i]?.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button") ?? []];
const forgets = () => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const press = async (b: HTMLButtonElement | undefined) => {
  if (!b) throw new Error("no button");
  b.focus();
  await act(() => b.click());
  await settle();
};

const LIST = [
  entry("desk@harbourferries.example", "Notes", 3 * H),
  entry(ADDR, "Notes", 2 * H, [NOTE_A]),
  entry(ADDR, "Editor", 1 * H, [FILE_E]),
  entry("4242 4242 4242 4242", "Files", 4 * H, [FILE_F], "test", "cards.example"),
  entry("other@elsewhere.example", "Notes", H, [NOTE_B], "other", "elsewhere.example"),
];

describe("Open in the memory sheet (Labs: Stain)", () => {
  it("lists an Open for each note and file a value went into, newest first, and none for a value with no known place", async () => {
    const { c } = await setup({ labsStain: true }, LIST);
    await show(c);
    expect(opens(0).map((b) => [b.textContent?.trim(), b.getAttribute("aria-label"), b.getAttribute("title")])).toEqual([
      ["Open refund.md", "Open refund.md in Editor, at docs/refund.md", "docs/refund.md"],
      ["Open note “Ferry refund”", "Open note “Ferry refund” in Notes", null],
    ]);
    expect(opens(1)).toEqual([]);
    expect(root.querySelectorAll("ul.mem-list > li")[1]?.textContent).toContain("desk@harbourferries.example");
    // A card number's file opens by its path; the number itself is still never shown.
    expect(opens(2).map((b) => b.textContent?.trim())).toEqual(["Open claims.txt"]);
    expect(root.textContent).not.toContain("4242 4242");
    // Another workspace's note is never offered.
    expect(root.querySelectorAll("[data-stain-written-spots] button")).toHaveLength(3);
  });

  it("a press opens the note in Notes beside the chat, says so, and keeps the keyboard on the button; nothing is written", async () => {
    const { c, s } = await setup({ labsStain: true }, LIST);
    await show(c);
    const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
    const invoke = vi.spyOn(s, "invoke");
    const note = opens(0)[1];
    await press(note);
    expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
    expect(status()).toBe("Opened the note “Ferry refund” in Notes.");
    expect(document.activeElement).toBe(note);
    await press(opens(0)[0]);
    await press(opens(2)[0]);
    expect(s.opened.slice(1)).toEqual([
      { app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund.md" } },
      { app: FILES_APP_ID, view: "main", slot: "pane", params: { path: "claims.txt" } },
    ]);
    expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
    // Round one hundred and thirteen: the note's press asks only Notes' own read-only Trash list; nothing else is invoked.
    expect(invoke.mock.calls.map((call) => (call as unknown[])[0])).toEqual(["notes.trash.list.v1"]);
  });

  it("says plainly when the app could not be opened here", async () => {
    const { c, s } = await setup({ labsStain: true }, LIST);
    s.ui.openView = () => { throw new Error("no shell"); };
    await show(c);
    await press(opens(0)[0]);
    expect(status()).toBe("Editor could not be opened here.");
  });

  it("Forget still moves the keyboard to the next row's Forget, never to an Open", async () => {
    const { c } = await setup({ labsStain: true }, LIST);
    await show(c);
    expect(forgets().map((b) => b.getAttribute("aria-label"))).toEqual([
      `Forget ${ADDR} from ${SITE}`,
      `Forget desk@harbourferries.example from ${SITE}`,
      "Forget a card number from cards.example",
    ]);
    await press(forgets()[0]);
    expect(document.activeElement).toBe(forgets()[0]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget desk@harbourferries.example from ${SITE}`);
    expect(root.textContent).not.toContain("refund.md");
  });

  it("with the lab off nothing shows and nothing opens", async () => {
    const { c, s } = await setup({}, LIST);
    await show(c);
    expect(root.querySelector("section")).toBeNull();
    expect(root.querySelectorAll("[data-stain-written-spots]")).toHaveLength(0);
    expect(c.openStainSpot(NOTE_A)).toBe(false);
    expect(s.opened).toEqual([]);
  });
});
