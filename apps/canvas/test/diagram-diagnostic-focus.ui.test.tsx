// @vitest-environment happy-dom
// Render the view's synthetic failure only: no App/controller, parser, model, submit or clipboard.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { DiagramPanel } from "../src/DiagramPanel";

it("lets the keyboard reach a diagnostic without making it editable", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const promptText = "A synthetic prompt";
  const example = "flowchart TD\n  literal <fixture diagnostic>";
  const events = {
    onComposition: vi.fn(), onAsk: vi.fn(), onWant: vi.fn(), onSend: vi.fn(),
    onCancel: vi.fn(), onDone: vi.fn(), onBack: vi.fn(), onClose: vi.fn(),
  };
  try {
    await act(async () => {
      render(<DiagramPanel mode="new" subject="" path={null} ask={promptText} want="auto"
        state={{ step: "failed", error: "Expected a closing bracket", line: 2, raw: example }}
        written={0} change={null} full={null} unfinished={false} {...events} />, root);
    });
    const dialog = root.querySelector('[role="dialog"][aria-label="Describe a diagram"]');
    const prompt = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe the diagram"]');
    const label = [...root.querySelectorAll("label")].find(el => el.textContent === "What came back");
    const id = label?.getAttribute("for");
    const diagnostic = id ? document.getElementById(id) : null;
    if (!dialog || !prompt || !(diagnostic instanceof HTMLTextAreaElement)) throw new Error("Missing diagram inputs");
    expect(dialog.contains(diagnostic)).toBe(true);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Line 2: Expected a closing bracket");
    expect(prompt.value).toBe(promptText);
    expect(prompt.disabled).toBe(false);
    expect(prompt.readOnly).toBe(false);
    expect(diagnostic.value).toBe(example);

    // DOM focusability and selection, not a native Tab/Ctrl+C or a clipboard read.
    await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    diagnostic.focus();
    diagnostic.setSelectionRange(12, example.length);
    const focusable = !diagnostic.disabled && diagnostic.tabIndex >= 0 && document.activeElement === diagnostic;
    expect(diagnostic.value.slice(diagnostic.selectionStart, diagnostic.selectionEnd)).toBe(example.slice(12));
    expect(diagnostic.value).toBe(example);
    for (const fn of Object.values(events)) expect(fn).not.toHaveBeenCalled();
    expect({ focusable, readOnly: diagnostic.readOnly }).toEqual({ focusable: true, readOnly: true });
  } finally {
    await act(async () => { render(null, root); });
    root.remove();
  }
});
