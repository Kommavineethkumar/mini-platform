// @vitest-environment happy-dom
// Living seams: the Agent reports text, a link or a picture that lands in a chat's message box from another pane, by kind
// only, never the words or the file. Nothing outside the message box, and nothing the box refuses.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSeam } from "@mini/sdk/seam";
import { Composer } from "../src/ui/parts";
import { outsideChat, watchSeams } from "../src/seams";

const root = document.createElement("div");
const elsewhere = document.createElement("input"); // a field outside any message box (a search, a Bot Studio field)
document.body.append(root, elsewhere);

type Fake = { types: string[]; files?: { type: string; name?: string }[]; data?: Record<string, string> };
const transfer = (f: Fake) => ({ types: f.types, files: f.files ?? [], items: [], getData: (k: string) => f.data?.[k] ?? "" });

describe("the Agent and Living seams", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let stop: () => void;
  let c: Record<string, unknown> & { attachImageFiles: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
  beforeEach(async () => {
    sent = []; t = 0;
    c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {},
      attachImageFiles: vi.fn(async () => {}), set: vi.fn(),
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off" };
    await act(async () => { render(<Composer c={c as never} s={state as never} />, root); });
    stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
  });
  afterEach(() => { stop(); render(null, root); });

  const fire = async (target: Element, type: "paste" | "drop", f: Fake) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: transfer(f) });
    await act(async () => { target.dispatchEvent(e); await new Promise((r) => setTimeout(r, 0)); });
    t += 1000;
  };
  const box = () => root.querySelector("textarea")!;

  it("reports text pasted into the message box, and never the words", async () => {
    await fire(box(), "paste", { types: ["text/plain"], data: { "text/plain": "the quarterly numbers" } });
    expect(sent).toEqual([{ kind: "text" }]);
    expect(JSON.stringify(sent)).not.toContain("quarterly");
  });

  it("reports a picture dropped on the message box, which takes it, and never the file", async () => {
    await fire(box(), "drop", { types: ["Files"], files: [{ type: "image/png", name: "plan.png" }] });
    expect(c.attachImageFiles).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([{ kind: "image", via: "drop" }]);
    expect(JSON.stringify(sent)).not.toContain("plan");
  });

  it("does not report a file the message box refuses", async () => {
    await fire(box(), "drop", { types: ["Files"], files: [{ type: "video/quicktime", name: "a.mov" }] });
    expect(c.attachImageFiles).not.toHaveBeenCalled();
    expect(c.set).toHaveBeenCalled(); // refused in words
    expect(sent).toEqual([]);
  });

  it("leaves out what lands outside a message box", async () => {
    await fire(elsewhere, "paste", { types: ["text/plain"], data: { "text/plain": "x" } });
    await fire(elsewhere, "drop", { types: ["text/plain"], data: { "text/plain": "x" } });
    expect(sent).toEqual([]);
  });

  it("outsideChat: a message box is the composer region, and a drop of only other files is left out", () => {
    const at = (target: EventTarget, type: string, dt?: unknown) => { const e = new Event(type); Object.defineProperty(e, "target", { value: target }); if (dt) Object.defineProperty(e, "dataTransfer", { value: dt }); return e; };
    expect(outsideChat(at(box(), "paste"))).toBe(false);
    expect(outsideChat(at(elsewhere, "paste"))).toBe(true);
    expect(outsideChat(at(box(), "drop", transfer({ types: ["text/plain"] })))).toBe(false);
    expect(outsideChat(at(box(), "drop", transfer({ types: ["Files"], files: [{ type: "image/png" }, { type: "application/pdf" }] })))).toBe(false);
    expect(outsideChat(at(box(), "drop", transfer({ types: ["Files"], files: [{ type: "text/csv" }] })))).toBe(true);
  });
});
