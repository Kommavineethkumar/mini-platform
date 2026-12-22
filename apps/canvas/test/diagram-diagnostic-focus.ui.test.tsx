// @vitest-environment happy-dom
// Render the view's synthetic failure only: no App/controller, parser, model, submit or clipboard.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { startAsk, type Ask } from "../src/diagramAsk";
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

// Test-only supplied controller: the real View sees only fake state.

it.each(["retry owns focus", "newer outside focus", "background"] as const)(
  "keeps the diagram's retry transition usable: %s", async owner => {
    const root = document.body.appendChild(document.createElement("div"));
    const outside = document.body.appendChild(document.createElement("button"));
    const active = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const prompt = "A synthetic prompt";
    const raw = "flowchart TD\n  literal <fixture diagnostic>";
    const events = {
      onComposition: vi.fn(), onAsk: vi.fn(), onWant: vi.fn(), onSend: vi.fn(),
      onCancel: vi.fn(), onDone: vi.fn(), onBack: vi.fn(), onClose: vi.fn(),
    };
    function Probe() {
      const [state, setState] = useState<Ask>({ step: "failed", error: "Expected a closing bracket", line: 2, raw });
      return <DiagramPanel mode="new" subject="" path={null} ask={prompt} want="auto" state={state}
        written={0} change={null} full={null} unfinished={false} {...events} onSend={() => {
          events.onSend();
          setState(startAsk(prompt));
          if (owner === "newer outside focus") outside.focus();
          if (owner === "background") active.mockReturnValue(false);
        }} />;
    }
    try {
      await act(async () => { render(<Probe />, root); });
      const dialog = root.querySelector('[role="dialog"]');
      if (!dialog) throw new Error("Missing fixture dialog");
      const btn = (name: string) => [...dialog.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
      const retry = btn("Try again");
      const diagnostic = dialog.querySelector<HTMLTextAreaElement>(".canvas-diagram-raw textarea");
      if (!retry || !diagnostic) throw new Error("Missing fixture controls");
      expect(diagnostic.readOnly).toBe(true);
      diagnostic.focus();
      diagnostic.setSelectionRange(12, raw.length);
      expect(diagnostic.value.slice(diagnostic.selectionStart, diagnostic.selectionEnd)).toBe(raw.slice(12));
      retry.focus();
      expect(document.activeElement).toBe(retry);
      await act(async () => { retry.click(); });
      const cancel = btn("Cancel");
      if (!cancel) throw new Error("Missing waiting Cancel");
      expect(root.querySelector('[role="dialog"]')).toBe(dialog);
      expect(retry.isConnected).toBe(false);
      expect(diagnostic.isConnected).toBe(false);
      expect(cancel.disabled).toBe(false);
      expect(dialog.querySelector('[role="status"]')?.textContent).toContain("Asking the model");
      expect(events.onSend).toHaveBeenCalledTimes(1);
      for (const [name, fn] of Object.entries(events)) if (name !== "onSend") expect(fn).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(owner === "retry owns focus" ? cancel : owner === "background" ? document.body : outside);
    } finally {
      await act(async () => { render(null, root); });
      root.remove();
      outside.remove();
      active.mockRestore();
    }
  },
);
