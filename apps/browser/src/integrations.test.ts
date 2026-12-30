import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const tabs = signal<{ tabs: { id: string; url: string; title: string; private?: boolean; agent?: boolean }[] }>({ tabs: [{ id: "a", url: "https://source.example/", title: "Source" }] });
const pages = signal<Record<string, { wvId?: string; loading?: boolean; loadStart?: number; loadCompletion?: number }>>({});
const scope = { account: "fixture", workspace: "fixture/engineering", project: "fixture/project" };
const send = vi.fn(), openView = vi.fn(), call = vi.fn(), evalIn = vi.fn(), quietToast = vi.fn();
vi.mock("./mini", () => ({ mini: { context: scope, intents: { send }, ui: { openView }, call } }));
vi.mock("./pages", () => ({ evalIn, pages }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
const { sharePageAction } = await import("./integrations");
await import("./makeAppThis"); // loaded on the press, which a test does not wait for
beforeEach(() => {
  vi.resetAllMocks();
  tabs.value = { tabs: [{ id: "a", url: "https://source.example/", title: "Source" }] };
  pages.value = { a: { wvId: "view-a", loading: false, loadStart: 1, loadCompletion: 1 } };
  scope.workspace = "fixture/engineering";
  send.mockResolvedValue({ ok: true }); evalIn.mockResolvedValue("Page text");
});

it("attaches page context when asking the Agent", async () => {
  await sharePageAction("a", "askPage");
  expect(send).toHaveBeenCalledWith({ beside: true, intent: "ask.agent", data: { prompt: "Help me understand Source", attachments: [{ kind: "page", title: "Source", url: "https://source.example/", text: "Page text" }] } });
  expect(evalIn).toHaveBeenCalledTimes(1);
});
it("keeps the supported link-only draft for an empty string returned by a successful page read", async () => {
  evalIn.mockResolvedValueOnce("");
  await sharePageAction("a", "askPage");
  expect(send).toHaveBeenCalledExactlyOnceWith({ beside: true, intent: "ask.agent", data: { prompt: "Help me understand Source",
    attachments: [{ kind: "page", title: "Source", url: "https://source.example/", text: "" }] } });
  expect(quietToast).not.toHaveBeenCalled();
});

it("keeps the page-change notice if the original page read fails after a same-address reload", async () => {
  let fail!: (error: Error) => void;
  evalIn.mockReturnValueOnce(new Promise<string>((_, reject) => { fail = reject; }));
  const asking = sharePageAction("a", "askPage");
  pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
  fail(new Error("Fixture read unavailable"));
  await asking;
  expect(send).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledExactlyOnceWith("The page or workspace changed. Select the content again.");
});

/** The params "Save page to Notes" and "Save selection to Notes" open Notes' capture sheet with. */
const sheet = () => { const o = openView.mock.calls[0]?.[0]; expect(o).toMatchObject({ app: "dev.mini.notes", view: "capture", slot: "pane" }); return o.params; };
it("opens Notes' capture sheet with the selection, its whitespace and its source, and saves nothing itself", async () => {
  await sharePageAction("a", "noteSelection", "function test() {\n  return 1;\n}");
  expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "capture", slot: "pane", params: {
    capture: { url: "https://source.example/", title: "Source", selection: "function test() {\n  return 1;\n}", app: "Browser", prefer: "clip" }, kinFrom: "a", kinPage: "https://source.example/" } });
  // The person presses Save in Notes: the Browser sends no intent and calls no action.
  expect(send).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
});
it("sends the selected words with their page to an app the person picks, for Send to…", async () => {
  await sharePageAction("a", "sendSelection", "The ferry taught the town to wait.");
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: { text: "The ferry taught the town to wait.", title: "Source",
    url: "https://source.example/", sourceTitle: "Source", app: "Browser", back: { view: "main", params: { url: "https://source.example/" } } } });
  expect(quietToast).not.toHaveBeenCalled();
});
it("opens the sheet with the page's text for Save page to Notes, and says when only its start was read", async () => {
  await sharePageAction("a", "notePage");
  expect(sheet().capture).toEqual({ url: "https://source.example/", title: "Source", text: "Page text", app: "Browser", prefer: "page" });
  expect(evalIn).toHaveBeenCalledExactlyOnceWith("a", 'String(document.body?.innerText ?? "").slice(0, 20000)');
  expect(send).not.toHaveBeenCalled();
  openView.mockClear(); evalIn.mockResolvedValue("x".repeat(20_000));
  await sharePageAction("a", "notePage");
  expect(sheet().capture.textCut).toBe(true);
});
it.each(["rejected", "malformed"] as const)("does not open Notes when the whole-page read is %s", async (mode) => {
  if (mode === "rejected") evalIn.mockRejectedValueOnce(new Error("Fixture page read unavailable"));
  else evalIn.mockResolvedValueOnce({ text: "not a page-read result" });

  await sharePageAction("a", "notePage");
  expect(evalIn).toHaveBeenCalledExactlyOnceWith("a", 'String(document.body?.innerText ?? "").slice(0, 20000)');
  expect(openView).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledExactlyOnceWith("Browser couldn’t read this page for Notes. Try again after it loads, or save a selection.");
});

