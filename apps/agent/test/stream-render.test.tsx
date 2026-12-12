// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { RunBody } from "../src/ui/parts";

it("keeps historical Markdown stable while a reply streams", () => {
  const root = document.createElement("div");
  const history = Array.from({ length: 30 }, (_, i) => ({
    id: `past-${i}`, status: "done", steps: [], sources: [],
    segments: [{ type: "text", text: `Historical ${i}: **important**\n\n- first\n- second` }],
  }));
  const controller = {} as never;
  const split = vi.spyOn(String.prototype, "split");
  const show = (text: string, status = "running") => act(() => render(<div aria-live="polite">
    {history.map((run) => <RunBody key={run.id} run={run as never} c={controller} compact />)}
    <RunBody key="live" run={{ id: "live", status, steps: [], sources: [], segments: [{ type: "text", text }] } as never} c={controller} compact />
  </div>, root));
  try {
    show("start");
    let text = "start";
    for (let i = 0; i < 80; i++) { text += ` ${i}`; show(text); }
    const historicalParses = split.mock.contexts.filter((value) => String(value).startsWith("Historical ")).length;
    // Each past message is read once, however many tokens the live one streams: one cut into blocks, then one line split per block (a paragraph and a list).
    expect(historicalParses).toBe(30 * 2);
    const messages = () => Array.from(root.querySelectorAll(".msg-agent"));
    expect(messages()).toHaveLength(31);
    expect(messages().slice(0, 30).map((message) => message.textContent)).toEqual(history.map((_, i) => `Historical ${i}: importantfirstsecond`));
    // The live reply flows in behind the tokens (ui/flow.ts): what shows is the start of what has arrived.
    const flowing = messages().at(-1)?.textContent ?? "";
    expect(flowing.length).toBeLessThan(text.length);
    expect(text.startsWith(flowing)).toBe(true);
    expect(root.querySelector('.caret[aria-hidden="true"]')).not.toBeNull();
    show(text, "done");
    expect(root.querySelector(".caret")).toBeNull();
    expect(messages().at(-1)?.textContent).toBe(text);
    history[0].segments[0].text = "Historical revised: **updated**";
    show(text, "done");
    expect(messages()[0].textContent).toBe("Historical revised: updated");
  } finally {
    split.mockRestore();
    act(() => render(null, root));
  }
});
