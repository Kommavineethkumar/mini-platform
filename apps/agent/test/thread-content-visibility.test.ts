import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Chat.tsx windows the thread to the latest turns, and chatPlace / scrollItem measure real row boxes to restore a kept
// spot and to scroll to an item. A guessed intrinsic height for unseen rows would make those offsets drift, so the thread
// does not use content-visibility (the Files list, which has no window, does).
const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");

describe("agent thread rows", () => {
  it("do not skip layout with content-visibility", () => {
    expect(css).not.toMatch(/\.ag-thread[^{]*\{[^}]*content-visibility/);
  });
});
