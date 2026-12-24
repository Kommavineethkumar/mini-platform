// @vitest-environment happy-dom
// "Ask about these": sources gathered in a note or on a board arrive on a message of their own, a PDF is read whole on this device, the
// run is told to stay with them, and the answer goes back where they came from (core/askSet.ts, ui/askSetReads.ts, ui/PutBack.tsx).
import { askSources, type AskSourcesInput } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askRules, askedSet } from "../src/core/askSet";
import { parseLaunch } from "../src/core/launch";
import { runTurn } from "../src/core/loop";
import type { ContextAttachment, Run } from "../src/core/types";
import { readAnswer } from "../../notes/src/askset/answer";
import { withWhole } from "../src/ui/askSetReads";
import { Controller } from "../src/ui/controller";
import { rewindTo } from "../src/ui/rewind";
import { RunBlock } from "../src/ui/panel/Thread";
import { Composer, RunBody } from "../src/ui/parts";
import { FakePlatform, done, opts, text } from "./fake";

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const askedIn = { app: "notes", id: "n_1", title: "Quay" } as const;
const PAGE = { kind: "page", url: "https://a.example/quay", title: "Quay walls" } as const, PDF = { kind: "document", path: "papers/tides.pdf", title: "Tides" } as const;
const gathered: AskSourcesInput = { askedIn, sources: [{ from: PAGE, quotes: [{ text: "Walls hold back ground" }] }, { from: PDF, quotes: [{ text: "the highest of the year", page: 2 }] }] };
const params = (o: Partial<AskSourcesInput> = {}) => must(askSources({ ...gathered, ...o })).params;
const pages = { path: PDF.path, title: "Tides", totalPages: 2, pages: [{ page: 1, text: "Two tides a day." }, { page: 2, text: "It was the highest of the year." }] };

describe("the hand-off", () => {
  it("is read as a draft on attachments that say where they were gathered", () => {
    const l = parseLaunch({ ...params(), send: true });
    expect([l.send, l.prefill, l.askedIn]).toEqual([false, "", askedIn]);
    expect(l.attachments.map((a) => [a.kind, a.label, a.part, a.askedIn, a.from?.kind])).toEqual([["page", "Quay walls", "quote", askedIn, "page"], ["file", "Tides", "quote", askedIn, "document"]]);
  });
  it("takes no sender's word that a text is whole, and no `part` outside a set", () => {
    const from = params().attachments.map((a) => ({ ...a, part: "whole" }));
    expect(parseLaunch({ ...params(), attachments: from }).attachments.map((a) => a.part)).toEqual([undefined, undefined]);
    const plain = parseLaunch({ attachments: params().attachments, askedIn: { app: "browser" } });
    expect([plain.askedIn, plain.attachments[0]?.askedIn, plain.attachments[0]?.part]).toEqual([undefined, undefined, undefined]);
  });
});

