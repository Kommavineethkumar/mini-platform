// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { WidgetView, type Actions } from "../src/ui/render";
import { normalizeWidgetData } from "../src/core/data";
import type { WidgetData } from "../src/core/types";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

function draw(d: WidgetData, act?: Partial<Actions>) {
  const a: Actions = { open: vi.fn(), run: vi.fn(async () => true), ...act };
  render(<WidgetView data={d} act={a} />, host);
  return a;
}
const q = (s: string) => host.querySelector(s) as HTMLElement | null;
const qa = (s: string) => [...host.querySelectorAll(s)] as HTMLElement[];

describe("WidgetData renderers", () => {
  it("metric: value, unit, delta and caption", () => {
    draw({ kind: "metric", value: 1234.5, unit: "ms", delta: { value: -3, good: true }, caption: "p95" });
    expect(host.textContent).toContain("1,234.5");
    expect(host.textContent).toContain("ms");
    expect(host.textContent).toContain("p95");
  });

  it("list: items open their view on click, and item buttons run the action", () => {
    const act = draw({ kind: "list", items: [{ title: "Launch checklist", subtitle: "Notes", open: { app: "dev.mini.notes", view: "main", params: { id: 1 } }, action: { id: "notes.done.v1", label: "Done", input: { id: 1 } } }, { title: "Plain" }] });
    expect(qa(".wv-li").length).toBe(2);
    qa("button.wv-row").find((b) => b.textContent?.includes("Launch"))!.click();
    expect(act.open).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { id: 1 } });
    qa("button").find((b) => b.textContent?.trim() === "Done")!.click();
    expect(act.run).toHaveBeenCalledWith({ id: "notes.done.v1", label: "Done", input: { id: 1 } });
  });

  it("chart: the tip has the value under the pointer, also when several points are of one day", () => {
    const at = (h: number) => new Date(2026, 0, 5, h).getTime();
    draw({ kind: "chart", chart: "line", series: [{ name: "Load", points: [[at(8), 10], [at(12), 20], [at(16), 30]] }] });
    const svg = q(".chart svg")!;
    svg.dispatchEvent(new PointerEvent("pointermove", { clientX: 270, bubbles: true }));
    return new Promise((done) => setTimeout(done, 0)).then(() => expect(q(".tip span")?.textContent).toBe("30"));
  });

  it("table: header and rows", () => {
    draw({ kind: "table", columns: ["Name", "Qty"], rows: [["Oat milk", 2], ["Coffee", 1]] });
    expect(qa("th").map((x) => x.textContent)).toEqual(["Name", "Qty"]);
    expect(qa("tbody tr").length).toBe(2);
  });

  it("progress: exposes a labelled progressbar with its value", () => {
    draw({ kind: "progress", progress: { value: 30, max: 120, label: "Quota" } });
    const bar = q('[role="progressbar"]')!;
    expect(bar).toBeTruthy();
    expect(bar.getAttribute("aria-valuenow")).toBe("30");
    expect(bar.getAttribute("aria-valuemax")).toBe("120");
    expect(host.textContent).toContain("Quota");
  });

  it("timeline: one row per entry, in order", () => {
    draw({ kind: "timeline", items: [{ title: "Created", time: 1 }, { title: "Reviewed", time: 2 }] });
    expect(host.textContent!.indexOf("Created")).toBeLessThan(host.textContent!.indexOf("Reviewed"));
  });

  it("chart: hand-drawn SVG for line, bar and area, with a text summary", () => {
    for (const chart of ["line", "bar", "area"] as const) {
      draw({ kind: "chart", chart, series: [{ name: "Runs", points: [["Mon", 3], ["Tue", 7], ["Wed", 5]] }] });
      const svg = q("svg[role='img'], svg.chart, .chart svg")!;
      expect(svg, chart).toBeTruthy();
      expect(svg.querySelectorAll("path, rect").length).toBeGreaterThan(0);
      expect(svg.getAttribute("aria-label") ?? host.textContent).toMatch(/Runs/);
      render(null, host);
    }
  });

  it("markdown: renders text nodes only, never HTML or script", () => {
    draw({ kind: "markdown", markdown: "# Title\n\n**bold** <script>window.__x=1</script> <img src=x onerror=alert(1)> [ok](https://example.com) [bad](javascript:alert(1))" });
    expect(q("h1,h2,h3,.md-h")!.textContent).toContain("Title");
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("img")).toBeNull();
    expect((window as any).__x).toBeUndefined();
    const links = qa("a").map((a) => a.getAttribute("href"));
    expect(links).toContain("https://example.com");
    expect(links.some((l) => /javascript:/i.test(l ?? ""))).toBe(false);
    expect(host.textContent).toContain("<script>");
  });

  it("empty: a plain sentence, with an optional action button", () => {
    const act = draw({ kind: "empty", empty: { text: "Nothing due", action: { id: "x.v1", label: "Add one" } } });
    expect(host.textContent).toContain("Nothing due");
    qa("button").find((b) => b.textContent?.includes("Add one"))!.click();
    expect(act.run).toHaveBeenCalled();
  });

  it("untrusted data is clamped before it is drawn", () => {
    const d = normalizeWidgetData({ kind: "list", items: Array.from({ length: 5000 }, (_, i) => ({ title: "x".repeat(5000) + i })) });
    draw(d);
    expect(qa(".wv-li").length).toBeLessThanOrEqual(100);
    expect(host.textContent!.length).toBeLessThan(60_000);
  });

  it("the footer opens its target", () => {
    const act = draw({ kind: "metric", value: 1, footer: { text: "See all", open: { app: "dev.mini.notes" } } });
    qa("button").find((b) => b.textContent?.includes("See all"))!.click();
    expect(act.open).toHaveBeenCalledWith({ app: "dev.mini.notes" });
  });
});
