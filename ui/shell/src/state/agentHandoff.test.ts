// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { restingParams, withoutHandoff } from "./agentHandoff";
import { fromLayout, toLayout } from "./layout";
import { captureLayout, parseSavedLayout } from "./savedLayouts";

const AGENT = "dev.mini.agent";

describe("a hand-off to the Agent is used once", () => {
  it("leaves only what says where the view is once its frame has it", () => {
    expect(withoutHandoff(AGENT, { prompt: "Tidy", send: true, source: "palette", conversationId: "c1" })).toEqual({ conversationId: "c1" });
    expect(withoutHandoff(AGENT, { attachments: [{ kind: "terminal", text: "ls" }], source: "pair" })).toBeUndefined();
    expect(withoutHandoff(AGENT, { skills: true })).toBeUndefined();
  });

  it("so is something sent to the phone: Remote's view keeps nothing of it, and nothing saved is ever sent", () => {
    const REMOTE = "dev.mini.remote", sent = { intent: "share.url", data: { url: "https://a.test" }, from: "dev.mini.browser" };
    expect(withoutHandoff(REMOTE, sent)).toBeUndefined();
    expect(withoutHandoff(REMOTE, { ...sent, pairAt: 1 })).toEqual({ pairAt: 1 });
    expect(restingParams(REMOTE, sent)).toBeUndefined();
    const at = { pairAt: 1 };
    expect(restingParams(REMOTE, at)).toBe(at);
    // The Browser's own hand-offs are its own to read.
    expect(withoutHandoff("dev.mini.browser", sent)).toBe(sent);
  });

  it("does not touch params without a hand-off, or another app's", () => {
    const at = { conversationId: "c1", agents: "1", agentRun: "r1" }, note = { text: "hello", prompt: "x" };
    expect(withoutHandoff(AGENT, at)).toBe(at);
    expect(withoutHandoff("dev.mini.notes", note)).toBe(note);
    expect(withoutHandoff(AGENT, undefined)).toBeUndefined();
  });

  it("never sends a question found in something saved: it waits as a draft", () => {
    expect(restingParams(AGENT, { prompt: "Tidy", send: true, source: "dashboard" })).toEqual({ prompt: "Tidy", source: "dashboard" });
    expect(restingParams(AGENT, { prompt: "Tidy", source: "palette" })).toEqual({ prompt: "Tidy" });
    expect(restingParams("dev.mini.browser", { url: "https://a.test", source: "palette" })).toEqual({ url: "https://a.test", source: "palette" });
    expect(restingParams("core", { app: AGENT, view: "main", context: { workspace: "w2" }, params: { prompt: "Tidy", send: true } }))
      .toEqual({ app: AGENT, view: "main", context: { workspace: "w2" }, params: { prompt: "Tidy" } });
  });

  it("holds for a restored window: panes, dock and side panel", () => {
    const params = { prompt: "Tidy", send: true, source: "sidebar" };
    const l = fromLayout(toLayout({ mode: 1, items: [
      { id: "a", appId: AGENT, viewId: "main", slot: "pane", params },
      { id: "b", appId: AGENT, viewId: "main", slot: "dock", params },
      { id: "c", appId: AGENT, viewId: "panel", slot: "sidebar-panel", params },
    ] }));
    expect(l.items.map((i) => i.params)).toEqual(Array(3).fill({ prompt: "Tidy", source: "sidebar" }));
  });

  it("holds for a room or saved layout that kept one", () => {
    const l = { mode: 1 as const, items: [{ id: "a", appId: AGENT, viewId: "main", slot: "pane" as const, params: { prompt: "Tidy", source: "palette", conversationId: "c1" } }] };
    const saved = captureLayout(l, 3, { id: "s", name: "Desk", kind: "bundle", pinned: false, now: 1 });
    expect(saved.panes?.[0]?.params).toEqual({ prompt: "Tidy", conversationId: "c1" });
    expect(parseSavedLayout({ ...saved, panes: [{ ...saved.panes![0], params: { prompt: "Tidy", send: true } }] })?.panes?.[0]?.params).toEqual({ prompt: "Tidy" });
  });
});

