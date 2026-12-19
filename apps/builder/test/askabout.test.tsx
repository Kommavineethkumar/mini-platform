// @vitest-environment happy-dom
// Ask without changing (Labs): a question about the app gets a short answer in the chat, and nothing in the app changes.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import type { EngineModel } from "../src/core/app/engine";
import type { PromptMessage } from "../src/core/app/prompt";
import { ASK_MAX_TOKENS, askAbout, askMessages, askOn, askSource, MAX_ASK_SOURCE_CHARS, parseAnswer, sayOf } from "../src/core/askabout";
import type { Turn } from "../src/core/types";
import { Thread, type ThreadAsk } from "../src/ui/Thread";

const fakeModel = (chunks: ModelChunk[], seen: { messages?: PromptMessage[]; maxTokens?: number } = {}): EngineModel =>
  (messages, options) => {
    seen.messages = messages;
    seen.maxTokens = options.maxTokens;
    return (async function* () { for (const c of chunks) yield c; })();
  };

describe("asking about an app", () => {
  it("is off unless the switch is on", () => {
    expect(askOn(undefined)).toBe(false);
    expect(askOn({ labsAskAbout: "true" })).toBe(false);
    expect(askOn({ labsAskAbout: true })).toBe(true);
  });

  it("sends the app as it is, the notes, the last few questions, then the question", () => {
    const m = askMessages("<html><body>Tally</body></html>", "  Why is the total wrong? ", [
      { q: "Old 1", say: "A" }, { q: "Old 2", say: "B" }, { q: "Old 3", say: "C" }, { q: "Old 4", say: "D" }, { q: "Old 5", say: "E", change: "Add a reset" },
    ], ["It's for nurses"]);
    expect(m[0].role).toBe("system");
    expect(m[0].content).toMatch(/Never show code/);
    expect(m[1].content).toContain("<body>Tally</body>");
    expect(m[1].content).toContain("It's for nurses");
    expect(m.filter((x) => x.role === "user").map((x) => x.content).slice(1)).toEqual(["Old 2", "Old 3", "Old 4", "Old 5", "Why is the total wrong?"]);
    expect(m[m.length - 2].content).toBe("E\nChange: Add a reset");
  });

  it("cuts a very large app and says so", () => {
    const big = "x".repeat(MAX_ASK_SOURCE_CHARS + 10);
    expect(askSource(big).length).toBeLessThan(big.length + 60);
    expect(askSource(big)).toContain("the rest of the app is left out");
    expect(askSource("<p>small</p>")).toBe("<p>small</p>");
  });

  it("splits the answer from the change it suggests, and drops any code", () => {
    expect(parseAnswer("The total skips empty rows.\nChange: Count empty rows as zero")).toEqual({ say: "The total skips empty rows.", change: "Count empty rows as zero" });
    expect(parseAnswer("It works offline.")).toEqual({ say: "It works offline." });
    expect(parseAnswer("**Change:** \"Make the buttons bigger\"").change).toBe("Make the buttons bigger");
    expect(parseAnswer("Here:\n```js\nlet a = 1;\n```\nThat is all.").say).toBe("Here:\n\nThat is all.");
    expect(parseAnswer("").say).toBe("I couldn't find an answer to that.");
    expect(sayOf("Partly writ")).toBe("Partly writ");
    expect(sayOf("")).toBe("");
  });

  it("streams a short answer from the model and changes nothing", async () => {
    const seen: { messages?: PromptMessage[]; maxTokens?: number } = {};
    const parts: string[] = [];
    const a = await askAbout(fakeModel([{ type: "text", text: "Because empty rows " }, { type: "text", text: "are skipped.\nChange: Count empty rows" }, { type: "done" }], seen),
      "<html></html>", "Why is the total wrong?", { signal: new AbortController().signal, onText: (t) => parts.push(t) });
    expect(a).toEqual({ q: "Why is the total wrong?", say: "Because empty rows are skipped.", change: "Count empty rows" });
    expect(seen.maxTokens).toBe(ASK_MAX_TOKENS);
    expect(parts[0]).toBe("Because empty rows");
  });

  it("reports a model error", async () => {
    await expect(askAbout(fakeModel([{ type: "error", error: { message: "No model is set up" } }]), "<html></html>", "Why?", { signal: new AbortController().signal }))
      .rejects.toThrow("No model is set up");
  });
});

