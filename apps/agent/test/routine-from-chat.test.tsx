// @vitest-environment happy-dom
// "Make this a routine…" in an answer's ⋯ menu: it opens Recipes' sheet with the chat and the message that got the answer, saves
// nothing itself, and is there only while Recipes is.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageMenu } from "../src/ui/MessageMenu";
import { MAKE_ROUTINE_LABEL, ROUTINE_PROMPT_MAX, makeRoutine, routineView } from "../src/ui/routineFromChat";

const chat = { id: "conv_1", title: "  Weekly\n numbers " };
const run = { prompt: "Sum up this week's numbers", mode: "ask" as const };
const openView = vi.fn(), invoke = vi.fn();
const controller = (actions: string[]) => ({ state: { actions: actions.map((id) => ({ id })) }, mini: { ui: { openView }, invoke }, set() {} }) as never;
const HERE = ["recipes.routine.create.v1"];

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.clearAllMocks(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

describe("the sheet it opens", () => {
  it("carries the chat, its title, the message and the mode, and nothing else", () => {
    expect(routineView(chat, run)).toEqual({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { tab: "routines", conversationId: "conv_1", label: "Weekly numbers", prompt: "Sum up this week's numbers", mode: "ask" } });
    expect(routineView({ ...chat, bot: true }, run).params).toMatchObject({ bot: true });
    expect(routineView(chat, { ...run, prompt: "x".repeat(9000) }).params.prompt).toHaveLength(ROUTINE_PROMPT_MAX);
    const sent = routineView({ ...chat, project: "Secret project" } as never, { ...run, segments: [{ type: "text", text: "The answer" }] } as never);
    expect(JSON.stringify(sent)).not.toMatch(/Secret|The answer/);
  });
  it("is not offered without Recipes, or with no message to send again", () => {
    expect(makeRoutine(controller([]), chat, run)).toBeUndefined();
    expect(makeRoutine(controller(HERE), chat, { ...run, prompt: " " })).toBeUndefined();
    expect(makeRoutine(controller(HERE), chat, run)).toBeTypeOf("function");
  });
});

describe("the row", () => {
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const row = () => rows().find((b) => b.querySelector(".l")?.textContent === MAKE_ROUTINE_LABEL);
  const show = async (actions: string[]) => {
    const c = controller(actions);
    await act(() => render(<MessageMenu c={c} itemId="i1" text={"# One\n\na\n\n## Two\n\nb"} what="answer" notes={{ id: chat.id, title: chat.title }} onRegenerate={() => {}} onRoutine={makeRoutine(c, chat, run)} />, root));
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click(); });
  };
  it("opens the sheet and closes the menu, making nothing by itself, and the menu stays within ten rows", async () => {
    await show(HERE);
    expect(rows().length).toBeLessThanOrEqual(10);
    await act(async () => { row()?.click(); });
    expect(openView.mock.calls).toEqual([[routineView(chat, run)]]);
    expect(invoke).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });
  it("is left out without Recipes", async () => {
    await show([]);
    expect(rows().length).toBeGreaterThan(0);
    expect(row()).toBeUndefined();
  });
});
