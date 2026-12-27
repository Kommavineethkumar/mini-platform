// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compileMoldScriptBody,
  exportFromPage,
  exportFromScript,
  exportFromTool,
  MOLDABLE_EXPORT_INTENT,
  MOLDABLE_EXPORT_LABEL,
  sanitizeSample,
  type MoldableExport,
} from "../src/core/builderExport";
import type { Page } from "../src/core/notebook";
import { EXAMPLE_VIEW, FIRST_SCRIPT, TOOL_TEMPLATES } from "../src/core/samples";
import { NotebookPage } from "../src/ui/NotebookPage";
import { Playground } from "../src/ui/Playground";
import { Tools } from "../src/ui/Tools";
import { click, fakeServices, menuItem, mount, settle } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => {
  current?.unmount();
  current = undefined;
});

describe("builderExport core", () => {
  it("compiles a trailing expression statement into a return statement", () => {
    const body = compileMoldScriptBody("const xs = [1, 2, 3];\nxs.map((n) => n * 2)");
    expect(body).toBeDefined();
    expect(body).toContain("return (");
    expect(body).toContain("xs.map((n) => n * 2)");
  });

  it("keeps defineView scripts valid without wrapping them in an invalid return", () => {
    const body = compileMoldScriptBody(TOOL_TEMPLATES[0].source);
    expect(body).toBeDefined();
    expect(body).toContain("defineView(");
  });

  it("returns undefined for scripts with broken syntax", () => {
    expect(compileMoldScriptBody("const x = [1, 2, ;")).toBeUndefined();
  });

  it("sanitizes runtime samples by stripping functions, cycles, and huge arrays", () => {
    const cyclic: Record<string, unknown> = { ok: 42, fn: () => 1 };
    cyclic.self = cyclic;
    expect(sanitizeSample(cyclic)).toEqual({ ok: 42 });

    const big = Array.from({ length: 200 }, (_, i) => ({ id: i, text: "x".repeat(600) }));
    const cleaned = sanitizeSample(big) as Array<{ id: number; text: string }>;
    expect(Array.isArray(cleaned)).toBe(true);
    expect(cleaned.length).toBeLessThanOrEqual(100);
    expect(cleaned[0].text.length).toBeLessThanOrEqual(500);
  });

  it("builds export payloads from scripts, saved views, and notebook pages", () => {
    const fromScript = exportFromScript(FIRST_SCRIPT, { sample: [{ a: 1 }], now: 1_700_000_000_000 });
    expect(fromScript.v).toBe(1);
    expect(fromScript.kind).toBe("script");
    expect(fromScript.sample).toEqual([{ a: 1 }]);
    expect(fromScript.back).toEqual({ view: "main", params: { surface: "play" } });

    const fromTool = exportFromTool(
      { id: "summary", title: "Summary table", source: EXAMPLE_VIEW },
      { sample: [{ name: "A", total: 10 }], now: 1_700_000_000_000 },
    );
    expect(fromTool.kind).toBe("view");
    expect(fromTool.title).toBe("Summary table");
    expect(fromTool.viewKind).toBe("bars");
    expect(fromTool.back).toEqual({ view: "main", params: { surface: "tools", toolId: "summary" } });

    const textOnlyPage: Page = {
      id: "p-text",
      title: "Notes only",
      updated: 1_700_000_000_000,
      snippets: [{ id: "s1", kind: "text", source: "Just prose." }],
    };
    expect(exportFromPage(textOnlyPage)).toBeNull();

    const scriptPage: Page = {
      id: "p-code",
      title: "Quarterly report",
      updated: 1_700_000_000_000,
      snippets: [
        { id: "s1", kind: "text", source: "# Revenue summary" },
        { id: "s2", kind: "script", source: "const rows = [{ q: 'Q1', total: 10 }];" },
        { id: "s3", kind: "script", source: "table(rows)" },
      ],
    };
    const fromPage = exportFromPage(scriptPage, { now: 1_700_000_000_000 });
    expect(fromPage).not.toBeNull();
    expect(fromPage!.kind).toBe("page");
    expect(fromPage!.title).toBe("Quarterly report");
    expect(fromPage!.about).toBe("Revenue summary");
    expect(fromPage!.source).toContain("table(rows)");
    expect(fromPage!.viewKind).toBe("table");
    expect(fromPage!.back).toEqual({ view: "main", params: { surface: "notebook", pageId: "p-code" } });
  });
});

