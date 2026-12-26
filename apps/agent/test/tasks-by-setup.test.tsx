// @vitest-environment happy-dom
// Tasks, by setup (src/ui/work/Together.tsx): what stands where, and that each press does what it says.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkRow } from "@mini/types/agentWork";
import { togetherWords, WorkCard, worthShowing } from "../src/ui/work/Together";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.restoreAllMocks(); });

const row = (o: Partial<WorkRow> = {}): WorkRow => ({ chat: "c1", title: "Faster start", at: Date.now(), run: "r1", stands: "working", fill: [], targets: [], signs: [], track: [], ways: [], guesses: [], found: [], ...o });
const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`Not there: ${words}. There is: ${[...document.querySelectorAll("button")].map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); await act(async () => { b.click(); }); };
const type = async (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

function show(w: WorkRow) {
  const onChat = vi.fn(), onChange = vi.fn(), call = vi.fn(async () => ({ steered: true }));
  const c = { requestPause: vi.fn(async () => {}), requestResume: vi.fn(async () => {}), requestStop: vi.fn(async () => {}), mini: { call }, store: {}, state: { tasks: { pausing: [] as string[] } } };
  act(() => { render(<WorkCard c={c as never} w={w} onChat={onChat} onCanvas={vi.fn()} onChange={onChange} />, root); });
  return { c, call, onChat, onChange };
}

describe("a card", () => {
  it("shows how it stands, its targets and signs", () => {
    show(row({ doing: "Read the profile", targets: [{ text: "Start under 200 ms", word: "Closer", tone: "ok", way: 0.5, line: "before 400 ms, now 300 ms", reads: "300 ms", from: "400 ms" }], signs: [{ label: "Measured", value: "Varies", tone: "warn" }, { label: "Security", value: "Nothing found", tone: "ok" }], track: [{ label: "Measure", state: "done" }, { label: "Change one thing", state: "now" }] }));
    // A sign that is fine takes no place on the card.
    expect(root.textContent).not.toContain("Nothing found");
    for (const t of ["Faster start", "Working", "Read the profile", "Start under 200 ms", "Closer", "300 ms", "was 400 ms", "Varies", "Change one thing", "2 of 2"]) expect(root.textContent).toContain(t);
    expect(root.querySelector<HTMLElement>(".wp-way > i")!.style.width).toBe("50%");
  });
  it("is paused, stopped and told something from here", async () => {
    const t = show(row());
    await press("More for Faster start"); await press("Pause");
    expect(t.c.requestPause).toHaveBeenCalledWith("r1");
    // Asked to pause and not there yet, as while a question waits: the pause can be taken back.
    t.c.state.tasks.pausing.push("r1");
    await press("More for Faster start"); await press("Go on");
    expect(t.c.requestResume).toHaveBeenCalledWith("r1");
    await press("More for Faster start"); await press("Tell it something…");
    await type(root.querySelector("input")!, "Leave the icons alone");
    await press("Send");
    expect(t.call).toHaveBeenCalledWith("agent.run.steer.v1", { task: "r1", text: "Leave the icons alone" });
    await press("More for Faster start"); await press("Stop");
    expect(t.c.requestStop).toHaveBeenCalledWith("r1");
  });
  it("has nothing to steer once it is over", () => {
    show(row({ stands: "done", result: { text: "Starts in 180 ms", met: 1, of: 1, left: [] } }));
    expect(button("More for Faster start")).toBeUndefined();
    expect(root.textContent).toContain("Starts in 180 ms");
  });
  it("answers its question through Mini", async () => {
    const posted: Record<string, unknown>[] = [], shell = { postMessage: (m: Record<string, unknown>) => { posted.push(m); queueMicrotask(() => window.dispatchEvent(Object.assign(new MessageEvent("message", { data: { mini: 1, type: "question.answer.result", re: m.id, ok: true } }), {}))); } };
    vi.spyOn(window, "parent", "get").mockReturnValue(shell as never);
    show(row({ stands: "asks", ask: { request: "q1", prompt: "Which page?", choices: [{ id: "a", label: "Home" }], words: true } }));
    await press("Home");
    expect(posted[0]).toMatchObject({ type: "question.answer", requestId: "q1", decision: "answer", choiceId: "a" });
  });
  it("sends a question it cannot show to the chat, and says why a private one is thin", async () => {
    const t = show(row({ stands: "asks", hidden: true, ask: { request: "q1", prompt: "It asks about something private. Answer it in the chat.", choices: [], elsewhere: true } }));
    expect(root.textContent).toContain("stays in its chat");
    await press("Answer in the chat");
    expect(t.onChat).toHaveBeenCalled();
  });
});

it("says in a line what there is, and is offered only when a chat works by a setup", () => {
  expect(togetherWords([row({ stands: "asks" }), row(), row(), row({ stands: "done" })])).toBe("1 needs you · 2 working");
  expect(togetherWords([row({ stands: "done" })])).toBe("Nothing needs you");
  expect(worthShowing({ convs: [{ id: "a", title: "a", updatedAt: 1 }] })).toBe(false);
  expect(worthShowing({ convs: [{ id: "a", title: "a", updatedAt: 1, setup: { id: "s", name: "S" } }] })).toBe(true);
});
