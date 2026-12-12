import { expect, it, vi } from "vitest";
import { ChildControl } from "../src/core/child-control";
import { Control } from "../src/core/control";
import { MemoryKv } from "../src/core/store";

it("waits for an in-flight background poll before a child checkpoint proceeds", async () => {
  const store = new MemoryKv();
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const parent = Object.assign(new Control(), { poll: vi.fn(() => pending) });
  const child = new ChildControl(store, parent);
  child.bind("child");
  try {
    await store.set("stop:child", true);
    const backgroundPoll = child.poll();
    const checkpoint = child.poll().then(() => child.signal.aborted);
    release();
    expect(await checkpoint).toBe(true);
    await backgroundPoll;
    expect(parent.poll).toHaveBeenCalledTimes(1);
  } finally { child.dispose(); }
});