it("a thing to make an app from is offered once: a table's rows do not stay in the saved layout", () => {
  const BUILDER = "dev.mini.builder", sent = { intent: "make.app", data: { v: 1, title: "Suppliers", sheet: { rows: [["Ana"]] } }, from: "dev.mini.notes" };
  expect(withoutHandoff(BUILDER, sent)).toBeUndefined();
  expect(restingParams(BUILDER, sent)).toBeUndefined();
});

describe("a tab another app asked for in the Terminal is opened once", () => {
  const TERMINAL = "dev.mini.terminal", asked = { intent: "open.terminal", data: { cwd: "/w", command: "npm test" }, from: "dev.mini.files" };
  it("leaves the pane once its frame has it, and is not kept in anything saved", () => {
    expect(withoutHandoff(TERMINAL, asked)).toBeUndefined();
    expect(withoutHandoff(TERMINAL, { ...asked, sessionId: "s1" })).toEqual({ sessionId: "s1" });
    expect(restingParams(TERMINAL, asked)).toBeUndefined();
    const l = fromLayout(toLayout({ mode: 1, items: [{ id: "a", appId: TERMINAL, viewId: "main", slot: "pane", params: asked }] }));
    expect(l.items[0]?.params).toBeUndefined();
  });
  it("shows the changes another app asked for once, too", () => {
    const changes = { intent: "show.changes", data: { paths: ["/w/a.ts"] }, from: "dev.mini.agent" };
    expect(withoutHandoff("dev.mini.editor", changes)).toBeUndefined();
    expect(restingParams("dev.mini.editor", { ...changes, path: "b.ts" })).toEqual({ path: "b.ts" });
  });
  it("opens links together once, too: a restored pane does not open them again", () => {
    const links = { intent: "open.links", data: { title: "Trip plan", links: [{ url: "https://a.example/" }] }, from: "dev.mini.notes" };
    expect(withoutHandoff("dev.mini.browser", links)).toBeUndefined();
    expect(withoutHandoff("dev.mini.browser", { ...links, tabId: "t1" })).toEqual({ tabId: "t1" });
    expect(restingParams("dev.mini.browser", links)).toBeUndefined();
  });
  it("puts a commit message in the box once, not again when the pane starts again", () => {
    const message = { intent: "commit.message", data: { text: "Fix the total" }, from: "dev.mini.agent" };
    expect(withoutHandoff("dev.mini.editor", message)).toBeUndefined();
    expect(restingParams("dev.mini.editor", message)).toBeUndefined();
  });
  it("hands a table over once: Tables keeps it itself, and a reload must not make another", () => {
    const table = { intent: "open.table", data: { name: "Prices", columns: ["a"], rows: [["1"]] }, from: "dev.mini.browser" };
    expect(withoutHandoff("dev.mini.tables", table)).toBeUndefined();
    expect(restingParams("dev.mini.tables", table)).toBeUndefined();
  });
  it("does not touch a file or link another app opened", () => {
    const file = { intent: "open.file", data: { path: "/w/a.ts" }, from: TERMINAL };
    expect(withoutHandoff("dev.mini.editor", file)).toBe(file);
    expect(restingParams("dev.mini.editor", file)).toBe(file);
  });
});

