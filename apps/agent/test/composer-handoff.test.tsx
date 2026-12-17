// @vitest-environment happy-dom
// A hand-off's draft in a new chat survives a starter sent from the hero: real Controller and session, stub Mini,
// and the composer keyed by the chat the way Chat renders it (so the new chat's composer is replaced when its chat exists).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest, Conversation } from "../src/core/types";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Composer, LiveRunBody } from "../src/ui/parts";

/** The element the test expects, or a clear failure. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected element is missing"); return x; };

const browserFixture = vi.hoisted(() => ({
  send: vi.fn(),
  evaluate: vi.fn(),
  toast: vi.fn(),
  scope: { account: "fixture", workspace: "local:w", project: "brief-review" },
  tabs: { value: { tabs: [
    { id: "brief", url: "https://fixture.invalid/brief", title: "Team brief" },
    { id: "private", url: "https://fixture.invalid/private-sentinel", title: "PRIVATE-TITLE", private: true },
  ] } },
  pages: { value: { brief: { wvId: "fixture-view", loadStart: 1, loadCompletion: 1 } } },
}));
vi.mock("../../browser/src/mini", () => ({ mini: { context: browserFixture.scope, intents: { send: browserFixture.send } } }));
vi.mock("../../browser/src/pages", () => ({ evalIn: browserFixture.evaluate, pages: browserFixture.pages }));
vi.mock("../../browser/src/state", () => ({ tabs: browserFixture.tabs }));
vi.mock("../../browser/src/live", () => ({ quietToast: browserFixture.toast }));

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

function stubMini(scriptedAnswer = "Sure.") {
  const kv = new Map<string, unknown>();
  const requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => {},
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    // Chats and unsent messages are kept with compare-and-swap, like the real storage.kv.
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      yield { type: "text", text: scriptedAnswer };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, requests };
}

const lastUser = (r: CompleteRequest) => {
  const m = r.messages[r.messages.length - 1];
  return typeof m.content === "string" ? m.content : JSON.stringify(m.content);
};

const starters = [{ slug: "triage-tasks", prompt: "Review open tasks and suggest priorities" }];

function View({ c }: { c: Controller }) {
  const s = useCtl(c);
  const convId = s.conv?.id;
  return <Composer key={convId ?? "new"} c={c} s={s} hero={convId ? undefined : { tagline: "test", starters }} />;
}

/** Let the run, storage and the composer's draft lookup settle, drawing as they go. */
const settle = async (c: Controller) => {
  for (let i = 0; i < 5; i++) await act(async () => { await c.session.idle(); await new Promise((r) => setTimeout(r, 0)); });
};

describe("an earlier chat read from the composer", () => {
  it.each(["same chat", "another chat", "leave and return"] as const)("keeps a late attachment tied to its draft visit (%s)", async (move) => {
    const { mini, requests } = stubMini();
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    const chat = (id: string, title: string, text: string): Conversation => ({
      id, title, createdAt: 1, updatedAt: 1, history: [], items: [{ kind: "user", id: `item-${id}`, text, at: 1 }],
    });
    const earlier = chat("earlier", "Research outline", "Earlier chat words");
    const readChat = c.store.getConversation.bind(c.store);
    let release!: (value: Conversation) => void;
    const held = new Promise<Conversation>((resolve) => { release = resolve; });
    const read = vi.spyOn(c.store, "getConversation").mockImplementation((id) => id === earlier.id ? held : readChat(id));
    try {
      await c.store.saveConversation(earlier);
      await c.store.saveConversation(chat("a", "First destination", "First history"));
      await c.store.saveConversation(chat("b", "Second destination", "Second history"));
      await c.load({ openLast: false });
      expect(await c.open("a")).toBe(true);
      await act(async () => { render(<View c={c} />, root); });
      await settle(c);
      const box = () => must(root.querySelector("textarea"));
      const type = async (value: string) => {
        await act(() => {
          box().focus();
          box().value = value;
          box().setSelectionRange(value.length, value.length);
          box().dispatchEvent(new Event("input", { bubbles: true }));
        });
      };
      await type("Compare @research");
      const row = must(root.querySelector(".ag-mention-menu [role=option]"));
      expect(row.textContent).toContain("Research outline");
      await act(async () => { row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); });
      expect(read).toHaveBeenCalledWith(earlier.id);
      expect(box().value).toBe("Compare ");
      expect(c.state.attachments).toEqual([]);

      if (move !== "same chat") {
        await act(async () => { expect(await c.open("b")).toBe(true); });
        if (move === "leave and return") await act(async () => { expect(await c.open("a")).toBe(true); });
        await settle(c);
      }
      await type("A newer draft");
      await act(async () => { release(earlier); });
      await settle(c);
      expect(box().value).toBe("A newer draft");
      expect(c.state.error).toBeUndefined();
      expect(requests).toEqual([]);
      if (move === "same chat") {
        expect(c.state.attachments).toEqual([expect.objectContaining({ kind: "chat", refId: "earlier", text: expect.stringContaining("Earlier chat words") })]);
        expect(root.textContent).toContain("Research outline");
      } else {
        expect(c.state.conv?.id).toBe(move === "another chat" ? "b" : "a");
        expect(c.state.attachments).toEqual([]);
        expect(root.textContent).not.toContain("Research outline");
      }
    } finally {
      release(earlier);
      read.mockRestore();
      c.dispose();
    }
  });
});