describe("reading what can be read", () => {
  const pdf = () => must(parseLaunch(params()).attachments[1]);
  it("puts the PDF's text after the kept words, and says when only its start fits", () => {
    const whole = must(withWhole(pdf(), pages));
    expect(whole.part).toBe("whole");
    expect(whole.text).toBe("The words the person kept from it:\n\n[Page 2]\n“the highest of the year”\n\nThe text itself:\n\n[Page 1]\nTwo tides a day.\n\n[Page 2]\nIt was the highest of the year.");
    const long = must(withWhole(pdf(), { ...pages, totalPages: 90, truncated: true }));
    expect(long.part).toBe("start");
    expect(long.text).toContain("The PDF goes on: the text stops on page 2 of 90");
    expect(withWhole(pdf(), { pages: [] })).toBeNull();
    // A file of the workspace, as Files previews it: rows as lines, a picture as nothing.
    const file = { ...pdf(), part: "bare" as const, text: "costs.csv", from: { kind: "file" as const, path: "costs.csv" } };
    expect(withWhole(file, { preview: { kind: "csv", size: 9, rows: [["Wall", "2.3"], ["Crane", "1"]] } })).toMatchObject({ part: "whole", text: "Wall\t2.3\nCrane\t1" });
    expect(withWhole(file, { preview: { kind: "image", size: 9 } })).toBeNull();
    expect(withWhole({ ...pdf(), part: "bare", text: "Tides" }, pages)?.text.startsWith("[Page 1]")).toBe(true);
  });

  const controller = (invoke: (id: string, input: unknown) => Promise<unknown>) => {
    const heard: ((cmd: { name: string; args: unknown }) => void)[] = [], data = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: {}, on: (e: string, f: never) => { if (e === "command") heard.push(f); return () => {}; },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, v), delete: async (k: string) => void data.delete(k) },
      cap: async () => ({ actions: [] }), actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {}, toast() {} }, invoke: vi.fn(invoke),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "panel", instance: "i", slot: "sidebar-panel" }, context: { workspace: "w" } } as never);
    c.watchHandoffs();
    return { c, mini, arrive: (p: unknown) => { for (const f of heard) f({ name: "view.params", args: { params: p } }); } };
  };
  it("starts a chat of its own, reads the PDF there and sends nothing; the page keeps its quote", async () => {
    const { c, mini, arrive } = controller(async () => ({ status: "ok", output: pages }));
    const send = vi.spyOn(c, "send");
    c.set({ conv: { id: "c_old", title: "Old", items: [] } as never, attachments: [{ kind: "text", label: "Other", text: "not among them" }] });
    arrive(params());
    await vi.waitFor(() => expect(c.state.attachments.map((a) => a.part)).toEqual(["quote", "whole"]));
    expect(c.state.conv).toBeUndefined();
    expect(mini.invoke.mock.calls.map(([id, input]) => [id, (input as { path: string }).path])).toEqual([["reader.text.v1", "papers/tides.pdf"]]);
    expect([send.mock.calls.length, c.state.attaching]).toEqual([0, undefined]);
    // Asked again with others, the first set gives way.
    arrive(params({ sources: [must(gathered.sources[0])] }));
    expect(c.state.attachments.map((a) => a.label)).toEqual(["Quay walls"]);
  });
  it("keeps the quotes of a PDF that cannot be read, and leaves out one it has no words of", async () => {
    const { c, arrive } = controller(async () => { throw new Error("gone"); });
    arrive(params({ sources: [must(gathered.sources[1]), { from: { ...PDF, path: "papers/old.pdf", title: "Old paper" }, quotes: [] }] }));
    await vi.waitFor(() => expect(c.state.attaching).toBeUndefined());
    expect(c.state.attachments.map((a) => [a.label, a.part])).toEqual([["Tides", "quote"]]);
    expect(c.state.error).toContain("“Old paper” could not be read, and no words were kept from it, so it was left out.");
  });
  it("leaves off a chip taken off while it was read", async () => {
    let answer = (_v: unknown) => {};
    const { c, arrive } = controller(() => new Promise((ok) => { answer = ok; }));
    arrive(params());
    await vi.waitFor(() => expect(c.state.attaching).toBe("file"));
    await Promise.resolve();
    c.detach(1);
    answer({ status: "ok", output: pages });
    await vi.waitFor(() => expect(c.state.attaching).toBeUndefined());
    expect(c.state.attachments.map((a) => a.label)).toEqual(["Quay walls"]);
  });
});

describe("a run about them", () => {
  const set = (): ContextAttachment[] => { const [a, b] = parseLaunch(params()).attachments; return [must(a), must(withWhole(must(b), pages))]; };
  it("tells the model which blocks are whole, and nothing of the titles", () => {
    const rules = askRules(set(), true);
    expect(rules).toContain("Context block 2 holds the whole text");
    expect(rules).toContain("Context block 1 holds only words the person kept");
    expect(rules).not.toMatch(/Quay|Tides/);
  });
  it("answers from the set, keeps its sources, and a follow-up stays in it until something else is attached", async () => {
    const p = new FakePlatform({ script: [[text("High (Tides, p. 2)."), done()], [text("Still."), done()], [text("New."), done()], [text("After."), done()]] });
    const said = (i: number) => JSON.stringify(must(p.requests[i]).messages.at(-1));
    const first = await runTurn(p, { text: "How high?", attachments: set(), options: opts() }), id = first.conversation.id;
    expect(said(0)).toContain("Answer from the attached text alone");
    expect(first.run.askedIn).toEqual(askedIn);
    expect(first.run.sources.map((s) => [s.url ?? s.ref?.kind, s.attached, s.how])).toEqual([[PAGE.url, true, "read"], ["document", true, "read"]]);
    const next = await runTurn(p, { text: "And why?", conversationId: id, options: opts() });
    expect(said(1)).toContain("attached earlier in this chat");
    expect([next.run.askedIn, next.run.sources.length]).toEqual([askedIn, 2]);
    const other = await runTurn(p, { text: "And this?", conversationId: id, attachments: [{ kind: "text", label: "Mine", text: "x" }], options: opts() });
    expect([other.run.askedIn, said(2).includes("gathered")]).toEqual([undefined, false]);
    expect(askedSet(other.conversation.items)).toBeNull();
    // Sent again, the first message still is about the set, though the chat shows only the person's words.
    const user = must(first.conversation.items.find((i) => i.kind === "user")), back = rewindTo(first.conversation, user.id, { [first.run.id]: first.run });
    expect(user.kind === "user" && user.text).toBe("How high?");
    expect(back.ok && back.rewind.attachments.map((a) => [a.part, a.askedIn])).toEqual([["quote", askedIn], ["whole", askedIn]]);
  });
  it("says nothing of it in a chat that has no set", async () => {
    const p = new FakePlatform({ script: [[text("Hi."), done()]] });
    const r = await runTurn(p, { text: "Hello", options: opts() });
    expect([r.run.askedIn, JSON.stringify(p.requests[0]?.messages).includes("gathered")]).toEqual([undefined, false]);
  });
});

