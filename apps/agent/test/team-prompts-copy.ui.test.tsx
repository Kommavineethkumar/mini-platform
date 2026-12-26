// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepPrompt } from "../src/core/team/jobs";
import { checkPrompt, PROMPTS_ROOM } from "../src/core/team/prompts";
import { Controller } from "../src/ui/controller";
import { TeamPrompts } from "../src/ui/team/TeamPrompts";
import { type Person, teamRooms } from "./teamRooms";

const init = {
  settings: {},
  token: "fake",
  hostUrl: "http://invalid",
  app: { id: "dev.mini.agent", version: "1" },
  view: { id: "main", instance: "i", slot: "pane" },
  context: { workspace: "acc_1/ws_1" },
  theme: "light",
} as never;

const settle = async (turns = 6) => {
  for (let i = 0; i < turns; i++) await act(async () => { await new Promise((r) => setTimeout(r, 8)); });
};

function makeController(who: Person) {
  const toast = vi.fn();
  const mini = {
    context: { workspace: "acc_1/ws_1" },
    settings: {},
    on: () => () => {},
    kv: who.kv,
    collab: who.collab,
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { c: new Controller(mini as never, init), toast };
}

let root: HTMLElement;
let activeController: Controller | undefined;

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
});

afterEach(async () => {
  await act(() => render(null, root));
  activeController?.dispose();
  activeController = undefined;
  root.remove();
});

describe("TeamPrompts Save a copy", () => {
  it("copies a teammate's shared prompt with blanks into the person's own Prompt Library", async () => {
    const team = teamRooms();
    const amy = team.person("usr_amy", "Amy");
    const ben = team.person("usr_ben", "Ben");

    const promptText = "Summarise {{team}} progress for {{date}} in five bullet points.";
    const amyRoom = await amy.collab.room(PROMPTS_ROOM, { validate: checkPrompt });
    await keepPrompt(amyRoom as never, { id: "usr_amy", name: "Amy" }, { name: "Sprint review", text: promptText }, new AbortController().signal);

    const { c, toast } = makeController(ben);
    activeController = c;
    await c.load();

    const scope = await ben.collab.scope();
    if (!scope) throw new Error("expected collab scope");
    await act(() => render(<TeamPrompts c={c} scope={scope} start={undefined} onUse={() => {}} onClose={() => {}} />, root));
    await settle();

    const copyBtn = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((b) => b.getAttribute("aria-label") === "Save a copy of Sprint review");
    expect(copyBtn).toBeDefined();

    await act(() => { copyBtn?.click(); });
    await settle();

    const own = c.prompts.own();
    expect(own).toHaveLength(1);
    expect(own[0]?.title).toBe("Sprint review");
    expect(own[0]?.words).toBe(promptText);
    expect(own[0]?.blanks.map((b) => b.name)).toEqual(["team", "date"]);
    expect(toast).toHaveBeenCalledWith("Saved “Sprint review” to your prompts");
  });
});
