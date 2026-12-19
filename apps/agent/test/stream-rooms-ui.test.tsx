// @vitest-environment happy-dom
// Round fourteen of Stream in a real DOM. Gathered highlights: a note the Browser's rail sent to Notes shows as its passages in
// their colours under the page, with a link that opens only when pressed. A stream per Room: in a Room, "This room" shows only
// what was written there, a post is recorded as written there, and a companion's echoes never reach an entry walled in
// another Room. With no Room nothing changes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPLIES_KEY, STREAM_TOPIC, type StreamReply } from "../src/core/stream/companions";
import { NOTE_MARKS } from "../src/core/stream/highlights";
import { ROOMS_KEY, type NoteRoom } from "../src/core/stream/rooms";
import type { Conversation } from "../src/core/types";
import { StreamWithCompanions, type StreamCompanionsMini } from "../src/ui/stream/Companions";

const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
const A = { id: "rm_aaaa1111", name: "Client Atlas" };
const B = { id: "rm_bbbb2222", name: "Client Birch" };
const HIGHLIGHTS = [
  "Highlights: Walden", "",
  `> ${NOTE_MARKS.pink} live deliberately.`, "", "The point of the book.", "",
  `> ${NOTE_MARKS.green} Time is but the stream`, "",
  "#highlights", "", "> — Source: [Walden](https://b.example/walden) · via Browser",
].join("\n");
const NOTES = [
  { id: "n_a", text: "Atlas kickoff on Friday #work", pinned: false, createdAt: at(8, 9), updatedAt: at(8, 9) },
  { id: "n_b", text: "Birch budget is tight", pinned: false, createdAt: at(8, 10), updatedAt: at(8, 10) },
  { id: "n_s", text: "Sleep earlier this week", pinned: false, createdAt: at(8, 11), updatedAt: at(8, 11) },
  { id: "n_h", text: HIGHLIGHTS, pinned: false, createdAt: at(9, 9), updatedAt: at(9, 9) },
];
const RECORD: NoteRoom[] = [{ noteId: "n_a", room: A.id, roomName: A.name, at: 1 }, { noteId: "n_b", room: B.id, roomName: B.name, at: 2 }];
const scout: Conversation = {
  id: "bot_scout", title: "Scout", createdAt: at(8, 8), updatedAt: at(8, 8), items: [], history: [], bot: true, titleSet: true, botMode: "read",
  botTriggers: [{ id: "stream-entry", kind: "event", label: "New Stream entry", enabled: true, eventTopic: STREAM_TOPIC }],
};
// Under the Atlas entry, Scout points at the Birch entry (walled from Atlas) and the shared one.
const REPLY: StreamReply = { noteId: "n_a", botId: "bot_scout", botName: "Scout", summary: "Two things this touches", text: "See [[n_b]] and [[n_s]].", at: at(8, 12), runId: "run_1" };