describe("on screen", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(async () => { await act(() => render(null, root)); vi.restoreAllMocks(); });
  const run = (o: Partial<Run> = {}) => ({ id: "r1", conversationId: "a", status: "done", prompt: "How high?", steps: [], segments: [{ type: "text", text: "6.4 metres (Tides, p. 2)." }], startedAt: 1, endedAt: 2, askedIn,
    sources: [{ url: PAGE.url, title: "Quay walls", how: "read", attached: true }, { ref: { ...PDF, page: 2 }, how: "read", attached: true }], ...o }) as unknown as Run;
  const stub = () => {
    const opened: { app: string; params: Record<string, never> }[] = [];
    const conv = { id: "a", title: "How high?", items: [] };
    const s = { conv, session: { running: false, queue: [] }, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [] as ContextAttachment[], mode: "ask", thinking: "off", runs: {}, sessions: {}, convs: [], actions: [] };
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {}, set: vi.fn(), send: vi.fn(), detach: vi.fn(), state: s,
      mini: { settings: {}, request: async () => [{ id: "dev.mini.canvas" }], ui: { toast: vi.fn(), toastError: vi.fn(), openView: (v: never) => opened.push(v) } },
    };
    return { c: c as never, s: s as never, conv: conv as never, opened };
  };
  const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);

  it("each chip says how much of its source it has", async () => {
    const { c, s } = stub();
    const attachments = parseLaunch(params()).attachments;
    await act(() => render(<Composer c={c} s={{ ...(s as object), attachments: [attachments[0], withWhole(must(attachments[1]), pages)] } as never} />, root));
    expect(root.textContent).toContain("Quay walls · quote only");
    expect(root.textContent).toContain("Tides · whole text");
  });
  it("one press sends the answer and its sources to the note, in a form Notes reads from the Agent alone", async () => {
    const { c, s, conv, opened } = stub();
    await act(() => render(<RunBlock c={c} s={s} run={run()} conv={conv} />, root));
    // The side panel shows the sources of such an answer too.
    expect([...root.querySelectorAll(".chips.sources .chip")].map((x) => x.textContent)).toEqual(["Quay walls", "Tides, p. 2"]);
    await act(() => must(button("Put in the note")).click());
    const o = must(opened[0]);
    expect([o.app, o.params.noteId, o.params.kinFrom]).toEqual(["dev.mini.notes", "n_1", "a"]);
    const stamped = { ...o.params, kinFrom: { id: "a", appId: "dev.mini.agent" } };
    expect(readAnswer(stamped, Date.now())).toMatchObject({ ok: true, answer: { text: "6.4 metres (Tides, p. 2).", sources: [{ kind: "page", url: PAGE.url }, { kind: "document", path: PDF.path, page: 2 }] } });
    expect(readAnswer(o.params, Date.now())).toBeNull();
  });
  it("puts a short answer on the board it was asked from", async () => {
    const { c, opened } = stub();
    await act(() => render(<RunBody c={c} run={run({ askedIn: { app: "canvas", title: "Harbour" } })} />, root));
    expect(button("Put in the note")).toBeUndefined();
    await act(async () => { must(button("Put on the board")).click(); await new Promise((r) => setTimeout(r, 5)); });
    expect(must(opened[0]).app).toBe("dev.mini.canvas");
    expect(JSON.stringify(opened[0]?.params)).toContain("6.4 metres");
  });
  it("is not offered while it writes, for an ordinary answer, a note with no id, or a run that used a private tab", async () => {
    const { c, s, conv } = stub();
    const secret = { steps: [{ id: "s", kind: "tool", status: "ok", action: "browser.read.v1", output: { private: true, url: "https://x.example/", text: "x" }, startedAt: 1, endedAt: 2 }] } as never;
    for (const o of [{ status: "running" }, { askedIn: undefined }, { askedIn: { app: "notes", title: "New" } }, secret] as Partial<Run>[]) {
      await act(() => render(<RunBlock c={c} s={s} run={run(o)} conv={conv} />, root));
      expect(button("Put in the note"), JSON.stringify(o)).toBeUndefined();
    }
  });
});
