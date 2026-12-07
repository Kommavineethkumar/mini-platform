// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNow } from "../src/ui/bits";

const MINUTE = 60_000;
/** Each second in its own act, so every state update is flushed to a render. */
const run = async (ms: number) => { for (let t = 0; t < ms; t += 1000) await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); };
let renders = 0;
function Clock({ visible }: { visible: boolean }) { useNow(visible, 1000); renders++; return null; }

describe("a countdown whose app shows only while the shell has it visible", () => {
  const root = document.createElement("div");
  beforeEach(() => { vi.useFakeTimers(); renders = 0; });
  afterEach(() => { render(null, root); vi.useRealTimers(); });

  it("re-renders nothing over 10 minutes while parked, and 600 times while visible", async () => {
    await act(async () => { render(h(Clock, { visible: false }), root); });
    const mounted = renders;
    await run(10 * MINUTE);
    expect(renders - mounted).toBe(0); // gated on the document alone this ticked 600 times
    await act(async () => { render(h(Clock, { visible: true }), root); });
    const shown = renders;
    await run(10 * MINUTE);
    expect(renders - shown).toBe(600);
  });
});
