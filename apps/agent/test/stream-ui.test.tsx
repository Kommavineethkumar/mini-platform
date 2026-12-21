// @vitest-environment happy-dom
// The Stream view in a real DOM: off until the lab is on, then the workspace's notes by day with link cards, Lists that filter,
// a box that posts to Notes, plain words when Notes is missing, and the slot companions will reply in (part 2).
import { MiniApiError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import notesWorker from "../../notes/src/worker";
import { fakeCtx } from "../../notes/test/fake-ctx";
import { StreamView, type StreamViewMini } from "../src/ui/stream/Stream";

const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
const NOTES = [
  { id: "n_1", text: "Older thought #ideas", pinned: false, createdAt: at(8, 9), updatedAt: at(8, 9) },
  { id: "n_2", text: "Read [A post](https://blog.example.com/p) #reading #ideas", pinned: true, createdAt: at(9, 10), updatedAt: at(9, 10) },
  { id: "n_3", text: "Captured bit\n\n> — Source: [The page](https://www.site.com/x) · via Browser", pinned: false, createdAt: at(9, 11), updatedAt: at(9, 11) },
];

function stub(settings: Record<string, unknown>, invoke: (action: string, input: Record<string, unknown>) => unknown) {
  const listeners = new Map<string, ((v: unknown) => void)[]>();
  const calls: { action: string; input: Record<string, unknown> }[] = [];
  const mini = {
    settings,
    context: { workspace: "ws1" },
    on: (ev: string, cb: (v: unknown) => void) => {
      listeners.set(ev, [...(listeners.get(ev) ?? []), cb]);
      return () => {};
    },
    invoke: vi.fn(async (action: string, input: Record<string, unknown>) => {
      calls.push({ action, input });
      return invoke(action, input);
    }),
    request: vi.fn(async () => ({ status: "pending" })),
  } as unknown as StreamViewMini;
  const emit = (ev: string, v: unknown) => { for (const cb of listeners.get(ev) ?? []) cb(v); };
  return { mini, calls, emit };
}
const list = () => ({ status: "ok", output: { notes: NOTES }, invocation: "i" });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const now = () => at(9, 15);
function need<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing element");
  return v;
}