describe("a hand-off draft in a new chat and a starter", () => {
  it("keeps the hand-off text and chips visible when the starter creates the chat, and sends them later", async () => {
    const { mini, requests } = stubMini();
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    await act(async () => { c.applyLaunch(parseLaunch({ prefill: "Why did this fail?", attachments: [{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }], source: "terminal" })); });
    await settle(c);
    const box = () => must(root.querySelector("textarea"));
    expect(box().value).toBe("Why did this fail?");
    expect(c.state.attachments).toHaveLength(1);

    const chip = must([...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].find((b) => b.dataset.slug === "triage-tasks"));
    await act(async () => { chip.click(); });
    await settle(c);

    // The starter made the chat and went out alone.
    const convId = c.state.conv?.id;
    expect(convId).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("Review open tasks and suggest priorities");
    expect(lastUser(requests[0])).not.toContain("error: missing x");
    // The hand-off is still there, in the new chat's composer, and kept as that chat's draft (not the next new chat's).
    expect(box().value).toBe("Why did this fail?");
    expect(c.state.attachments).toEqual([{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }]);
    expect(root.textContent).toContain("zsh");
    expect(await c.draftOf(convId)).toBe("Why did this fail?");
    expect(await c.draftOf(undefined)).toBe("");

    // Sending it later takes the text and the chips together, and clears both.
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(2);
    expect(lastUser(requests[1])).toContain("Why did this fail?");
    expect(lastUser(requests[1])).toContain("error: missing x");
    expect(c.state.conv?.id).toBe(convId);
    expect(box().value).toBe("");
    expect(c.state.attachments).toHaveLength(0);
    expect(await c.draftOf(convId)).toBe("");
    c.dispose();
  });

  it("does not show a typed first message again once its chat exists", async () => {
    const { mini, requests } = stubMini();
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    const box = () => must(root.querySelector("textarea"));
    await act(() => { box().value = "hello there"; box().dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(1);
    expect(c.state.conv?.id).toBeTruthy();
    expect(box().value).toBe("");
    expect(await c.draftOf(c.state.conv!.id)).toBe("");
    c.dispose();
  });
});


it("can remove just one of two same-URL excerpts before sending the draft", async () => {
  const { mini, requests } = stubMini();
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  try {
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    const handoff = (excerpt: string) => c.applyLaunch(parseLaunch({ prompt: "Compare evidence", page: { url: "https://fixture.invalid/notes", title: "Release notes", text: excerpt } }));
    await act(async () => {
      handoff("ALPHA-PASSAGE");
      handoff("BRAVO-PASSAGE");
      handoff("ALPHA-PASSAGE");
    });
    await settle(c);
    expect(requests).toHaveLength(0);
    expect(c.state.attachments.map((a) => a.excerpt)).toEqual(["ALPHA-PASSAGE", "BRAVO-PASSAGE"]);
    const names = [...root.querySelectorAll<HTMLButtonElement>("button[aria-label]")];
    const remove = names.find((b) => /^Remove Release notes.*ALPHA-PASSAGE/.test(b.getAttribute("aria-label") ?? ""));
    expect(remove).toBeDefined();
    expect(root.textContent).toContain("BRAVO-PASSAGE");
    await act(async () => { remove?.click(); });
    expect(c.state.attachments.map((a) => a.excerpt)).toEqual(["BRAVO-PASSAGE"]);
    await act(async () => { root.querySelector("textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("URL: https://fixture.invalid/notes");
    expect(lastUser(requests[0])).toContain("BRAVO-PASSAGE");
    expect(lastUser(requests[0])).not.toContain("ALPHA-PASSAGE");
  } finally { c.dispose(); }
});

it("takes one current Browser selection into the real Agent composer and one explicit scripted turn", async () => {
  const { capturePageActionSource, sharePageAction } = await import("../../browser/src/integrations");
  const { mini, requests } = stubMini();
  const scope = browserFixture.scope;
  const c = new Controller({ ...mini, context: scope } as never, {
    settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" },
    view: { id: "main", instance: "i", slot: "pane" }, context: scope, theme: "light",
  } as never);
  const exact = "SELECTED-PASSAGE\n  with its spacing";
  try {
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    browserFixture.send.mockImplementation(async (intent: unknown) => {
      c.applyLaunch(parseLaunch(intent));
      return { ok: true };
    });
    browserFixture.evaluate.mockImplementation(async (_id: string, expression: string) =>
      expression.includes("getSelection") ? exact : "UNSELECTED-PAGE-BODY");

    const stale = capturePageActionSource("brief");
    expect(stale).toBeDefined();
    browserFixture.pages.value.brief.loadCompletion = 2;
    await act(async () => {
      await sharePageAction("brief", "askSelection", "STALE-EXCERPT", stale);
      await sharePageAction("private", "askSelection", "PRIVATE-EXCERPT");
    });
    expect(browserFixture.evaluate).not.toHaveBeenCalled();
    expect(browserFixture.send).not.toHaveBeenCalled();

    await act(async () => { await sharePageAction("brief", "askSelection"); });
    await settle(c);
    expect(browserFixture.evaluate).toHaveBeenCalledTimes(1);
    expect(browserFixture.send).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(0);
    expect(c.state.attachments).toEqual([{
      kind: "page", label: "Team brief", url: "https://fixture.invalid/brief",
      text: `URL: https://fixture.invalid/brief\n\n${exact}`, excerpt: exact,
    }]);
    expect(root.querySelector("textarea")?.value).toBe("Explain this selection from Team brief");

    await act(async () => { root.querySelector("textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain(exact);
    expect(lastUser(requests[0])).not.toMatch(/UNSELECTED|STALE-EXCERPT|PRIVATE-EXCERPT|private-sentinel/);
  } finally { c.dispose(); }
});

it.skipIf(!process.env.MINI_P427_FIXTURE)("joins Browser selection, scripted Agent turn and real Portal share", async () => {
  const f = JSON.parse(process.env.MINI_P427_FIXTURE!) as Record<"base" | "org" | "workspace" | "project" | "author" | "reader" | "outside", string>;
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || base.pathname.replace(/\/$/, "") !== "/portal/v1")
    throw new Error("Use the disposable Portal fixture.");
  const raw = async (token: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(base.href.replace(/\/$/, "") + path, { method, redirect: "error", signal: AbortSignal.timeout(4500),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    if (!response.ok) throw { status: response.status };
    return value;
  };
  const ctx = { account: "fixture", org: `fixture/${f.org}`, workspace: `fixture/${f.workspace}`, project: `fixture/${f.project}` };
  const exact = "MARKED-FIXTURE-PASSAGE: check the handover list.";
  const answer = "REVIEWED-FIXTURE-ANSWER: remember the handover list.";
  const { mini, requests } = stubMini(answer);
  const writes: unknown[] = [];
  const storage = {
    ...mini.kv,
    compareExchange: async (key: string, expected: unknown, next: unknown, workspace: string) => {
      expect(workspace).toBe(ctx.workspace);
      const wrap = (value: unknown) => ({ present: value !== undefined, value });
      return (await mini.cap("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(next) })).swapped;
    },
  };
  const connected = {
    ...mini, context: ctx, kv: storage,
    portal: { request: async (account: string, method: string, path: string, body?: unknown) => {
      expect(account).toBe(ctx.account);
      const reply = await raw(f.author, method, path, body);
      if (method === "POST") {
        writes.push(body);
        throw new Error("Fixture dropped the committed share reply");
      }
      return reply;
    } },
  };
  const c = new Controller(connected as never, {
    settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" },
    view: { id: "main", instance: "i", slot: "pane" }, context: ctx, theme: "light",
  } as never);
  const { capturePageActionSource, sharePageAction } = await import("../../browser/src/integrations");
  const oldScope = { ...browserFixture.scope };
  const oldPages = browserFixture.pages.value;
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
  const click = (name: string) => act(async () => button(name)?.click());
  const shown = (name: string) => vi.waitFor(() => expect(button(name), `${name} / ${root.textContent}`).toBeTruthy(), { timeout: 3500 });
  const list = async (token: string) => (await raw(token, "GET", `/orgs/${f.org}/snapshots`)).snapshots;
  try {
    Object.assign(browserFixture.scope, ctx);
    browserFixture.pages.value = { brief: { wvId: "fixture-view", loadStart: 1, loadCompletion: 1 } };
    browserFixture.send.mockReset().mockImplementation(async (intent: unknown) => { c.applyLaunch(parseLaunch(intent)); return { ok: true }; });
    browserFixture.evaluate.mockReset().mockImplementation(async (_id: string, expression: string) =>
      expression.includes("getSelection") ? exact : "UNSELECTED-FIXTURE-PAGE-BODY");
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    const stale = capturePageActionSource("brief");
    browserFixture.pages.value.brief.loadCompletion = 2;
    await act(async () => {
      await sharePageAction("brief", "askSelection", "STALE-FIXTURE-PASSAGE", stale);
      await sharePageAction("private", "askSelection", "PRIVATE-FIXTURE-PASSAGE");
      await sharePageAction("brief", "askSelection");
    });
    await settle(c);
    expect(browserFixture.send).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(0);
    expect(c.state.conv).toBeUndefined();
    await click("Use current project…"); await shown("Use this project");
    expect(root.textContent).toContain("Mini 1.4");
    await click("Cancel");
    expect(c.state.conv).toBeUndefined();
    expect(requests).toHaveLength(0);
    await click("Use current project…"); await shown("Use this project"); await click("Use this project");
    await settle(c);
    expect(c.state.conv?.projectId).toBe(ctx.project);
    expect(requests).toHaveLength(0);
    expect(root.querySelector("textarea")?.value).toBe("Explain this selection from Team brief");
    await act(async () => { root.querySelector("textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain(exact);
    expect(lastUser(requests[0])).not.toMatch(/UNSELECTED|STALE-FIXTURE|PRIVATE-FIXTURE|private-sentinel/);
    const runId = c.state.conv?.lastRunId;
    if (!runId) throw new Error("The actual Agent run did not finish.");
    expect(c.state.runs[runId]?.status).toBe("done");
    expect(c.state.runs[runId]?.skillsContext).toEqual({ workspace: ctx.workspace, project: ctx.project });
    expect(c.state.conv?.items.some(item => item.kind === "run" && item.runId === runId)).toBe(true);
    const draw = () => act(async () => render(<LiveRunBody runId={runId} c={c} shareAnswer />, root));
    await draw();
    await shown("Share answer"); await click("Share answer"); await shown("Share this answer");
    expect(root.querySelector('[aria-label="Answer to share"]')?.textContent).toBe(answer);
    await click("Cancel");
    expect(await list(f.reader)).toEqual([]);
    await click("Share answer"); await shown("Share this answer"); await click("Share this answer");
    await shown("Check Portal");
    await act(async () => render(null, root)); await draw();
    await click("Share answer"); await shown("Check Portal"); await click("Check Portal");
    await vi.waitFor(() => expect(root.textContent).toContain("Your teammates can open it"));
    expect(writes).toEqual([{ title: "Agent answer", content: answer }]);
    const received = await list(f.reader);
    expect(received).toHaveLength(1);
    expect((await raw(f.reader, "GET", `/snapshots/${received[0].id}`)).content).toBe(answer);
    expect(await list(f.outside)).toEqual([]);
    await expect(raw(f.outside, "GET", `/snapshots/${received[0].id}`)).rejects.toMatchObject({ status: 404 });
  } finally {
    Object.assign(browserFixture.scope, oldScope);
    delete (browserFixture.scope as { org?: string }).org;
    browserFixture.pages.value = oldPages;
    browserFixture.send.mockReset(); browserFixture.evaluate.mockReset(); c.dispose();
  }
}, 18000);

it.each([false, true])("prepares the explicit project without reusing a canceled review (reopen: %s)", async reopen => {
  const { mini, requests } = stubMini();
  const scope = { account: "account", org: "account/org", workspace: "account/workspace", project: "account/project" };
  const c = new Controller({ ...mini, context: scope, portal: { request: async () => ({
    user: { id: "author", name: "Fixture Author" },
    orgs: [{ id: "org", name: "Fixture Organisation", workspaces: [{ id: "workspace", projects: [{ id: "project", name: "Brief review" }] }] }],
  }) } } as never, {
    settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" },
    view: { id: "main", instance: "i", slot: "pane" }, context: scope, theme: "light",
  } as never);
  try {
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    await act(async () => c.applyLaunch(parseLaunch({ prompt: "Review the brief", page: { title: "Brief", url: "https://fixture.invalid/brief", text: "Selected draft passage." } })));
    await settle(c);
    const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
    const click = (label: string) => act(async () => button(label)?.click());
    await click("Use current project…");
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture Organisation / Brief review"));
    expect(root.textContent).toContain("Portal account: Fixture Author");
    const prepare = vi.spyOn(c, "prepareCurrentProjectDraft");
    const oldConfirm = must(button("Use this project"));
    await act(async () => {
      must(button("Cancel")).click();
      if (reopen) must(button("Use current project…")).click();
      oldConfirm.click();
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(c.state.conv).toBeUndefined();
    expect(requests).toHaveLength(0);
    if (!reopen) await click("Use current project…");
    await vi.waitFor(() => expect(button("Use this project")).toBeTruthy());
    await act(async () => {
      const apply = must(button("Use this project"));
      apply.click();
      apply.click();
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    await settle(c);
    expect(requests).toHaveLength(0);
    expect(c.state.conv?.projectId).toBe(scope.project);
    expect(c.state.attachments).toHaveLength(1);
    expect(root.querySelector("textarea")?.value).toBe("Review the brief");
    await act(async () => { root.querySelector("textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(c);
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("Selected draft passage.");
    expect(c.state.runs[c.state.conv!.lastRunId!].skillsContext).toEqual({ workspace: scope.workspace, project: scope.project });
  } finally { c.dispose(); }
});

it("retries an unreadable project preview in place without touching the unsent draft", async () => {
  const { mini, requests } = stubMini();
  const scope = { account: "account", org: "account/org", workspace: "account/workspace", project: "account/project" };
  const read = vi.fn().mockRejectedValueOnce(new Error("Portal temporarily unavailable")).mockResolvedValue({
    user: { id: "author", name: "Fixture Author" },
    orgs: [{ id: "org", name: "Fixture Organisation", workspaces: [{ id: "workspace", projects: [
      { id: "project", name: "Original project" }, { id: "updated", name: "Updated project" },
    ] }] }],
  });
  const c = new Controller({ ...mini, context: scope, portal: { request: read } } as never, {
    settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" },
    view: { id: "main", instance: "i", slot: "pane" }, context: scope, theme: "light",
  } as never);
  const prepare = vi.spyOn(c, "prepareCurrentProjectDraft");
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
  try {
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    await act(async () => c.applyLaunch(parseLaunch({ prompt: "Keep this draft", page: { title: "Brief", url: "https://fixture.invalid/brief", text: "Selected draft passage." } })));
    await settle(c);
    const attachments = c.state.attachments;
    await act(async () => { must(button("Use current project…")).click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check the current project. Nothing was sent."));
    expect(button("Use this project")).toBeUndefined();
    const retry = button("Check project again");
    expect(retry).toBeDefined();
    scope.project = "account/updated";
    await act(async () => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture Organisation / Updated project"));
    expect(root.textContent).not.toContain("Original project");
    expect(read.mock.calls).toEqual([["account", "GET", "/me"], ["account", "GET", "/me"]]);
    expect(prepare).not.toHaveBeenCalled();
    expect(c.state.conv).toBeUndefined();
    expect(c.state.attachments).toEqual(attachments);
    expect(root.querySelector("textarea")?.value).toBe("Keep this draft");

    await act(async () => { must(button("Use this project")).click(); });
    await settle(c);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(c.state.conv?.projectId).toBe("account/updated");
    expect(c.state.attachments).toEqual(attachments);
    expect(root.querySelector("textarea")?.value).toBe("Keep this draft");
    expect(requests).toEqual([]);
  } finally { await c.dispose(); }
});

it.each(["typing", "account switch", "Portal identity replacement"])("does not take over an unsent draft when project preparation overlaps %s", async change => {
  const { mini, requests } = stubMini();
  const scope = { account: "account", org: "account/org", workspace: "account/workspace", project: "account/project" };
  const membership = { user: { id: "author" }, orgs: [{ id: "org", workspaces: [{ id: "workspace", projects: [{ id: "project", name: "Brief review" }] }] }] };
  let finish!: () => void;
  const pending = new Promise<typeof membership>(resolve => { finish = () => resolve(membership); });
  let calls = 0;
  const c = new Controller({ ...mini, context: scope, portal: { request: () => ++calls === 1 ? Promise.resolve(membership) : pending } } as never, {
    settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" },
    view: { id: "main", instance: "i", slot: "pane" }, context: scope, theme: "light",
  } as never);
  const put = (text: string) => act(async () => {
    const input = must(root.querySelector("textarea"));
    input.value = text; input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await c.load({ openLast: false });
    await act(async () => { render(<View c={c} />, root); });
    await put("Original private draft");
    const review = await c.reviewCurrentProjectDraft();
    if (!review) throw new Error("Expected a preview");
    const saving = c.prepareCurrentProjectDraft(review);
    await expect(c.prepareCurrentProjectDraft(review)).resolves.toBe(false);
    await expect(c.send("Must wait for scope")).resolves.toBe(false);
    if (change === "typing") await put("Private draft with new typing");
    else if (change === "account switch") scope.account = "different-account";
    else membership.user = { id: "other-signed-in-person" };
    finish();
    await expect(saving).resolves.toBe(false);
    expect(c.state.conv).toBeUndefined();
    expect(root.querySelector("textarea")?.value).toBe(change === "typing" ? "Private draft with new typing" : "Original private draft");
    expect(requests).toHaveLength(0);
  } finally { finish(); c.dispose(); }
});

it.each([true, false])("clears the completed reviewed launch only if the composer wasn't edited (%s)", async edited => {
  const { mini, requests } = stubMini();
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" },
    view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  const text = "Review this fixture";
  let finish!: (accepted: boolean) => void;
  const launch = vi.spyOn(c, "launchReview").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const box = () => must(root.querySelector("textarea"));
  const type = (value: string) => {
    box().value = value;
    box().dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await c.load({ openLast: false });
    await act(() => render(<View c={c} />, root));
    await act(() => type(text));
    await act(async () => { await c.reviewContext(text); });
    const start = await vi.waitFor(() => must([...root.querySelectorAll("button")].find(b => b.textContent === "Launch")));
    await act(() => start.click());
    expect(launch).toHaveBeenCalledTimes(1);
    if (edited) {
      await act(() => type("A separate draft"));
      await act(() => type(text));
    }
    await act(async () => { c.set({ contextReview: undefined }); finish(true); });
    expect(box().value).toBe(edited ? text : "");
    expect(await c.draftOf(undefined)).toBe(edited ? text : "");
    expect(requests).toEqual([]);
  } finally {
    finish?.(false);
    launch.mockRestore();
    c.dispose();
  }
});
