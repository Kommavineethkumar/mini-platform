// @vitest-environment happy-dom
// Pausing the run you are watching, from the chat: a row of the header's More menu and a command in the command bar, both
// only while a run is going, flipping to "Cancel pause" and "Resume the run". The pause itself is the controller's
// (`requestPause`, `requestResume`), which these only start.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { filterCommands, paletteCommands } from "../src/ui/CommandPalette";
import { closeMore, moreRow, pickMore } from "./headerMore";

function stub() {
  const data = new Map<string, unknown>();
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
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
  return { mini };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" } };

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

/** A controller with an ordinary chat open (not a bot's), with `render` of the chat. */
async function setup() {
  const c = new Controller(stub().mini as never, init as never);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Scout", "Researcher"); });
  const conv = c.state.conv;
  if (!conv) throw new Error("no chat");
  await act(() => c.set({ conv: { ...conv, bot: undefined } as never }));
  await act(() => render(<Chat c={c} />, root));
  return c;
}
/** The chat has a run going: `pausing` when a pause is asked for, `paused` once it holds. */
async function run(c: Controller, how: "going" | "pausing" | "paused" | "taken" | "waiting" = "going") {
  const id = c.state.conv?.id ?? "";
  const session = { ...c.state.session, running: true, runId: how === "waiting" ? undefined : "r1", conversationId: id, waiting: how === "waiting" || undefined, pauseRequested: how === "going" || how === "waiting" ? undefined : true };
  const runs = { r1: { id: "r1", segments: [], steps: [], status: "running", ...(how === "paused" || how === "taken" ? { paused: true } : {}), ...(how === "taken" ? { takenOver: true } : {}) } };
  await act(() => c.set({ session, runs: runs as never }));
}
const moreLabels = () => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].map((b) => b.textContent?.trim());
const pauseCommand = (c: Controller) => paletteCommands(c, c.state).find((x) => x.id === "run.pause");

describe("Pause from the chat", () => {
  it("shows no Pause while nothing runs, in the menu or the command bar", async () => {
    const c = await setup();
    expect(await moreRow("Pause the run")).toBeUndefined();
    expect(pauseCommand(c)).toBeUndefined();
  });

  it("puts Pause first in More while a run is going, and starts the pause for that run", async () => {
    const c = await setup();
    const requestPause = vi.spyOn(c, "requestPause").mockResolvedValue();
    await run(c);
    expect(await moreRow("Pause the run")).toBeDefined();
    expect(moreLabels()[0]).toBe("Pause the run");
    await closeMore();
    await pickMore("Pause the run");
    expect(requestPause).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("adds no button to the bar", async () => {
    const c = await setup();
    const before = [...document.querySelectorAll("header button")].length;
    await run(c);
    const after = [...document.querySelectorAll("header button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    expect(after.length).toBe(before + 1); // Stop, which a run always brought
    expect(after).not.toContain("Pause");
  });

  it("says Cancel pause until the run holds, and picking it resumes", async () => {
    const c = await setup();
    const requestResume = vi.spyOn(c, "requestResume").mockResolvedValue();
    await run(c, "pausing");
    expect(await moreRow("Pause the run")).toBeUndefined();
    await closeMore();
    await pickMore("Cancel pause");
    expect(requestResume).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("says Resume the run once it holds", async () => {
    const c = await setup();
    const requestResume = vi.spyOn(c, "requestResume").mockResolvedValue();
    await run(c, "paused");
    await closeMore();
    await pickMore("Resume the run");
    expect(requestResume).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("offers nothing for a run that waits for a free slot, or one the person took over", async () => {
    const c = await setup();
    await run(c, "waiting");
    expect(await moreRow("Pause the run")).toBeUndefined();
    expect(pauseCommand(c)).toBeUndefined();
    await closeMore();
    await run(c, "taken");
    for (const label of ["Pause the run", "Cancel pause", "Resume the run"]) expect(await moreRow(label)).toBeUndefined();
    expect(pauseCommand(c)).toBeUndefined();
  });

  it("offers nothing in a bot's chat", async () => {
    const c = await setup();
    const conv = c.state.conv;
    await act(() => c.set({ conv: { ...conv, bot: true } as never }));
    await run(c);
    expect(await moreRow("Pause the run")).toBeUndefined();
    expect(pauseCommand(c)).toBeUndefined();
  });
});

describe("Pause in the command bar", () => {
  it("lists it only while a run is going, found by hold or wait, and flips with the run", async () => {
    const c = await setup();
    await run(c);
    expect(pauseCommand(c)).toMatchObject({ label: "Pause the run", group: "Run" });
    expect(pauseCommand(c)?.keys).toBeUndefined();
    expect(filterCommands(paletteCommands(c, c.state), "hold").map((x) => x.id)).toContain("run.pause");
    await run(c, "pausing");
    expect(pauseCommand(c)?.label).toBe("Cancel pause");
    await run(c, "paused");
    expect(pauseCommand(c)?.label).toBe("Resume the run");
  });

  it("starts the pause for the run it was listed for", async () => {
    const c = await setup();
    const requestPause = vi.spyOn(c, "requestPause").mockResolvedValue();
    await run(c);
    await act(async () => { await pauseCommand(c)?.run(); });
    expect(requestPause).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("does nothing when the open chat changed before it was picked", async () => {
    const c = await setup();
    const requestPause = vi.spyOn(c, "requestPause").mockResolvedValue();
    await run(c);
    const cmd = pauseCommand(c);
    await act(() => c.set({ conv: { ...c.state.conv, id: "other" } as never }));
    await act(async () => { await cmd?.run(); });
    expect(requestPause).not.toHaveBeenCalled();
  });

  it("does nothing when the run ended before it was picked", async () => {
    const c = await setup();
    const requestPause = vi.spyOn(c, "requestPause").mockResolvedValue();
    await run(c);
    const cmd = pauseCommand(c);
    await act(() => c.set({ session: { ...c.state.session, running: false, runId: undefined } }));
    await act(async () => { await cmd?.run(); });
    expect(requestPause).not.toHaveBeenCalled();
  });

  it("does not turn a second press of Pause into a resume", async () => {
    const c = await setup();
    const requestPause = vi.spyOn(c, "requestPause").mockResolvedValue();
    const requestResume = vi.spyOn(c, "requestResume").mockResolvedValue();
    await run(c);
    const cmd = pauseCommand(c);
    await run(c, "pausing");
    await act(async () => { await cmd?.run(); });
    expect(requestPause).not.toHaveBeenCalled();
    expect(requestResume).not.toHaveBeenCalled();
  });
});
