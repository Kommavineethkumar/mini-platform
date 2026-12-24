// @vitest-environment happy-dom
import { h, render } from "preact";
import { describe, expect, it } from "vitest";
import { Card, Icon, IconButton, ListRow } from "../src/components";
import { setTooltipMode } from "../src/tooltip";

describe("@mini/kit render performance benchmark and regression guard", () => {
  it("mounts 200 Icons (parsed VNodes) + 100 zero-hook native IconButtons + 50 static Cards/ListRows cleanly", () => {
    setTooltipMode("native");
    const host = document.createElement("div");
    document.body.appendChild(host);

    const tree = () =>
      h(
        "div",
        null,
        Array.from({ length: 200 }, (_, i) => h(Icon, { key: `ic-${i}`, name: i % 2 === 0 ? "search" : "check" })),
        Array.from({ length: 100 }, (_, i) =>
          h(IconButton, { key: `btn-${i}`, icon: "plus", label: `Action ${i}`, onClick: () => {} }),
        ),
        Array.from({ length: 50 }, (_, i) =>
          h(Card, { key: `c-${i}` }, h(ListRow, { title: `Row ${i}`, subtitle: "Subtext" })),
        ),
      );

    // Warm up and verify permanent invariants:
    render(tree(), host);
    expect(host.querySelectorAll("svg path").length).toBeGreaterThanOrEqual(300);
    expect(host.querySelectorAll("button.mini-ib").length).toBe(100);
    expect(document.querySelectorAll(".mini-tooltip").length).toBe(0);
    render(null, host);

    const N = 15;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      render(tree(), host);
      render(null, host);
    }
    const elapsedMs = (performance.now() - t0) / N;

    host.remove();
    expect(elapsedMs).toBeGreaterThan(0);
    console.log(
      `[BENCH kit.render] mount+unmount(200 Icons + 100 IconButtons + 50 Cards/ListRows)=${elapsedMs.toFixed(2)}ms/iter`,
    );
  });
});
