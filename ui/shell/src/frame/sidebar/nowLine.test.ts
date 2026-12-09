// The timeline's Now marker is one colour in every sidebar layout: red, as in the vision (TAB-10), in Day (.sb-now,
// sidebar.css) and in Thread (.th-now, thread.css). Audit D-10 found Thread painting it with the open app's accent.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const paints = (css: string, sel: string) =>
  [...css.matchAll(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^{]*\\{([^}]*)\\}`, "g"))]
    .flatMap((m) => [...(m[1] ?? "").matchAll(/(?:^|;)\s*(?:background|color):\s*([^;]+)/g)].map((d) => (d[1] ?? "").trim()));

describe("the Now marker", () => {
  it("is red in Day and in Thread, never the app accent", () => {
    const day = paints(read("../../sidebar.css"), ".sb-now");
    const thread = paints(read("./thread.css"), ".th-day .th-now");
    expect(day.length).toBeGreaterThan(0);
    expect(thread.length).toBeGreaterThan(0);
    for (const v of [...day, ...thread].filter((v) => !v.startsWith("transparent") && v !== "inherit" && !v.includes("--sb-fill"))) expect(["var(--sb-red)", "var(--danger-ink, var(--sb-red))"]).toContain(v);
  });
});