function stub(o: { room?: typeof A | null; record?: NoteRoom[] } = {}) {
  const kv = new Map<string, unknown>();
  kv.set("conversations", [{ id: scout.id, title: scout.title, updatedAt: scout.updatedAt, bot: true }]);
  kv.set(`conv:${scout.id}`, scout);
  kv.set(REPLIES_KEY, [REPLY]);
  if (o.record) kv.set(ROOMS_KEY, o.record);
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const listeners = new Map<string, ((v: unknown) => void)[]>();
  const calls: { action: string; input: Record<string, unknown> }[] = [];
  const mini = {
    settings: { labsStream: true },
    context: { workspace: "ws1" },
    room: o.room ?? null,
    on: (ev: string, cb: (v: unknown) => void) => {
      listeners.set(ev, [...(listeners.get(ev) ?? []), cb]);
      return () => {};
    },
    invoke: vi.fn(async (action: string, input: Record<string, unknown>) => {
      calls.push({ action, input });
      if (action === "notes.list.v1") return { status: "ok", output: { notes: NOTES }, invocation: "i" };
      if (action === "notes.create.v1") return { status: "ok", output: { note: { id: "n_new", text: input.text, pinned: false, createdAt: at(9, 14), updatedAt: at(9, 14) } }, invocation: "i" };
      return { status: "ok", output: {}, invocation: "i" };
    }),
    request: vi.fn(async () => ({ status: "pending" })),
    kv: {
      get: async (k: string) => copy(kv.get(k)),
      set: async (k: string, v: unknown) => void kv.set(k, copy(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    cap: vi.fn(async () => { throw Object.assign(new Error("no"), { code: "not_found" }); }),
  } as unknown as StreamCompanionsMini;
  const emit = (ev: string, v: unknown) => { for (const cb of listeners.get(ev) ?? []) cb(v); };
  return { mini, kv, calls, emit };
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) { for (let j = 0; j < 10; j++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } });
const now = () => at(9, 15);
function need<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing element");
  return v;
}
const shown = () => [...root.querySelectorAll<HTMLElement>(".st-entry")].map((e) => e.id.replace("st-e-", ""));
const chip = (label: string) => need([...root.querySelectorAll<HTMLButtonElement>(".st-room-chip")].find((b) => b.textContent === label));
const echoTexts = () => [...root.querySelectorAll(".st-echo-text")].map((e) => e.textContent);
async function open(o: Parameters<typeof stub>[0] = {}) {
  const s = stub(o);
  await act(() => { render(<StreamWithCompanions mini={s.mini} now={now} />, root); });
  await settle();
  return s;
}

describe("gathered highlights in the stream", () => {
  it("quotes each passage in its colour under the page, with the colour in words and the page's link", async () => {
    const open_ = vi.spyOn(window, "open").mockImplementation(() => null);
    await open();
    const e = need(root.querySelector<HTMLElement>("#st-e-n_h"));
    const quotes = [...e.querySelectorAll<HTMLElement>("blockquote.st-hl")];
    expect(quotes.map((q) => q.dataset.color)).toEqual(["pink", "green"]);
    expect(quotes[0]?.textContent).toBe("Pink highlight: live deliberately.");
    expect(e.querySelector(".st-hl-thought")?.textContent).toBe("The point of the book.");
    const link = need(e.querySelector<HTMLAnchorElement>("a.st-hl-link"));
    expect(link.getAttribute("href")).toBe("https://b.example/walden");
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noopener");
    expect(link.textContent).toBe("Walden");
    // the heading only repeated the page's title; the tag and the raw marks are not shown as text; no plain link card
    expect(e.querySelector(".st-hl-heading")).toBeNull();
    expect(e.textContent).not.toContain("#highlights");
    expect(e.textContent).not.toContain(NOTE_MARKS.pink);
    expect(e.querySelector(".st-cards")).toBeNull();
    expect(e.querySelector(".st-from")?.textContent).toBe("Sent from Browser");
    // still in the highlights list, and nothing was opened by drawing it
    expect([...root.querySelectorAll(".st-list-name")].map((n) => n.textContent)).toContain("#highlights");
    expect(open_).not.toHaveBeenCalled();
    open_.mockRestore();
  });
});

describe("a stream per Room", () => {
  it("shows no room choice and walls nothing outside a Room", async () => {
    await open({ record: RECORD });
    expect(root.querySelector(".st-rooms")).toBeNull();
    expect(echoTexts()).toEqual(["Birch budget is tight", "Sleep earlier this week"]);
    expect(root.textContent).not.toContain("Written in");
  });

  it("in a Room, This room shows only what was written there; All rooms shows everything", async () => {
    await open({ room: A, record: RECORD });
    expect(chip("All rooms").getAttribute("aria-pressed")).toBe("true");
    expect(shown()).toEqual(["n_a", "n_b", "n_s", "n_h"]);
    await act(() => { chip("This room").click(); });
    expect(chip("This room").getAttribute("aria-pressed")).toBe("true");
    expect(shown()).toEqual(["n_a"]);
    expect(need(root.querySelector('.st-list[aria-pressed="true"]')).getAttribute("aria-label")).toBe("All, 1 entry");
    await act(() => { chip("All rooms").click(); });
    expect(shown()).toHaveLength(4);
  });

  it("remembers a list that This room only hides temporarily", async () => {
    await open({ room: B, record: RECORD });
    const selected = () => root.querySelector("nav[aria-label='Lists'] button[aria-pressed='true'].st-list")?.getAttribute("aria-label");
    await act(() => { need(root.querySelector<HTMLButtonElement>("button[aria-label='#work, 1 entry']")).click(); });
    expect(selected()).toBe("#work, 1 entry");

    await act(() => { chip("This room").click(); });
    expect(selected()).toBe("All, 1 entry");
    expect(shown()).toEqual(["n_b"]);

    await act(() => { chip("All rooms").click(); });
    expect(selected()).toBe("#work, 1 entry");
    expect(shown()).toEqual(["n_a"]);
  });

  it("keeps companions' echoes from reaching an entry walled in another Room, and says where it was written", async () => {
    await open({ room: A, record: RECORD });
    expect(echoTexts()).toEqual(["Sleep earlier this week"]);
    expect(need(root.querySelector("#st-e-n_b")).textContent).toContain("Written in Client Birch. Companions here do not point back to it.");
    expect(need(root.querySelector("#st-e-n_b")).querySelector(".st-backlink")).toBeNull();
    expect(need(root.querySelector("#st-e-n_s")).querySelector(".st-backlink")).not.toBeNull();
    // the reply's text shows no raw ids either way
    expect(root.querySelector(".st-reply-text")?.textContent).not.toContain("n_b");
  });

  it("records a post made in a Room as written there, so This room shows it at once and after a reload", async () => {
    const s = await open({ room: A, record: RECORD });
    await act(() => { chip("This room").click(); });
    const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
    await act(() => { box.value = "Atlas follow-up"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { need(root.querySelector<HTMLButtonElement>("form.st-composer button[type='submit']")).click(); });
    await settle();
    expect(shown()).toEqual(["n_a", "n_new"]);
    expect((s.kv.get(ROOMS_KEY) as NoteRoom[]).find((r) => r.noteId === "n_new")).toMatchObject({ room: A.id, roomName: A.name });
    // nothing new was asked of Notes: the note itself carries no Room
    expect(s.calls.find((c) => c.action === "notes.create.v1")?.input).toEqual({ text: "Atlas follow-up", app: "Stream", expectedWorkspace: "ws1" });
  });

  it("follows the window into another Room", async () => {
    const s = await open({ room: A, record: RECORD });
    await act(() => s.emit("room", B));
    await settle();
    // in Client Birch, Birch's entry is in reach and Atlas's is the walled one
    expect(echoTexts()).toEqual(["Birch budget is tight", "Sleep earlier this week"]);
    expect(need(root.querySelector("#st-e-n_a")).textContent).toContain("Written in Client Atlas.");
    await act(() => s.emit("room", null));
    await settle();
    expect(root.querySelector(".st-rooms")).toBeNull();
  });
});