describe("someone's details sent to People are used once", () => {
  const PEOPLE = "dev.mini.people", text = { intent: "share.text", data: { text: "Asha Rao, asha@example.com" }, from: "dev.mini.browser" };
  it("leaves the pane once its frame has them, and is not kept in anything saved", () => {
    expect(withoutHandoff(PEOPLE, text)).toBeUndefined();
    expect(withoutHandoff("dev.mini.canvas", { go: "1", intent: "share.file", data: { name: "a.jpg", mime: "image/jpeg", base64: "QQ==" }, from: "dev.mini.files" })).toEqual({ go: "1" });
    expect(withoutHandoff(PEOPLE, { intent: "share.file", data: { name: "a.vcf", mime: "text/vcard", base64: "QQ==" }, from: "dev.mini.files" })).toBeUndefined();
    const l = toLayout({ mode: 1, items: [{ id: "a", appId: PEOPLE, viewId: "main", slot: "pane", params: text }] });
    expect(fromLayout(l).items[0]?.params).toBeUndefined();
  });
  it("does not touch who was open, or text sent to another app", () => {
    const who = { person: "c_1" };
    expect(withoutHandoff(PEOPLE, who)).toBe(who);
    expect(withoutHandoff("dev.mini.notes", text)).toBe(text);
    expect(restingParams("dev.mini.notes", text)).toBe(text);
  });
});

it("a change suggested to a shared app opens Builder's box once, not each time its pane starts again", () => {
  const sent = { intent: "builder.suggest", data: { app: "dev.mini.built.a1" }, from: "dev.mini.built.a1" };
  expect(withoutHandoff("dev.mini.builder", sent)).toBeUndefined();
  expect(restingParams("dev.mini.builder", { ...sent, project: "p1" })).toEqual({ project: "p1" });
});

it("a booking from a page, with its code, is not kept with the pane of Trips or in anything saved", () => {
  const sent = { intent: "pick.booking", data: { title: "Your trip", url: "https://air.example/trip", bookings: [{ type: "flight", title: "Flight AI 121", code: "HX7K2P" }] }, from: "dev.mini.browser" };
  expect(withoutHandoff("dev.mini.trips", sent)).toBeUndefined();
  expect(restingParams("dev.mini.trips", { ...sent, trip: "t1" })).toEqual({ trip: "t1" });
});

it("a day to count down to opens the form of Countdowns once, not each time its pane starts again", () => {
  const sent = { intent: "create.countdown", data: { title: "Rome 2027", date: "2027-02-03" }, from: "dev.mini.trips" };
  expect(withoutHandoff("dev.mini.countdowns", sent)).toBeUndefined();
  expect(restingParams("dev.mini.countdowns", { ...sent, countdown: "c1" })).toEqual({ countdown: "c1" });
});

describe("a link to put on a task is asked about once", () => {
  const BOARD = "dev.mini.teamboard";
  const link = { intent: "task.link", data: { title: "plan.md", back: { view: "main", params: { path: "docs/plan.md" } } }, from: "dev.mini.files" };
  const page = { intent: "share.url", data: { url: "https://example.com/a", title: "A" }, from: "dev.mini.browser" };
  it("leaves the pane once its frame has it, and is not kept in anything saved", () => {
    for (const sent of [link]) {
      expect(withoutHandoff(BOARD, sent)).toBeUndefined();
      expect(restingParams(BOARD, { ...sent, task: "tsk_1" })).toEqual({ task: "tsk_1" });
      const l = toLayout({ mode: 1, items: [{ id: "a", appId: BOARD, viewId: "main", slot: "pane", params: sent }] });
      expect(JSON.stringify(l)).toContain(sent.intent);
      expect(fromLayout(l).items[0]?.params).toBeUndefined();
    }
    // Any app may take links for its own tasks.
    expect(withoutHandoff("com.acme.tasks", link)).toBeUndefined();
  });
  it("does not touch the task that was open, or a page sent to another app", () => {
    const open = { task: "tsk_1" };
    expect(withoutHandoff(BOARD, open)).toBe(open);
    expect(withoutHandoff("dev.mini.notes", page)).toBe(page);
  });
});
describe("a project a new app is for", () => {
  it("is not kept with Builder's pane, and a start later does not open a new app again", () => {
    const BUILDER = "dev.mini.builder", sent = { start: true, forProject: { id: "pj_aaaaaaaa", name: "Trip", color: "#0a84ff", about: "Private words" } };
    expect(withoutHandoff(BUILDER, sent)).toBeUndefined();
    expect(restingParams(BUILDER, sent)).toBeUndefined();
    const plain = { start: true };
    expect(withoutHandoff(BUILDER, plain)).toBe(plain);
  });
});

