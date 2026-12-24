// @vitest-environment happy-dom
// A question from the search bar reaches an open Agent once (it came twice: as `view.params` and as `palette.ask`).
import { afterEach, expect, it, vi } from "vitest";
import { markReady, registerFrame, type FrameCtx } from "./bridge";
import { askAgent } from "./commands";
import { apps, layout } from "../state/store";

const app = (id: string) => ({ id, version: "1.0.0", enabled: true, manifest: { name: "Agent", category: "agent", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }) as never;
const open = (appId: string, ids: string[]) => {
  apps.value = [app(appId)];
  layout.value = { mode: 2, items: ids.map((id) => ({ id, appId, viewId: "main", slot: "pane" as const })) };
  return ids.map((id) => {
    const posted: string[] = [];
    const win = { postMessage: (m: { name?: string }) => { posted.push(m.name ?? ""); } } as unknown as Window;
    const reg = registerFrame({ itemId: id, appId, win, hostOrigin: "http://localhost", handler: () => {} } as unknown as FrameCtx);
    markReady(reg.ctx);
    return { posted, off: reg.unregister };
  });
};
let frames: ReturnType<typeof open> = [];
afterEach(() => { for (const f of frames) f.off(); layout.value = { mode: 1, items: [] }; vi.restoreAllMocks(); });

it("asks Mini's Agent once, in one view", () => {
  frames = open("dev.mini.agent", ["a1", "a2"]);
  expect(askAgent("What is next?")).toBe(true);
  expect(frames.flatMap((f) => f.posted)).toEqual(["view.params"]);
});

it("still hands it to another agent app the older way", () => {
  frames = open("com.other.agent", ["b1"]);
  askAgent("What is next?");
  expect(frames[0]!.posted).toContain("palette.ask");
});
