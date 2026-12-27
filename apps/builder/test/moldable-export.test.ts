import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { deriveCaps } from "../src/core/app/permissions";
import { sanitize } from "../src/core/app/sanitize";
import {
  composeMoldableApp,
  MOLDABLE_EXPORT_MAX_AGE_MS,
  promoteMoldable,
  readMoldableExport,
  type MoldableExport,
} from "../src/core/moldableExport";
import { installPackage } from "../src/core/package";
import type { KvLike } from "../src/core/persist";
import { BUILDER_SOURCE_FILE, parseBuilderSource } from "../src/core/sourceParcel";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { projectKey, projectRows, PROJECTS_KEY } from "../src/widgets";

function assertValidGeneratedHtml(html: string, header: { icon: string }) {
  const errors = checkApp(html, header).filter((p) => p.severity === "error");
  expect(errors).toEqual([]);
  const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const jsBodies: string[] = [];
  for (const [, attrs, body] of tags) {
    if (/type\s*=\s*["']application\/json["']/i.test(attrs)) {
      expect(() => JSON.parse(body)).not.toThrow();
    } else {
      jsBodies.push(body);
    }
  }
  expect(jsBodies.length).toBeGreaterThan(0);
  for (const body of jsBodies) {
    expect(() => new Function(body)).not.toThrow();
  }
}

function memoryKv(): KvLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      data.set(k, v);
    },
  };
}

const now = 1_750_000_000_000;

describe("readMoldableExport", () => {
  it("validates a well-formed payload and strips control characters", () => {
    const exp = readMoldableExport(
      {
        v: 1,
        id: "abc123456789",
        at: now - 5_000,
        kind: "view",
        title: "Sales\u0007 Chart",
        source: "defineView({ id: 'sales', title: 'Sales', when: () => true, build: (v) => bars(v) });",
        viewKind: "bars",
        sample: [{ name: "North", total: 120 }],
        back: { view: "main", params: { surface: "tools", toolId: "sales" } },
      },
      now,
    );
    expect(exp).not.toBeNull();
    expect(exp).not.toBe("old");
    if (exp && exp !== "old") {
      expect(exp.title).toBe("Sales Chart");
      expect(exp.viewKind).toBe("bars");
      expect(exp.sample).toEqual([{ name: "North", total: 120 }]);
    }
  });

  it("marks stale payloads as old and rejects malformed ones", () => {
    const stale = readMoldableExport(
      {
        v: 1,
        id: "abc123456789",
        at: now - MOLDABLE_EXPORT_MAX_AGE_MS - 1_000,
        kind: "script",
        title: "Old",
        source: "[1, 2, 3]",
      },
      now,
    );
    expect(stale).toBe("old");
    expect(readMoldableExport({ v: 2, id: "abc123456789", at: now, kind: "script", title: "Bad", source: "1" }, now)).toBeNull();
    expect(readMoldableExport({ v: 1, id: "short", at: now, kind: "script", title: "Bad", source: "1" }, now)).toBeNull();
    expect(readMoldableExport({ v: 1, id: "abc123456789", at: now, kind: "script", title: "Bad", source: "   " }, now)).toBeNull();
  });
});

describe("composeMoldableApp", () => {
  it("compiles a Play script into CSP-safe, zero-eval HTML requiring only storage.kv", () => {
    const exp: MoldableExport = {
      v: 1,
      id: "script123456",
      at: now,
      kind: "script",
      title: "Top Spend",
      source: "const items = [{ name: 'Cloud', total: 420 }, { name: 'CI', total: 180 }];\nitems.sort((a, b) => b.total - a.total)",
      compiledBody: "const items = [{ name: 'Cloud', total: 420 }, { name: 'CI', total: 180 }];\nreturn (\nitems.sort((a, b) => b.total - a.total)\n);",
      sample: [{ name: "Cloud", total: 420 }],
      viewKind: "table",
    };
    const made = composeMoldableApp(exp);
    expect(made.header.name).toBe("Top Spend");
    expect(made.header.permissions).toEqual(["storage.kv"]);
    assertValidGeneratedHtml(made.html, made.header);
    expect(made.html).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/);
    expect(sanitize(made.html).html).toContain("Top Spend");
    expect(deriveCaps(made.html, [], []).caps).toEqual(["storage.kv"]);
  });

  it("compiles defineView charts and interactive together views cleanly", () => {
    const chartView = composeMoldableApp({
      v: 1,
      id: "chart1234567",
      at: now,
      kind: "view",
      title: "Latency Bars",
      source: `defineView({
        id: "latency",
        title: "Latency",
        when: (v) => Array.isArray(v),
        build: (v) => bars(v, { label: "name", value: "total" })
      });`,
      viewKind: "bars",
    });
    assertValidGeneratedHtml(chartView.html, chartView.header);
    expect(chartView.html).toContain("bars(v");

    const togetherView = composeMoldableApp({
      v: 1,
      id: "poll12345678",
      at: now,
      kind: "view",
      title: "Lunch Poll",
      source: `defineView({
        id: "lunch-poll",
        title: "Lunch Poll",
        together: (place) => list(place.entries(), (e) => e.name)
      });`,
    });
    assertValidGeneratedHtml(togetherView.html, togetherView.header);
    expect(togetherView.html).toContain("lunch-poll");
  });

  it("falls back safely when a script has syntax errors without breaking the generated HTML", () => {
    const broken = composeMoldableApp({
      v: 1,
      id: "broken123456",
      at: now,
      kind: "script",
      title: "Broken Draft",
      source: "const bad = [1, 2, ; </script><script>alert(1)</script>",
    });
    assertValidGeneratedHtml(broken.html, broken.header);
    expect(broken.html).not.toContain("<script>alert(1)</script>");
  });
});

describe("promoteMoldable & .minipkg packaging", () => {
  it("saves a runnable draft in KV, deduplicates names, and packages into a valid .minipkg zip", async () => {
    const kv = memoryKv();
    const first = await promoteMoldable(kv, {
      title: "Release Metrics",
      kind: "view",
      source: `defineView({
        id: "release-metrics",
        title: "Release Metrics",
        when: (v) => Array.isArray(v),
        build: (v) => table(v)
      });`,
      sample: [{ release: "1.2.0", bugs: 2 }],
    });
    expect(first.name).toBe("Release Metrics");
    expect(first.capabilities).toEqual(["storage.kv"]);
    expect(first.appId).toMatch(/^[a-z0-9][a-z0-9.-]{2,99}$/);

    const second = await promoteMoldable(kv, {
      title: "Release Metrics",
      source: "[1, 2, 3]",
    });
    expect(second.name).toBe("Release Metrics 2");
    expect(projectRows(await kv.get(PROJECTS_KEY))).toHaveLength(2);

    const savedDraft = (await kv.get(projectKey(first.draftId))) as Draft;
    expect(savedDraft?.app?.html).toBeTruthy();

    const pkgBytes = installPackage(savedDraft);
    const files = unzipStored(pkgBytes);
    expect(files["manifest.json"]).toBeDefined();
    expect(files["icon.svg"]).toBeDefined();
    expect(files["ui/index.html"]).toBeDefined();
    expect(files[BUILDER_SOURCE_FILE]).toBeDefined();

    const manifest = JSON.parse(files["manifest.json"]);
    expect(manifest.name).toBe("Release Metrics");
    expect(manifest.capabilities.map((c: { id: string }) => c.id)).toEqual(["storage.kv"]);

    const parcel = parseBuilderSource(JSON.parse(files[BUILDER_SOURCE_FILE]));
    expect(parcel?.html).toContain("Release Metrics");
  });
});