it("keeps the supported Notes capture for a successful empty page read", async () => {
  evalIn.mockResolvedValueOnce("");
  await sharePageAction("a", "notePage");
  expect(openView).toHaveBeenCalledOnce();
  expect(sheet().capture).toEqual({ url: "https://source.example/", title: "Source", text: "", app: "Browser", prefer: "page" });
  expect(send).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  expect(quietToast).not.toHaveBeenCalled();
});

it("uses the changed-page notice when a rejected Notes extract belongs to an earlier workspace", async () => {
  let fail!: (reason: Error) => void;
  evalIn.mockReturnValueOnce(new Promise<string>((_, reject) => { fail = reject; }));
  const opening = sharePageAction("a", "notePage");
  scope.workspace = "fixture/operations";
  fail(new Error("Fixture page read unavailable"));
  await opening;
  expect(openView).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledExactlyOnceWith("The page or workspace changed. Select the content again.");
});

it.each([
  ["noteSelection", "rejected"],
  ["askSelection", "malformed"],
  ["editor", "malformed"],
  ["speak", "malformed"],
] as const)("reports unreadable selection from %s (%s) without handing it off", async (action, mode) => {
  if (mode === "rejected") evalIn.mockRejectedValueOnce(new Error("Fixture selection read unavailable"));
  else evalIn.mockResolvedValueOnce({ text: "not a selection result" });

  await sharePageAction("a", action);

  expect(evalIn).toHaveBeenCalledOnce();
  expect(openView).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledExactlyOnceWith("Browser couldn’t read this selection. Try again, or select the text again.");

  evalIn.mockResolvedValueOnce("Fresh selection");
  await sharePageAction("a", "noteSelection");
  expect(sheet().capture.selection).toBe("Fresh selection");
  expect(evalIn).toHaveBeenCalledTimes(2);
  expect(quietToast).toHaveBeenCalledOnce();
});

it("retains the page-change notice when the selection read fails after a same-address reload", async () => {
  let fail!: (reason: Error) => void;
  evalIn.mockReturnValueOnce(new Promise<string>((_, reject) => { fail = reject; }));
  const opening = sharePageAction("a", "noteSelection");
  pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
  fail(new Error("Fixture selection read unavailable"));

  await opening;

  expect(openView).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledExactlyOnceWith("The page or workspace changed. Select the content again.");
});

