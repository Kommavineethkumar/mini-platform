// Labs, Ask from where it asked, round sixty-eight: every chip drawn at the box the engine named now also carries the control's name,
// so the page script can find it again when it has moved (core/askBeforeMark.ts). Here the agent's no, a pop-up's opener and a
// download's button, against a fake page script that only records what it was asked to run.
import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import type { AskAnchor } from "./core/askAnchor";

const on = signal(true);
const URL0 = "https://meet.example.com/room";
vi.mock("./askWhere", () => ({
  askWhereOn: on,
  agentNoes: signal([{ tabId: "t1", url: URL0, origin: "https://meet.example.com", permission: "camera" }]),
  popupFroms: signal([{ tabId: "t2", openerTabId: "t1", openerUrl: URL0 }]),
  downloadFroms: signal([{ rowId: "d1", tabId: "t1", pageUrl: URL0 }]),
}));

const { markAgentNo } = await import("./askAgentNoMarks");
const { markPopupOpener } = await import("./askPopupMarks");
const { markDownloadButton } = await import("./askDownloadMarks");

const anchor: AskAnchor = { kind: "element", box: { x: 100, y: 200, w: 120, h: 32 }, name: "Join with camera", vw: 1000, vh: 800 };

describe("the chips pass on the name of the control they were found for", () => {
  it("the agent's no: the script carries the box and the name", async () => {
    const scripts: string[] = [];
    const run = vi.fn(async (s: string) => { scripts.push(s); return { drawn: true }; });
    expect(await markAgentNo({ id: "t1", url: URL0, agent: true }, "https://meet.example.com", "camera", anchor, "r1", run)).toBe(true);
    expect(scripts[0]).toContain('NAME="Join with camera"');
    expect(scripts[0]).toContain('AT={"x":100,"y":200,"w":120,"h":32}');
  });

  it("a pop-up's opener and a download's button: the same", async () => {
    const scripts: string[] = [];
    const run = vi.fn(async (_tab: string, s: string) => { scripts.push(s); return { drawn: true }; });
    expect(await markPopupOpener({ id: "t1", url: URL0 }, "t2", anchor, run)).toBe(true);
    expect(await markDownloadButton({ id: "t1", url: URL0 }, "d1", anchor, run)).toBe(true);
    expect(scripts).toHaveLength(2);
    for (const s of scripts) expect(s).toContain('NAME="Join with camera"');
  });

  it("with the switch off nothing runs, name or not", async () => {
    on.value = false;
    const run = vi.fn(async () => ({ drawn: true }));
    expect(await markAgentNo({ id: "t1", url: URL0, agent: true }, "https://meet.example.com", "camera", anchor, "r2", run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    on.value = true;
  });
});
