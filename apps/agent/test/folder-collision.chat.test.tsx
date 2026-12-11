// @vitest-environment happy-dom
// The folder-collision note inside the real Chat: it shows only when the host offers git (a worktree thread needs it),
// and only while another chat is running in this chat's folder.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import type { UiState } from "../src/ui/uiState";

function stub(withGit: boolean) {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    ...(withGit ? { git: {} } : {}),
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

/** Two chats in one folder, the second open, and the first running. */
async function twoChats(withGit: boolean) {
  const c = new Controller(stub(withGit) as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  await act(async () => { await c.createBot("Scout", "Researcher"); });
  const [scout, relay] = [c.state.conv?.id ?? "", c.state.convs.find((x) => x.title === "Relay")?.id ?? ""];
  await act(async () => { await c.open(scout); });
  const open = c.state.conv;
  await act(async () => {
    c.set({
      convs: c.state.convs.map((x) => ({ ...x, projectWorkspace: "w1" })),
      ...(open ? { conv: { ...open, projectWorkspace: "w1" } } : {}),
      sessions: { [relay]: { running: true } } as unknown as UiState["sessions"],
    });
  });
  await act(() => render(<Chat c={c} />, root));
  return c;
}

describe("The folder note in the chat", () => {
  it("names the running chat in the same folder when git is available", async () => {
    await twoChats(true);
    expect(root.querySelector("[data-folder-collision]")?.textContent).toContain("Relay");
  });

  it("is left out when the host offers no git, whatever else is running", async () => {
    await twoChats(false);
    expect(root.querySelector("[data-folder-collision]")).toBeNull();
  });
});