describe("a session to begin in Creative fills its form once", () => {
  const CREATIVE = "dev.mini.creative", begin = { begin: { title: "Pricing ideas", kind: "brainstorm" } };
  it("leaves the pane once its frame has it, and is not kept in anything saved", () => {
    expect(withoutHandoff(CREATIVE, begin)).toBeUndefined();
    const l = toLayout({ mode: 1, items: [{ id: "a", appId: CREATIVE, viewId: "main", slot: "pane", params: begin }] });
    expect(fromLayout(l).items[0]?.params).toBeUndefined();
  });
  it("does not touch the session that was open, or another app's params", () => {
    const open = { session: "s1", title: "Offsite", kind: "review" };
    expect(withoutHandoff(CREATIVE, open)).toBe(open);
    expect(withoutHandoff("dev.mini.notes", begin)).toBe(begin);
    expect(restingParams("dev.mini.notes", begin)).toBe(begin);
  });
});

describe("something to start is started once", () => {
  const NOTES = "dev.mini.notes", note = { startWith: "note" };
  it("leaves the pane of any app once its frame has it, and is not kept in anything saved", () => {
    expect(withoutHandoff(NOTES, note)).toBeUndefined();
    expect(withoutHandoff("dev.mini.reader", { startWith: "sample", path: "mini:reading-in-mini.pdf" })).toEqual({ path: "mini:reading-in-mini.pdf" });
    const l = toLayout({ mode: 1, items: [{ id: "a", appId: NOTES, viewId: "main", slot: "pane", params: note }] });
    expect(fromLayout(l).items[0]?.params).toBeUndefined();
  });
  it("does not touch the note that was open, or one that was started under a name: that is the note to come back to", () => {
    for (const p of [{ noteId: "n1", title: "Offsite" }, { startWith: "note", title: "Notes from my reading" }]) {
      expect(withoutHandoff(NOTES, p)).toBe(p);
      expect(restingParams(NOTES, p)).toBe(p);
    }
  });
});

describe("something sent to an app that keeps it is not sent again at every start", () => {
  const sent = (intent: string) => ({ intent, data: { text: "Paris 2027-04-02", url: "https://a.test" }, from: "dev.mini.notes" });
  const KEEPS: [string, string[]][] = [
    ["dev.mini.browser", ["open.url"]], ["dev.mini.texttools", ["share.text"]], ["dev.mini.editor", ["share.text"]], ["dev.mini.countdowns", ["share.text"]],
    ["dev.mini.flashcards", ["share.text"]], ["dev.mini.cookbook", ["share.url", "share.text"]], ["dev.mini.watchread", ["share.url", "share.text"]],
    ["dev.mini.invoices", ["share.text"]], ["dev.mini.articles", ["share.url"]], ["dev.mini.qrcodes", ["share.url", "share.text"]],
  ];
  it("leaves the pane once its frame has it, and is not kept in anything saved", () => {
    for (const [app, intents] of KEEPS) for (const intent of intents) {
      expect(withoutHandoff(app, sent(intent)), `${app} ${intent}`).toBeUndefined();
      expect(restingParams(app, { ...sent(intent), tab: "2" }), `${app} ${intent}`).toEqual({ tab: "2" });
    }
  });
  it("leaves a file link in the Editor, and what an app of somebody else's was sent, as they are", () => {
    for (const app of ["dev.mini.editor", "com.acme.viewer"]) expect(withoutHandoff(app, sent("open.url"))).toEqual(sent("open.url"));
    expect(withoutHandoff("com.acme.viewer", sent("share.text"))).toEqual(sent("share.text"));
  });
});
