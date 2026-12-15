import { beforeEach, expect, it, vi } from "vitest";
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
beforeEach(() => {
  vi.resetAllMocks();
  tabs.value = { tabs: [{ id: "a", url: "https://source.example/", title: "Source" }] };
  pages.value = { a: { wvId: "view-a", loading: false, loadStart: 1, loadCompletion: 1 } };
  scope.workspace = "fixture/engineering";
  scope.project = "fixture/project";
  send.mockResolvedValue({ ok: true }); evalIn.mockResolvedValue("Page text");
});

it("attaches page context when asking the Agent", async () => {
  await sharePageAction("a", "askPage");
  expect(send).toHaveBeenCalledWith({ intent: "ask.agent", data: { prompt: "Help me understand Source", attachments: [{ kind: "page", title: "Source", url: "https://source.example/", text: "Page text" }] } });
  expect(evalIn).toHaveBeenCalledTimes(1);
});
it("keeps the supported link-only draft for an empty string returned by a successful page read", async () => {
  evalIn.mockResolvedValueOnce("");
  await sharePageAction("a", "askPage");
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "ask.agent", data: { prompt: "Help me understand Source",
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

it.each([
  ["askPage", "reload", "denied"],
  ["askSelection", "workspace", "reject"],
  ["askSelection", "project", "error"],
] as const)("keeps already sent Ask feedback off a retired source (%s, %s, %s)", async (action, change, status) => {
  type Reply = { ok: false; status: "denied" | "error"; handler: null; error: { code: string; message: string } };
  let reply!: (value: Reply) => void;
  let reject!: (reason: Error) => void;
  const pending = new Promise<Reply>((yes, no) => { reply = yes; reject = no; });
  send.mockReturnValueOnce(pending);
  const old = sharePageAction("a", action, action === "askSelection" ? "Reviewed selection" : undefined);
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]?.[0]).toEqual({ intent: "ask.agent", data: {
      prompt: action === "askPage" ? "Help me understand Source" : "Explain this selection from Source",
      attachments: [{ kind: "page", title: "Source", url: "https://source.example/", text: action === "askPage" ? "Page text" : "Reviewed selection" }],
    } });
    if (change === "reload") pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
    else if (change === "workspace") scope.workspace = "fixture/operations";
    else scope.project = "fixture/new-project";

    if (status === "reject") reject(new Error("Old fixture transport failure"));
    else reply({ ok: false, status, handler: null, error: { code: "fixture", message: "Old fixture refusal" } });
    await old;
    expect(quietToast).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);

    await sharePageAction("a", "askSelection", "New reviewed selection");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0].data.attachments[0].text).toBe("New reviewed selection");
    expect(quietToast).not.toHaveBeenCalled();
  } finally { reject(new Error("Fixture closed")); await old; }
});