describe("the chat", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const turns: Turn[] = [{ id: "1", at: 1, ask: "A tally", sha: "a", status: "done", fixes: 0, added: [] }];
  const show = (ask?: ThreadAsk, running = false) => act(() => {
    render(h(Thread, { turns, head: 0, running: running ? { ask: "Make it blue" } : undefined, onSend: () => {}, onStop: () => {}, ...(ask ? { ask } : {}) }), root);
  });
  const type = async (words: string) => {
    const box = root.querySelector("textarea") as HTMLTextAreaElement;
    await act(() => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const askBtn = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Ask");

  it("has no Ask button while the switch is off", async () => {
    await show();
    expect(askBtn()).toBeUndefined();
  });

  it("sends the words as a question with Ask, not as a change", async () => {
    const questions: string[] = [];
    await show({ asked: [], onAsk: (q) => questions.push(q), onStop: () => {} });
    expect(askBtn()?.disabled).toBe(true);
    await type("Why is the total wrong?");
    await act(() => { askBtn()?.click(); });
    expect(questions).toEqual(["Why is the total wrong?"]);
    expect((root.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });

  it("shows the answer after the change it was asked about, and puts its change in the box", async () => {
    await show({ asked: [{ q: "Why?", say: "Empty rows are skipped.", change: "Count empty rows as zero", after: 1 }], onAsk: () => {}, onStop: () => {} });
    const answer = root.querySelector(".bd-asked");
    expect(answer?.textContent).toContain("Empty rows are skipped.");
    expect(answer?.textContent).toContain("Nothing in your app changed.");
    const use = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Put in the box");
    await act(() => { use?.click(); });
    expect((root.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Count empty rows as zero");
  });

  it("shows an answer as it arrives, with Stop", async () => {
    let stopped = 0;
    await show({ asked: [], answering: { q: "Why?", soFar: "Because" }, onAsk: () => {}, onStop: () => { stopped += 1; } });
    expect(root.querySelector(".bd-asked[aria-busy='true']")?.textContent).toContain("Because");
    const stop = [...root.querySelectorAll<HTMLButtonElement>(".bd-asked button")].find((b) => b.textContent === "Stop");
    await act(() => { stop?.click(); });
    expect(stopped).toBe(1);
  });

  it("reads the selected earlier version and keeps its answer beside that turn, not an undone change", async () => {
    const first = await commit(undefined, {
      html: "<html><body>Only a tally</body></html>",
      header: { name: "Tally", description: "Count things.", icon: "check", permissions: [] },
      ask: "A tally", status: "done", at: 1,
    });
    const second = await commit(first, { html: "<html><body>Tally with reset</body></html>", ask: "Add a reset", status: "done", at: 2 });
    const initial = { ...withApp(draftOf("focus"), second), projectId: "tally" };
    const requests: PromptMessage[][] = [];
    const complete: EngineModel = async function* (messages) {
      requests.push(messages);
      yield { type: "text", text: "Only a tally.\nChange: Add a timer" };
    };
    const host: Host = {
      store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model: { complete, catalog: async () => ({ access: "ready" }) },
      settings: () => ({ labsAskAbout: true, labsVersions: true }),
    };
    await act(() => { render(h(App, { initial, host }), root); });
    const versions = () => root.querySelectorAll<HTMLButtonElement>(".bd-versions button");
    await act(() => { versions()[0].click(); });
    expect(versions()[0].getAttribute("aria-current")).toBe("true");
    await type("What can I do here?");
    await act(async () => { askBtn()?.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(requests[0]?.[1].content).toContain("<body>Only a tally</body>");
    expect(requests[0]?.[1].content).not.toContain("Tally with reset");
    const answer = root.querySelector(".bd-asked");
    expect(answer?.textContent).toContain("Only a tally.");
    const use = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Put in the box");
    await act(() => { use?.click(); });
    expect(root.querySelector("textarea")?.value).toBe("Add a timer");
    expect(requests).toHaveLength(1);
    expect(versions()).toHaveLength(2);
    expect(answer?.previousElementSibling?.textContent).toContain("A tally");
    expect(answer?.nextElementSibling?.textContent).toContain("Undone");
    await act(() => { versions()[1].click(); });
    expect(versions()[1].getAttribute("aria-current")).toBe("true");
    expect(root.querySelector(".bd-asked")?.previousElementSibling?.textContent).toContain("A tally");
  });

  it.each(["switch apps", "turn Ask off"])("drops a pending answer and its context when you %s, even if the stream closes cleanly", async (action) => {
    const draft = async (name: string) => {
      const app = await commit(undefined, {
        html: `<!doctype html><html><body><h1>${name}</h1></body></html>`,
        header: { name, description: "Count things.", icon: "check", permissions: [] },
        ask: "A tally", status: "done", at: 1,
      });
      return { ...withApp(draftOf("focus"), app), name, projectId: name };
    };
    let finish!: () => void;
    const closing = new Promise<void>((resolve) => { finish = resolve; });
    const requests: PromptMessage[][] = [];
    const complete: EngineModel = async function* (messages) {
      requests.push(messages);
      if (requests.length === 1) {
        yield { type: "text", text: "First reply.\nChange: Add a dial" };
        await closing;
      } else yield { type: "text", text: "Second reply.\nChange: Add a timer" };
    };
    let open!: (params: unknown) => void | Promise<void>;
    let settings!: (s: Record<string, unknown>) => void;
    const host: Host = {
      store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model: { complete, catalog: async () => ({ access: "ready" }) },
      settings: () => ({ labsAskAbout: true }), onSettings: (cb) => { settings = cb; },
      onViewParams: (cb) => { open = cb; return () => {}; },
    };
    await host.store.save(await draft("second"));
    await act(async () => { render(h(App, { initial: await draft("first"), host }), root); });
    await type("First question?");
    await act(async () => { askBtn()?.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(root.querySelector(".bd-asked")?.textContent).toContain("First reply.");
    if (action === "switch apps") await act(async () => { await open({ project: "second" }); });
    else await act(() => { settings({ labsAskAbout: false }); });
    expect(root.querySelector(".bd-asked")).toBeNull();
    await act(async () => { finish(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    if (action === "turn Ask off") await act(() => { settings({ labsAskAbout: true }); });
    expect(root.querySelector(".bd-asked")).toBeNull();
    await type("Second question?");
    await act(async () => { askBtn()?.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(requests[1]?.[1].content).toContain(action === "switch apps" ? "<h1>second</h1>" : "<h1>first</h1>");
    expect(JSON.stringify(requests[1])).not.toMatch(/First question|First reply|Add a dial/);
    expect(root.querySelector(".bd-asked")?.textContent).toContain("Second reply.");
    const use = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Put in the box");
    await act(() => { use?.click(); });
    expect(root.querySelector("textarea")?.value).toBe("Add a timer");
    expect(requests).toHaveLength(2);
  });

  it("hides Ask while a change runs", async () => {
    await show({ asked: [], onAsk: () => {}, onStop: () => {} }, true);
    expect(askBtn()).toBeUndefined();
  });
});
