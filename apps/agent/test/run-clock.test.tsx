// @vitest-environment happy-dom
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveDur } from "../src/ui/run/RunClock";

describe("Agent elapsed time", () => {
  const root = document.createElement("div");
  afterEach(() => {
    render(null, root);
    vi.useRealTimers();
  });

  it("does not report wall time as the duration of a stopped step missing an end time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(15_000);
    render(<LiveDur from={5_000} live={false} />, root);
    expect(root.textContent).toBe("Duration unavailable");
    vi.setSystemTime(30_000);
    render(<LiveDur from={5_000} live={false} />, root);
    expect(root.textContent).toBe("Duration unavailable");
    expect(root.querySelector('[role="timer"]')).toBeNull();
  });

  it("still shows real elapsed time for a live or completed step", () => {
    vi.useFakeTimers();
    vi.setSystemTime(15_000);
    render(<LiveDur from={5_000} live />, root);
    expect(root.textContent).toBe("0:10");
    render(<LiveDur from={5_000} to={8_000} live={false} />, root);
    expect(root.textContent).toBe("0:03");
  });
});