it.each([
  ["none", "No Agent app is available for this action."],
  ["denied", "Browser wasn’t allowed to hand this to Agent."],
  ["error", "No app is available for this action."],
  ["reject", "Current fixture transport failure"],
] as const)("keeps feedback for an Ask failure on the same source (%s)", async (status, message) => {
  if (status === "reject") send.mockRejectedValueOnce(new Error(message));
  else send.mockResolvedValueOnce({ ok: false, status, handler: null });
  await sharePageAction("a", "askSelection", "Reviewed selection");
  expect(send).toHaveBeenCalledTimes(1);
  expect(quietToast).toHaveBeenCalledExactlyOnceWith(message);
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
it("opens the sheet with the page's text for Save page to Notes, and says when only its start was read", async () => {
  await sharePageAction("a", "notePage");
  expect(sheet().capture).toEqual({ url: "https://source.example/", title: "Source", text: "Page text", app: "Browser", prefer: "page" });
  expect(evalIn).toHaveBeenCalledExactlyOnceWith("a", 'String(document.body?.innerText ?? "").slice(0, 20000)');
  expect(send).not.toHaveBeenCalled();
  openView.mockClear(); evalIn.mockResolvedValue("x".repeat(20_000));
  await sharePageAction("a", "notePage");
  expect(sheet().capture.textCut).toBe(true);
});
function capturePageB() {
  tabs.value = { tabs: [...tabs.value.tabs, { id: "b", url: "https://new-capture.fixture.invalid/", title: "Newer source" }] };
  pages.value = { ...pages.value, b: { wvId: "view-b", loading: false, loadStart: 2, loadCompletion: 2 } };
}

it.each(["text", "failure"] as const)("does not let a retired whole-page Notes read replace or interrupt the newer capture (%s)", async outcome => {
  capturePageB();
  let finish!: (text: string) => void, fail!: (error: Error) => void;
  evalIn.mockReturnValueOnce(new Promise<string>((resolve, reject) => { finish = resolve; fail = reject; }));
  const old = sharePageAction("a", "notePage");
  try {
    evalIn.mockResolvedValueOnce("New reviewed page text");
    await sharePageAction("b", "notePage");
    expect(sheet().capture).toMatchObject({ url: "https://new-capture.fixture.invalid/", text: "New reviewed page text" });
    if (outcome === "failure") fail(new Error("Synthetic old read refused"));
    else finish("Old page text that must not replace the newer form");
    await old;
    expect(openView).toHaveBeenCalledTimes(1);
    expect(quietToast).not.toHaveBeenCalled();
    expect(evalIn.mock.calls.map(([tabId]) => tabId)).toEqual(["a", "b"]);
    expect(send).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  } finally { finish("Fixture finished"); await old; }
});

it("coalesces the identical in-flight whole-page Notes read and permits a deliberate retry after refusal", async () => {
  let fail!: (error: Error) => void;
  evalIn.mockReturnValueOnce(new Promise<string>((_resolve, reject) => { fail = reject; }));
  const old = sharePageAction("a", "notePage");
  try {
    await sharePageAction("a", "notePage");
    expect(evalIn).toHaveBeenCalledTimes(1);
    expect(openView).not.toHaveBeenCalled();
    fail(new Error("Synthetic current read refused"));
    await old;
    expect(quietToast).toHaveBeenCalledExactlyOnceWith("Browser couldn’t read this page for Notes. Try again after it loads, or save a selection.");
    expect(openView).not.toHaveBeenCalled();

    evalIn.mockResolvedValueOnce("Fresh deliberate retry");
    await sharePageAction("a", "notePage");
    expect(evalIn).toHaveBeenCalledTimes(2);
    expect(openView).toHaveBeenCalledTimes(1);
    expect(sheet().capture).toMatchObject({ text: "Fresh deliberate retry" });
  } finally { fail(new Error("Fixture finished")); await old; }
});

it("a fresh A → B → A choice reuses the exact pending read rather than duplicating it", async () => {
  capturePageB();
  let finishA!: (text: string) => void, finishB!: (text: string) => void;
  evalIn.mockReturnValueOnce(new Promise<string>(resolve => { finishA = resolve; }));
  evalIn.mockReturnValueOnce(new Promise<string>(resolve => { finishB = resolve; }));
  const a = sharePageAction("a", "notePage"), b = sharePageAction("b", "notePage");
  try {
    await sharePageAction("a", "notePage");
    finishB("Superseded B draft");
    await b;
    expect(openView).not.toHaveBeenCalled();
    finishA("Current A capture");
    await a;
    expect(evalIn.mock.calls.map(([tabId]) => tabId)).toEqual(["a", "b"]);
    expect(openView).toHaveBeenCalledTimes(1);
    expect(sheet().capture).toMatchObject({ url: "https://source.example/", text: "Current A capture" });
  } finally { finishA("Fixture finished"); finishB("Fixture finished"); await Promise.all([a, b]); }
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
it("opens a recipe without waiting for a busy page to evaluate", async () => {
  evalIn.mockReturnValue(new Promise(() => {}));
  await sharePageAction("a", "recipe");
  expect(evalIn).not.toHaveBeenCalled();
  expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.recipes", params: { recipeId: "summarise-page", inputs: { url: "https://source.example/" } } }));
});
it("limits Voice requests and reports an unavailable Voice app quietly", async () => {
  await sharePageAction("a", "speak", "x".repeat(2001)); expect(call).not.toHaveBeenCalled();
  call.mockRejectedValueOnce(new Error("Unavailable"));
  await sharePageAction("a", "speak", "Read this");
  expect(call).toHaveBeenCalledWith("voice.speak.v1", { text: "Read this" });
  expect(quietToast).toHaveBeenLastCalledWith("Voice is unavailable right now.");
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
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "ask.agent", data: { prompt: "Explain this selection from Source",
    attachments: [{ kind: "page", title: "Source", url: "https://source.example/", text: "Exact words from the second visit" }] } });
});