it("asks for a selection before opening the sheet for Save selection to Notes", async () => {
  evalIn.mockResolvedValue("");
  await sharePageAction("a", "noteSelection");
  expect(openView).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledWith("Select some text on the page first.");
});
it("names the tab a page was saved from by its id only, so the note can cite it (Kin)", async () => {
  await sharePageAction("a", "notePage");
  const data = sheet();
  expect(data.kinFrom).toBe("a");
  expect(Object.keys(data).sort()).toEqual(["capture", "kinFrom", "kinPage"]);
});
it("names the page the tab shows beside its id, as origin and path only (Kin)", async () => {
  tabs.value = { tabs: [{ id: "a", url: "https://user:pw@www.Source.example:8443/docs/a?token=secret#part", title: "Source" }] };
  await sharePageAction("a", "notePage");
  const data = sheet();
  expect(data.kinFrom).toBe("a");
  expect(data).not.toHaveProperty("kinPage");
  tabs.value = { tabs: [{ id: "a", url: "https://www.Source.example:8443/docs/a?token=secret#part", title: "Source" }] };
  openView.mockClear();
  await sharePageAction("a", "noteSelection", "a quote");
  expect(sheet().kinPage).toBe("https://www.source.example:8443/docs/a");
});
it("names no page for a tab that is not on the web, and still names the tab (Kin)", async () => {
  tabs.value = { tabs: [{ id: "a", url: "file:///Users/me/a.html", title: "Source" }] };
  await sharePageAction("a", "notePage");
  const data = sheet();
  expect(data.kinFrom).toBe("a");
  expect(data).not.toHaveProperty("kinPage");
});
it("names the tab a selection was saved from too, never its address in place of the id (Kin)", async () => {
  await sharePageAction("a", "noteSelection", "a quote");
  const data = sheet();
  expect(data.kinFrom).toBe("a");
  expect(data.kinFrom).not.toContain("source.example");
});
it("saves a tab an agent drives with no link to it (Kin)", async () => {
  tabs.value = { tabs: [{ id: "a", url: "https://source.example/", title: "Source", agent: true }] };
  await sharePageAction("a", "notePage");
  const data = sheet();
  expect(data).toEqual({ capture: { url: "https://source.example/", title: "Source", text: "Page text", app: "Browser", prefer: "page" } });
  expect(data).not.toHaveProperty("kinFrom");
  expect(data).not.toHaveProperty("kinPage");
});
it("never names the tab or its page when asking the Agent (only a note cites it)", async () => {
  await sharePageAction("a", "askSelection", "a quote");
  expect(send.mock.calls[0]?.[0].data).not.toHaveProperty("kinFrom");
  expect(send.mock.calls[0]?.[0].data).not.toHaveProperty("kinPage");
});
it("never hands a private tab, or its id, to Notes", async () => {
  tabs.value = { tabs: [{ id: "a", url: "https://source.example/", title: "Source", private: true }] };
  await sharePageAction("a", "notePage");
  expect(send).not.toHaveBeenCalled();
  expect(openView).not.toHaveBeenCalled();
  expect(evalIn).not.toHaveBeenCalled();
});
it("opens selected code as an Editor draft with its source", async () => {
  await sharePageAction("a", "editor", "const x = 1;");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.editor", view: "main", slot: "pane", params: { draft: { title: "Source", text: "const x = 1;", sourceUrl: "https://source.example/" } } });
});
it("opens Recipes on the page, by address and title only, without waiting for a busy page to evaluate", async () => {
  evalIn.mockReturnValue(new Promise(() => {}));
  await sharePageAction("a", "recipe");
  expect(evalIn).not.toHaveBeenCalled();
  expect(openView).toHaveBeenCalledTimes(1);
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { forThing: { kind: "page", url: "https://source.example/", title: "Source" } } });
  expect(quietToast).not.toHaveBeenCalled();
});
it("names a page without a title by its address, and cuts a long title", async () => {
  tabs.value = { tabs: [{ id: "a", url: "https://source.example/", title: " " }] };
  await sharePageAction("a", "recipe");
  tabs.value = { tabs: [{ id: "a", url: "https://source.example/", title: `Long\n${"x".repeat(400)}` }] };
  await sharePageAction("a", "recipe");
  const titles = openView.mock.calls.map((c) => c[0].params.forThing.title);
  expect(titles[0]).toBe("https://source.example/");
  expect(titles[1]).toHaveLength(200);
  expect(titles[1]).toMatch(/^Long x/);
});
it("limits Voice requests and reports an unavailable Voice app quietly", async () => {
  await sharePageAction("a", "speak", "x".repeat(601)); expect(call).not.toHaveBeenCalled();
  call.mockRejectedValueOnce(new Error("Unavailable"));
  await sharePageAction("a", "speak", "Read this");
  expect(call).toHaveBeenCalledWith("voice.speak.v1", { text: "Read this" });
  expect(quietToast).toHaveBeenLastCalledWith("Voice is unavailable right now.");
});

it("opens a long selection in Voice, and one that could not be said there and then", async () => {
  await sharePageAction("a", "speak", "Long words. ".repeat(60).trim());
  expect(openView).toHaveBeenLastCalledWith({ app: "dev.mini.voice", view: "main", slot: "pane", arrive: "glow", params: { intent: "share.text", from: "dev.mini.browser",
    data: { text: "Long words. ".repeat(60).trim(), title: "Source", back: { view: "main", params: { url: "https://source.example/" } }, play: expect.any(Number) } } });
  call.mockResolvedValueOnce({ spoken: true });
  await sharePageAction("a", "speak", "Said at once");
  expect(openView).toHaveBeenCalledOnce();
  call.mockResolvedValueOnce({ spoken: false, reason: "unsupported" });
  await sharePageAction("a", "speak", "No voice here");
  expect(openView.mock.lastCall?.[0].params.data.text).toBe("No voice here");
});

