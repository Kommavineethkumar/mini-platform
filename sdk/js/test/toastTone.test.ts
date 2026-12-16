import { describe, expect, it } from "vitest";
import { Bridge, type BridgeEnv } from "../src/bridge";
import { makeUi } from "../src/ui";

describe("mini.ui.toast and mini.ui.toastError", () => {
  it("toast stays plain; toastError tells the shell this is a failure", () => {
    const sent: unknown[] = [];
    const env: BridgeEnv = { parent: { postMessage: (m) => { sent.push(m); } }, isTop: false, listen: () => () => {} };
    const ui = makeUi(new Bridge(env));
    ui.toast("Link copied");
    ui.toast("Saved", "Undo");
    ui.toastError("Couldn't copy the link");
    expect(sent).toEqual([
      { mini: 1, type: "toast", text: "Link copied" },
      { mini: 1, type: "toast", text: "Saved", action: "Undo" },
      { mini: 1, type: "toast", text: "Couldn't copy the link", tone: "error" },
    ]);
  });
  it("toast carries a second button only beside a first (PO4)", () => {
    const sent: unknown[] = [];
    const env: BridgeEnv = { parent: { postMessage: (m) => { sent.push(m); } }, isTop: false, listen: () => () => {} };
    const ui = makeUi(new Bridge(env));
    ui.toast("Draft saved", "Open", "Share");
    ui.toast("Saved", undefined, "Share");
    ui.toast("Saved", "Undo", "");
    expect(sent).toEqual([
      { mini: 1, type: "toast", text: "Draft saved", action: "Open", secondAction: "Share" },
      { mini: 1, type: "toast", text: "Saved" },
      { mini: 1, type: "toast", text: "Saved", action: "Undo" },
    ]);
  });
});