describe("stream view", () => {
  it("says in one line that it is off, and starts once the lab is turned on", async () => {
    const { mini, calls, emit } = stub({}, list);
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    expect(root.textContent).toBe("Stream is off. You can turn it on in Settings › Labs.");
    expect(calls).toHaveLength(0);
    await act(() => emit("settings", { labsStream: true }));
    await settle();
    expect(calls[0]?.action).toBe("notes.list.v1");
    expect(root.querySelector(".st-entries")).not.toBeNull();
  });

  it("goes back to the one-line off message, and stops reading notes, when the lab is turned off while it is open", async () => {
    const { mini, calls, emit } = stub({ labsStream: true }, list);
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    expect(root.querySelector(".st-entries")).not.toBeNull();
    const before = calls.length;
    await act(() => emit("settings", { labsStream: false }));
    await settle();
    expect(root.textContent).toBe("Stream is off. You can turn it on in Settings › Labs.");
    expect(root.querySelector("textarea")).toBeNull();
    expect(calls).toHaveLength(before);
  });

  it("says so, and keeps the box, when there are no notes yet", async () => {
    const { mini } = stub({ labsStream: true }, () => ({ status: "ok", output: { notes: [] }, invocation: "i" }));
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    expect(root.textContent).toContain("Nothing here yet. Write your first thought in the box below.");
    expect(need(root.querySelector<HTMLTextAreaElement>("textarea")).disabled).toBe(false);
  });

  it("says in plain words when Mini does not let the Agent read the notes", async () => {
    const { mini } = stub({ labsStream: true }, () => { throw new MiniApiError("forbidden", "no", 403); });
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    expect(root.querySelector(".st-note")?.textContent).toBe("Mini did not let the Agent read your notes, so there is nothing to show.");
  });

  it.each(["missing", "denied"] as const)("clears the old Lists rail when Notes is %s and rebuilds it from a fresh read", async (outcome) => {
    const { ctx } = fakeCtx();
    ctx.context.workspace = "ws1";
    let availability: "ready" | "failed" | typeof outcome = "ready";
    const { mini, calls } = stub({ labsStream: true }, async (action, input) => {
      if (action !== "notes.list.v1") throw new Error(`Unexpected Stream action: ${action}`);
      if (availability === "missing") throw new MiniApiError("not_found", "Notes isn't installed", 404);
      if (availability === "denied") throw new MiniApiError("forbidden", "Notes refused the read", 403);
      if (availability === "failed") throw new Error("Temporary failure");
      const output = await notesWorker["notes.list.v1"](input as Parameters<typeof notesWorker["notes.list.v1"]>[0], ctx);
      return { status: "ok", output, invocation: "i" };
    });
    let time = at(9, 14);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => time);
    const refresh = async () => {
      time += 6_000;
      await act(() => { window.dispatchEvent(new Event("focus")); });
      await settle();
    };
    const lists = () => [...root.querySelectorAll(".st-lists button")].map((button) => button.getAttribute("aria-label"));
    const entries = () => [...root.querySelectorAll(".st-text")].map((el) => el.textContent);
    try {
      const first = await notesWorker["notes.create.v1"]({ text: "First note #original" }, ctx);
      await act(() => { render(<StreamView mini={mini} now={now} />, root); });
      await settle();
      expect(entries()).toEqual(["First note #original"]);
      expect(lists()).toEqual(["All, 1 entry", "#original, 1 entry"]);

      availability = "failed";
      await refresh();
      expect(entries()).toEqual(["First note #original"]);
      expect(lists()).toEqual(["All, 1 entry", "#original, 1 entry"]);

      availability = outcome;
      await refresh();
      expect(root.querySelector(".st-note")?.textContent).toContain(outcome === "missing" ? "Notes is not installed here." : "Mini did not let the Agent read your notes");
      expect(need(root.querySelector("textarea")).disabled).toBe(outcome === "missing");
      expect(entries()).toEqual([]);
      expect(lists()).toEqual(["All, 0 entries"]);

      await notesWorker["notes.delete.v1"]({ id: first.id }, ctx);
      await notesWorker["notes.create.v1"]({ text: "Fresh note #new" }, ctx);
      availability = "ready";
      await refresh();
      expect(need(root.querySelector("textarea")).disabled).toBe(false);
      expect(entries()).toEqual(["Fresh note #new"]);
      expect(lists()).toEqual(["All, 1 entry", "#new, 1 entry"]);
      expect(calls.map((call) => call.action)).toEqual(["notes.list.v1", "notes.list.v1", "notes.list.v1", "notes.list.v1"]);
    } finally {
      clock.mockRestore();
    }
  });

  it("shows the notes by day, oldest first, with times and link cards", async () => {
    const { mini } = stub({ labsStream: true }, list);
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    expect([...root.querySelectorAll(".st-day-head")].map((h) => h.textContent)).toEqual(["Yesterday", "Today"]);
    expect([...root.querySelectorAll(".st-text")].map((t) => t.textContent)).toEqual(["Older thought #ideas", "Read [A post](https://blog.example.com/p) #reading #ideas", "Captured bit"]);
    expect(root.querySelectorAll("time.st-time")).toHaveLength(3);
    const cards = [...root.querySelectorAll<HTMLAnchorElement>("a.st-card")];
    expect(cards.map((a) => [a.getAttribute("href"), a.textContent])).toEqual([
      ["https://blog.example.com/p", "A postblog.example.com"],
      ["https://www.site.com/x", "The pagesite.com"],
    ]);
    for (const a of cards) { expect(a.target).toBe("_blank"); expect(a.rel).toContain("noopener"); }
    expect(root.querySelector(".st-from")?.textContent).toBe("Sent from Browser");
  });

  it("lists tags with counts and filters the stream from the keyboard", async () => {
    const { mini } = stub({ labsStream: true }, list);
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("nav[aria-label='Lists'] button")];
    expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(["All, 3 entries", "#ideas, 2 entries", "#reading, 1 entry"]);
    expect(buttons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    expect(buttons().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    need(buttons()[0]).focus();
    await act(() => { need(buttons()[0]).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(buttons()[1]);
    await act(() => { need(buttons()[2]).click(); });
    expect(root.querySelectorAll(".st-entry")).toHaveLength(1);
    expect(need(buttons()[2]).getAttribute("aria-pressed")).toBe("true");
    await act(() => { need(buttons()[0]).click(); });
    expect(root.querySelectorAll(".st-entry")).toHaveLength(3);
  });

  it("stays on All when a vanished list comes back later", async () => {
    let notes = NOTES;
    const { mini } = stub({ labsStream: true }, () => ({ status: "ok", output: { notes }, invocation: "i" }));
    let time = at(9, 15);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => time);
    const refresh = async () => {
      time += 6_000;
      await act(() => { window.dispatchEvent(new Event("focus")); });
      await settle();
    };
    const selected = () => root.querySelector("nav[aria-label='Lists'] button[aria-pressed='true']")?.getAttribute("aria-label");
    try {
      await act(() => { render(<StreamView mini={mini} now={now} />, root); });
      await settle();
      await act(() => { need(root.querySelector<HTMLButtonElement>("button[aria-label='#reading, 1 entry']")).click(); });
      expect(selected()).toBe("#reading, 1 entry");

      notes = NOTES.filter((note) => note.id !== "n_2");
      await refresh();
      expect(selected()).toBe("All, 2 entries");

      notes = [...notes, { id: "n_4", text: "Another page #reading", pinned: false, createdAt: at(9, 14), updatedAt: at(9, 14) }];
      await refresh();
      expect(selected()).toBe("All, 3 entries");
      expect(root.querySelectorAll(".st-entry")).toHaveLength(3);

      await act(() => { need(root.querySelector<HTMLButtonElement>("button[aria-label='#reading, 1 entry']")).click(); });
      expect(selected()).toBe("#reading, 1 entry");
      expect(root.querySelector(".st-text")?.textContent).toBe("Another page #reading");
    } finally {
      clock.mockRestore();
    }
  });

  it("posts what you write to Notes and adds it to the stream", async () => {
    const { mini, calls } = stub({ labsStream: true }, (action, input) => action === "notes.create.v1"
      ? { status: "ok", output: { id: "n_4", note: { id: "n_4", text: `${input.text}\n\n> — Source: Stream`, pinned: false, createdAt: at(9, 14), updatedAt: at(9, 14) } }, invocation: "i" }
      : list());
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
    expect(root.querySelector(`label[for="${box.id}"]`)?.textContent).toBe("What are you thinking?");
    const post = need(root.querySelector<HTMLButtonElement>("form button[type='submit']"));
    expect(post.disabled).toBe(true);
    await act(() => { box.value = "New idea #ideas"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(post.disabled).toBe(false);
    await act(() => { post.click(); });
    await settle();
    expect(calls.find((c) => c.action === "notes.create.v1")?.input).toMatchObject({ text: "New idea #ideas", app: "Stream", expectedWorkspace: "ws1" });
    expect([...root.querySelectorAll(".st-text")].at(-1)?.textContent).toBe("New idea #ideas");
    expect(root.querySelectorAll(".st-from")).toHaveLength(1);
    expect(box.value).toBe("");
    expect(root.querySelector("nav[aria-label='Lists'] button[aria-label^='#ideas']")?.getAttribute("aria-label")).toBe("#ideas, 3 entries");
  });

  it.each(["Another thought", "First thought"])("keeps a newer draft (%s) when the first note is saved", async (next) => {
    const { ctx } = fakeCtx();
    ctx.context.workspace = "ws1";
    const savedNotes = async () => (await notesWorker["notes.list.v1"]({ limit: 200 }, ctx)).notes;
    const noteText = (wording: string) => `${wording}\n\n> — Source: Stream`;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const { mini, calls } = stub({ labsStream: true }, async (action, input) => {
      if (action === "notes.list.v1") return { status: "ok", output: { notes: await savedNotes() }, invocation: "i" };
      if (action !== "notes.create.v1") throw new Error(`Unexpected Stream action: ${action}`);
      // Delay the response, not the write: after Notes saves it, the compose box is still waiting.
      const output = await notesWorker["notes.create.v1"](input as Parameters<typeof notesWorker["notes.create.v1"]>[0], ctx);
      await pending;
      return { status: "ok", output, invocation: "i" };
    });
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
    const type = (value: string) => act(() => { box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await type("First thought");
    const post = need(root.querySelector<HTMLButtonElement>(".st-composer button[type='submit']"));
    await act(() => { post.click(); });
    expect(post.disabled).toBe(true);
    expect((await savedNotes()).map((n) => n.text)).toEqual([noteText("First thought")]);
    await type("");
    await type(next);
    await act(() => finish());
    await settle();
    expect(calls.filter((c) => c.action === "notes.create.v1").map((c) => c.input.text)).toEqual(["First thought"]);
    const first = await savedNotes();
    expect(first.map((n) => n.text)).toEqual([noteText("First thought")]);
    expect(root.querySelectorAll(".st-entry")).toHaveLength(1);
    expect(box.value).toBe(next);
    expect(post.disabled).toBe(false);

    await act(() => { post.click(); });
    await settle();
    const both = await savedNotes();
    expect(both.map((n) => n.text).sort()).toEqual(["First thought", next].map(noteText).sort());
    expect(new Set(both.map((n) => n.id)).size).toBe(2);
    expect(both).toContainEqual(first[0]);
    expect(root.querySelectorAll(".st-entry")).toHaveLength(2);
    expect(box.value).toBe("");
  });

  it("keeps a confirmed note when an earlier refresh finishes, but honors a fresh removal", async () => {
    const { ctx } = fakeCtx();
    ctx.context.workspace = "ws1";
    const savedNotes = () => notesWorker["notes.list.v1"]({ limit: 200 }, ctx);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    const { mini, calls } = stub({ labsStream: true }, async (action, input) => {
      if (action === "notes.list.v1") {
        const read = ++reads;
        const output = await savedNotes();
        if (read === 2) await held;
        return { status: "ok", output, invocation: "i" };
      }
      if (action !== "notes.create.v1") throw new Error(`Unexpected Stream action: ${action}`);
      const output = await notesWorker["notes.create.v1"](input as Parameters<typeof notesWorker["notes.create.v1"]>[0], ctx);
      return { status: "ok", output, invocation: "i" };
    });

    let time = at(9, 14);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => time);
    const refresh = async () => {
      time += 6_000;
      await act(() => { window.dispatchEvent(new Event("focus")); });
      await settle();
    };
    const entries = () => [...root.querySelectorAll(".st-text")].map((el) => el.textContent);
    try {
      await notesWorker["notes.create.v1"]({ text: "Already in Notes" }, ctx);
      await act(() => { render(<StreamView mini={mini} now={now} />, root); });
      await settle();
      expect(entries()).toEqual(["Already in Notes"]);
      await refresh();
      expect(reads).toBe(2);

      const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
      await act(() => { box.value = "A just-posted note"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => { need(root.querySelector<HTMLButtonElement>("form button[type='submit']")).click(); });
      await settle();
      const created = need((await savedNotes()).notes.find((note) => note.text.startsWith("A just-posted note")));
      expect(entries()).toEqual(["Already in Notes", "A just-posted note"]);

      await act(() => release());
      await settle();
      expect(entries()).toEqual(["Already in Notes", "A just-posted note"]);
      expect(calls.filter((c) => c.action === "notes.create.v1")).toHaveLength(1);

      await refresh();
      expect(entries()).toEqual(["Already in Notes", "A just-posted note"]);

      await notesWorker["notes.delete.v1"]({ id: created.id }, ctx);
      await refresh();
      expect(reads).toBe(4);
      expect(entries()).toEqual(["Already in Notes"]);
    } finally {
      clock.mockRestore();
      release();
    }
  });

  it.each(["stale snapshot", "transient error", "unmounted", "denied"] as const)("handles an ID-only Post overlapping a %s read", async (outcome) => {
    const { ctx } = fakeCtx();
    ctx.context.workspace = "ws1";
    const savedNotes = () => notesWorker["notes.list.v1"]({ limit: 200 }, ctx);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    let heldSnapshot: string[] | undefined;
    const { mini, calls } = stub({ labsStream: true }, async (action, input) => {
      if (action === "notes.list.v1") {
        const read = ++reads;
        const output = await savedNotes();
        if (read === 2) {
          heldSnapshot = output.notes.map((note) => note.text);
          await held;
          if (outcome === "transient error") throw new Error("Notes read temporarily failed");
          if (outcome === "denied") return { status: "denied", error: { code: "denied_by_rule", message: "no" }, invocation: "i" };
        }
        return { status: "ok", output, invocation: "i" };
      }
      if (action !== "notes.create.v1") throw new Error(`Unexpected Stream action: ${action}`);
      const { id } = await notesWorker["notes.create.v1"](input as Parameters<typeof notesWorker["notes.create.v1"]>[0], ctx);
      return { status: "ok", output: { id }, invocation: "i" };
    });
    let time = at(9, 14);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => time);
    const entries = () => [...root.querySelectorAll(".st-text")].map((el) => el.textContent);
    try {
      await notesWorker["notes.create.v1"]({ text: "Already in Notes" }, ctx);
      await act(() => { render(<StreamView mini={mini} now={now} />, root); });
      await settle();
      expect(entries()).toEqual(["Already in Notes"]);

      time += 6_000;
      await act(() => { window.dispatchEvent(new Event("focus")); });
      await settle();
      expect(reads).toBe(2);
      expect(heldSnapshot).toEqual(["Already in Notes"]);

      const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
      await act(() => { box.value = "An ID-only post"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => { need(root.querySelector<HTMLButtonElement>("form button[type='submit']")).click(); });
      await settle();
      expect(box.value).toBe("");
      const stored = (await savedNotes()).notes.filter((note) => note.text.startsWith("An ID-only post"));
      expect(stored).toHaveLength(1);
      const id = need(stored[0]).id;
      expect(reads).toBe(2);
      expect(entries()).toEqual(["Already in Notes"]);

      if (outcome === "unmounted") await act(() => { render(null, root); });
      await act(() => release());
      await settle();
      if (outcome === "unmounted" || outcome === "denied") {
        expect(reads).toBe(2);
        expect(entries()).toEqual([]);
      } else {
        expect(reads).toBe(3);
        expect(entries()).toEqual(["Already in Notes", "An ID-only post"]);
        expect([...root.querySelectorAll(".st-entry")].filter((el) => el.id === `st-e-${id}`)).toHaveLength(1);
      }
      expect(calls.filter((c) => c.action === "notes.create.v1")).toHaveLength(1);
    } finally {
      clock.mockRestore();
      release();
    }
  });

  it("does not post on IME confirmation or held shortcut repeats", async () => {
    const { mini, calls } = stub({ labsStream: true }, list);
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
    await act(() => { box.value = "Draft"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    for (const flags of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
      const key = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true });
      Object.defineProperties(key, Object.getOwnPropertyDescriptors(flags));
      await act(() => { box.dispatchEvent(key); });
      expect(calls.some((c) => c.action === "notes.create.v1")).toBe(false);
      expect(key.defaultPrevented).toBe("repeat" in flags);
    }
    expect(box.value).toBe("Draft");
  });

  it("keeps the text and says so when a post is refused", async () => {
    const { mini } = stub({ labsStream: true }, (action) => action === "notes.create.v1" ? { status: "denied", error: { code: "denied_by_rule", message: "no" }, invocation: "i" } : list());
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
    await act(() => { box.value = "Keep me"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, metaKey: true, bubbles: true })); });
    await settle();
    expect(box.value).toBe("Keep me");
    expect(root.querySelector(".st-hint")?.textContent).toBe("Mini did not let the Agent add this to Notes. Your text is still in the box.");
  });

  it("says in plain words when Notes is not installed", async () => {
    const { mini } = stub({ labsStream: true }, () => { throw new MiniApiError("not_found", "No installed app provides notes.list.v1 here.", 404); });
    await act(() => { render(<StreamView mini={mini} now={now} />, root); });
    await settle();
    expect(root.querySelector(".st-note")?.textContent).toBe("Stream shows your notes, and Notes is not installed here. Install Notes to start your stream.");
    expect(need(root.querySelector<HTMLTextAreaElement>("textarea")).disabled).toBe(true);
  });

  it("leaves a slot under each entry and in the rail for companions", async () => {
    const { mini } = stub({ labsStream: true }, list);
    await act(() => { render(<StreamView mini={mini} now={now} renderReplies={(e) => (e.id === "n_2" ? <p class="reply">A reply</p> : null)} railExtra={<section aria-label="Companions" />} />, root); });
    await settle();
    expect(root.querySelectorAll(".st-replies")).toHaveLength(1);
    expect(root.querySelector(".st-replies .reply")?.textContent).toBe("A reply");
    expect(root.querySelector("nav[aria-label='Lists'] section[aria-label='Companions']")).not.toBeNull();
  });
});