it.each([
  ["askPage", "same-address reload"],
  ["askSelection", "new address"],
  ["notePage", "workspace switch"],
  ["editor", "replaced view"],
] as const)("does not send stale page evidence to another app (%s, %s)", async (action, change) => {
  let finish!: (text: string) => void;
  evalIn.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  const sharing = sharePageAction("a", action);
  expect(evalIn).toHaveBeenCalledOnce();
  if (change === "same-address reload") pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
  else if (change === "new address") tabs.value = { tabs: [{ id: "a", title: "Different", url: "https://other.example/" }] };
  else if (change === "workspace switch") scope.workspace = "fixture/operations";
  else pages.value = { a: { ...pages.value.a, wvId: "view-replacement" } };
  finish("Text from an abandoned page visit");
  await sharing;
  expect(send).not.toHaveBeenCalled();
  expect(openView).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledWith("The page or workspace changed. Select the content again.");
});

it("does not read page text while the document is loading", async () => {
  pages.value = { a: { ...pages.value.a, loading: true } };
  await sharePageAction("a", "askPage");
  expect(evalIn).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledWith("Wait for this page to finish loading before sharing.");
});

it("can hand off a fresh selection after a same-address reload", async () => {
  pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
  evalIn.mockResolvedValue("Exact words from the second visit");
  await sharePageAction("a", "askSelection");
  expect(send).toHaveBeenCalledExactlyOnceWith({ beside: true, intent: "ask.agent", data: { prompt: "Explain this selection from Source",
    attachments: [{ kind: "page", title: "Source", url: "https://source.example/", text: "Exact words from the second visit" }] } });
});

describe("Make an app from this", () => {
  const seed = () => { expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0][0].intent).toBe("make.app"); return send.mock.calls[0][0].data; };
  const back = { view: "main", params: { url: "https://source.example/" } };
  /** What the page answers: its selection, its text, its tables. */
  const page = (selection: unknown, text: unknown, tables: unknown = { url: "https://source.example/", tables: [], more: 0 }) =>
    evalIn.mockImplementation(async (_id: string, js: string) => (js.includes("getSelection") ? selection : js.startsWith("String(document.body") ? text : tables));

  it("sends the words the menu was opened on without reading the page", async () => {
    await sharePageAction("a", "makeApp", "Chosen words");
    expect(evalIn).not.toHaveBeenCalled();
    expect(seed()).toMatchObject({ kind: "page", title: "Source", text: "Chosen words", back });
  });
  it("asks the page for its selection where the menu does not know it, and sends its text when there is none", async () => {
    page("Picked on the page", "Page text");
    await sharePageAction("a", "makeApp");
    expect(seed()).toMatchObject({ text: "Picked on the page" });
    send.mockClear(); page("", "Page text");
    await sharePageAction("a", "makeApp");
    expect(seed()).toMatchObject({ text: "Page text", back });
  });
  it("sends the table of a page that is one", async () => {
    const row = (head: number, ...cells: string[]) => ({ s: head ? 0 : 1, h: head, c: cells.map((c) => [c, 1, 1, head, 0]) });
    page("", "Boat Seats Tern 120 Gull 80", { url: "https://source.example/", more: 0, tables: [{ name: "Ferries", rows: [row(1, "Boat", "Seats"), row(0, "Tern", "120"), row(0, "Gull", "80")] }] });
    await sharePageAction("a", "makeApp", "");
    expect(seed()).toMatchObject({ table: { columns: [{ name: "Boat", type: "text" }, { name: "Seats", type: "number" }], rows: [["Tern", "120"], ["Gull", "80"]], count: 2 } });
    expect(seed().text).toBeUndefined();
  });
  it("sends the title and the site of a page that cannot be read", async () => {
    evalIn.mockRejectedValue(new Error("No answer"));
    await sharePageAction("a", "makeApp");
    expect(seed()).toMatchObject({ title: "Source", text: "A page on source.example.", back });
    expect(quietToast).not.toHaveBeenCalled();
  });
  it("sends nothing of a page that is loading or that changed while it was read", async () => {
    pages.value = { a: { ...pages.value.a, loading: true } };
    await sharePageAction("a", "makeApp");
    expect(quietToast).toHaveBeenLastCalledWith("Wait for this page to finish loading before sharing.");
    pages.value = { a: { wvId: "view-a", loading: false, loadStart: 1, loadCompletion: 1 } };
    evalIn.mockImplementation(async () => { tabs.value = { tabs: [{ id: "a", title: "Other", url: "https://other.example/" }] }; return "Left behind"; });
    await sharePageAction("a", "makeApp");
    expect(quietToast).toHaveBeenLastCalledWith("The page or workspace changed. Select the content again.");
    expect(send).not.toHaveBeenCalled();
  });
  it("says so when the send breaks", async () => {
    send.mockRejectedValueOnce(new Error("Gone"));
    await sharePageAction("a", "makeApp", "Words");
    expect(quietToast).toHaveBeenCalledExactlyOnceWith("Could not make an app from this page. Try again.");
  });
});
