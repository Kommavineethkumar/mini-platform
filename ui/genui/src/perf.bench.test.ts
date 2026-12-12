import { describe, expect, it } from "vitest";
import { createSurfaceStore } from "./store";

describe("genui perf regression guard", () => {
  it("keeps multi-surface updates scoped to the updated surface", () => {
    const store = createSurfaceStore();
    const surfaceCount = 20;
    let listenerCalls = 0;
    const unsubs: (() => void)[] = [];

    for (let i = 0; i < surfaceCount; i++) {
      const id = `surf_${i}`;
      store.apply({
        version: "1.0",
        createSurface: {
          surfaceId: id,
          components: [
            { id: "root", component: "Column", children: ["t1", "t2", "inp"] },
            { id: "t1", component: "Text", text: { "@path": "/title" } },
            { id: "t2", component: "Text", text: { "@path": "/body" } },
            { id: "inp", component: "TextField", label: "Input", value: { "@path": "/input" } },
          ],
          dataModel: { title: `Surface ${i}`, body: "Initial body", input: "" },
        },
      });
      // Simulate each mounted <Surface> subscribing to its own surfaceId
      unsubs.push(store.subscribe(() => {
        listenerCalls++;
      }, id));
    }

    const updates = 500;
    const t0 = performance.now();
    for (let u = 0; u < updates; u++) {
      store.setData("surf_0", "/input", `typed_${u}`);
      store.apply({
        version: "1.0",
        updateDataModel: { surfaceId: "surf_0", path: "/body", value: `streamed_${u}` },
      });
    }
    const elapsedMs = performance.now() - t0;
    for (const u of unsubs) u();

    console.log(JSON.stringify({
      bench: "genui.multi_surface_updates",
      surfaces: surfaceCount,
      updates: updates * 2,
      listenerCalls,
      totalMs: +elapsedMs.toFixed(2),
      msPerUpdate: +(elapsedMs / (updates * 2)).toFixed(4),
    }));
    expect(listenerCalls).toBe(updates * 2);
  });
});
