// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { applyVisual, visualOf } from "../src/core/visual";
import { PreviewPane } from "../src/ui/PreviewPane";
import type { Call } from "../src/ui/usePreview";

let calls: Call[] = [];
const frame = { current: null };
vi.mock("../src/ui/usePreview", () => ({
  usePreview: () => ({ frame, calls, errors: [], toast: "", reloadMs: null, saveReload: null, doc: "" }),
}));

let root: HTMLElement;
beforeEach(() => { calls = []; root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const action = "canvas.widget.boards.v1";
const connected = `Simulated connected action: ${action}`;
const draft = draftOf("focus");
const visual = visualOf(draft);
const wired = applyVisual(draft, {
  ...visual,
  blocks: visual.blocks.map((b) => b.kind === "Button" ? { ...b, action } : b),
});
const draw = (mode: "guided" | "generic" | "nonvisual" = "guided") =>
  act(() => render(<PreviewPane draft={mode === "nonvisual" ? draft : wired} theme="light" onTheme={() => {}} only={mode === "generic" ? undefined : "view"} />, root));
const details = () => root.querySelector<HTMLDetailsElement>("details.calls")!;
const receipt = "Connected action simulated. No live action ran.";

describe("diagnostics in a visual draft preview", () => {
  it("starts with a closed disclosure without implying that an action already ran", async () => {
    await draw();
    expect(details().querySelector("summary")?.textContent).toContain("Preview details");
    expect(details().open).toBe(false);
    expect(root.textContent).not.toContain(receipt);
    const iframe = root.querySelector("iframe")!;
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
  });

  it("shows plain confirmation outside the disclosure for the exact connected simulation", async () => {
    await draw();
    calls = [{ n: 1, kind: "ui", what: connected }];
    await draw();
    expect(root.textContent).toContain(receipt);
    expect(details().textContent).not.toContain(receipt);
    expect(details().open).toBe(false);
    expect(details().querySelector(".log")?.textContent).toContain(action);

    // Native disclosure state stays with the person when new diagnostics arrive.
    details().open = true;
    calls = [...calls, { n: 2, kind: "log", what: "ctx.log" }];
    await draw();
    expect(details().open).toBe(true);
    calls = [];
    await draw();
    expect(root.textContent).not.toContain(receipt);
  });

  it("does not mistake another action or ordinary diagnostic for a confirmed simulation", async () => {
    calls = [
      { n: 1, kind: "ui", what: connected + ".different" },
      { n: 2, kind: "log", what: connected },
      { n: 3, kind: "ui", what: "openView" },
    ];
    await draw();
    expect(root.textContent).not.toContain(receipt);
  });

  it("leaves developer and nonvisual diagnostics expanded and unchanged", async () => {
    calls = [{ n: 1, kind: "ui", what: connected }];
    for (const mode of ["generic", "nonvisual"] as const) {
      await draw(mode);
      expect(details().open).toBe(true);
      expect(details().querySelector("summary")?.textContent).toContain("Pretend SDK calls");
      expect(root.textContent).not.toContain(receipt);
    }
  });
});