describe("Export to Builder UI entry points", () => {
  it("exports from Play's More menu with the last evaluated sample", async () => {
    const { services } = fakeServices();
    const sent: MoldableExport[] = [];
    const exportToBuilder = vi.fn(async (data: MoldableExport) => {
      sent.push(data);
      return true;
    });
    const announce = vi.fn();
    current = mount(
      <Playground
        services={{ ...services, exportToBuilder }}
        inspect={vi.fn()}
        openInPlay={vi.fn()}
        openSpotter={vi.fn()}
        incoming={{ text: "const items = [{ name: 'A', total: 10 }];\nitems" }}
        announce={announce}
        onOpenSurface={vi.fn()}
      />,
    );
    await settle();
    click(current.byText("button", "Run"));
    await settle();
    click(current.q('button[aria-label="More"]'));
    await settle();
    click(menuItem(MOLDABLE_EXPORT_LABEL));
    await settle();

    expect(exportToBuilder).toHaveBeenCalledTimes(1);
    expect(sent[0].kind).toBe("script");
    expect(sent[0].sample).toEqual([{ name: "A", total: 10 }]);
    expect(announce).toHaveBeenCalledWith("Opened in Builder.");
  });

  it("announces a plain message when Builder is not installed", async () => {
    const { services } = fakeServices();
    const announce = vi.fn();
    current = mount(
      <Playground
        services={{ ...services, exportToBuilder: vi.fn(async () => false) }}
        inspect={vi.fn()}
        openInPlay={vi.fn()}
        openSpotter={vi.fn()}
        incoming={{ text: "[1, 2, 3]" }}
        announce={announce}
        onOpenSurface={vi.fn()}
      />,
    );
    await settle();
    click(current.q('button[aria-label="More"]'));
    await settle();
    click(menuItem(MOLDABLE_EXPORT_LABEL));
    await settle();

    expect(announce).toHaveBeenCalledWith("Builder is not installed here. Get it in the Library.");
  });

  it("exports a saved view from Tools' More menu with a matching Play sample", async () => {
    const { services } = fakeServices();
    await services.session.run("const metrics = [{ name: 'Latency', total: 42 }];");
    await services.session.saveTool({
      id: "metrics-view",
      title: "Metrics chart",
      source: EXAMPLE_VIEW,
      enabled: true,
    });
    const sent: MoldableExport[] = [];
    current = mount(
      <Tools
        services={{ ...services, exportToBuilder: vi.fn(async (d) => { sent.push(d); return true; }) }}
        inspect={vi.fn()}
        openInPlay={vi.fn()}
        openSpotter={vi.fn()}
      />,
    );
    await settle();
    click(current.q('button[aria-label="More"]'));
    await settle();
    click(menuItem(MOLDABLE_EXPORT_LABEL));
    await settle();

    expect(sent).toHaveLength(1);
    expect(sent[0].kind).toBe("view");
    expect(sent[0].title).toBe("Metrics chart");
    expect(sent[0].back).toEqual({ view: "main", params: { surface: "tools", toolId: "metrics-view" } });
    expect(current.host.textContent).toContain("Opened in Builder.");
  });

  it("exports a Notebook page with scripts from its More menu and omits the option on text-only pages", async () => {
    const { services } = fakeServices();
    const sent: MoldableExport[] = [];
    const page: Page = {
      id: "p1",
      title: "Sales check",
      updated: 1_700_000_000_000,
      snippets: [
        { id: "s1", kind: "text", source: "Monthly totals" },
        { id: "s2", kind: "script", source: "table([{ month: 'Jan', total: 100 }])" },
      ],
    };
    current = mount(
      <NotebookPage
        page={page}
        pages={[page]}
        services={{ ...services, exportToBuilder: vi.fn(async (d) => { sent.push(d); return true; }) }}
        inspect={vi.fn()}
        edits={null}
        onOpenTitle={vi.fn()}
        onOpenPage={vi.fn()}
      />,
    );
    await settle();
    click(current.q('button[aria-label="More"]'));
    await settle();
    click(menuItem(MOLDABLE_EXPORT_LABEL));
    await settle();

    expect(MOLDABLE_EXPORT_INTENT).toBe("builder.moldable.export");
    expect(sent).toHaveLength(1);
    expect(sent[0].kind).toBe("page");
    expect(sent[0].title).toBe("Sales check");
    expect(current.host.textContent).toContain("Opened in Builder.");

    // Text-only page omits the menu item
    current.unmount();
    const proseOnly: Page = { id: "p2", title: "Notes", updated: 1_700_000_000_000, snippets: [{ id: "s1", kind: "text", source: "Hello" }] };
    current = mount(
      <NotebookPage
        page={proseOnly}
        pages={[proseOnly]}
        services={{ ...services, exportToBuilder: vi.fn(async () => true) }}
        inspect={vi.fn()}
        edits={null}
        onOpenTitle={vi.fn()}
        onOpenPage={vi.fn()}
      />,
    );
    await settle();
    click(current.q('button[aria-label="More"]'));
    await settle();
    expect(menuItem(MOLDABLE_EXPORT_LABEL)).toBeUndefined();
  });
});
