// @vitest-environment happy-dom
// A question from the search bar reaches an open Agent once (it came twice: as `view.params` and as `palette.ask`).
import { afterEach, expect, it, vi } from "vitest";
import { markReady, registerFrame, type FrameCtx } from "./bridge";
import { askAgent, handlePaletteDispatch } from "./commands";
import { openWith } from "./palette/mentionRun";
import { apps, layout } from "../state/store";

const app = (id: string) => ({ id, version: "1.0.0", enabled: true, manifest: { name: "Agent", category: "agent", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }) as never;
const open = (appId: string, ids: string[]) => {
  apps.value = [app(appId)];
  layout.value = { mode: 2, items: ids.map((id) => ({ id, appId, viewId: "main", slot: "pane" as const })) };
  return ids.map((id) => {
    const posted: string[] = [], given: unknown[] = [];
    const win = { postMessage: (m: { name?: string; args?: { params?: unknown } }) => { posted.push(m.name ?? ""); given.push(m.args?.params); } } as unknown as Window;
    const reg = registerFrame({ itemId: id, appId, win, hostOrigin: "http://localhost", handler: () => {} } as unknown as FrameCtx);
    markReady(reg.ctx);
    return { posted, given, off: reg.unregister };
  });
};
let frames: ReturnType<typeof open> = [];
afterEach(() => { for (const f of frames) f.off(); layout.value = { mode: 1, items: [] }; vi.restoreAllMocks(); });

it("asks Mini's Agent once, in one view", () => {
  frames = open("dev.mini.agent", ["a1", "a2"]);
  expect(askAgent("What is next?")).toBe(true);
  expect(frames.flatMap((f) => f.posted)).toEqual(["view.params"]);
});

it("says that the person asked only of words typed there, not of those a kept command holds", () => {
  frames = open("dev.mini.agent", ["a1"]);
  askAgent("What is next?");
  handlePaletteDispatch({ kind: "agent", text: "And after that?" });
  askAgent("What did I save?", false);
  handlePaletteDispatch({ kind: "agent", text: "What do I follow?", command: true });
  expect(frames[0]!.given).toEqual([
    { prompt: "What is next?", source: "palette" }, { prompt: "And after that?", source: "palette" },
    { prompt: "What did I save?", send: true, source: "launcher" }, { prompt: "What do I follow?", send: true, source: "launcher" },
  ]);
});

it("says it of a question typed with things named by @, too", () => {
  frames = open("dev.mini.agent", ["a1"]);
  openWith("What is in @Plan?", [{ label: "@Plan" }] as never, []);
  expect(frames[0]!.given).toEqual([expect.objectContaining({ prompt: "What is in @Plan?", source: "palette" })]);
});

it("still hands it to another agent app the older way", () => {
  frames = open("com.other.agent", ["b1"]);
  askAgent("What is next?");
  expect(frames[0]!.posted).toContain("palette.ask");
});
