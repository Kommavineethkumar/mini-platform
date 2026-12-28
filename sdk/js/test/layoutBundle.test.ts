// Shareable layouts: the bundle codec, its golden fixtures, the size check and the message lane.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LANE_BYTES, LAYOUT_BUNDLE_VERSION, MIGRATIONS, PROPOSAL_SUBJECT, SHARE_SUBJECT, builtWidgets, canonicalJson, cleanSharedCustom, decodeBundle, encodeBundle, fits, layoutMessageBody,
  layoutSubject, parseLayoutMessage, pickParts, revOf, utf8Bytes, withoutBuilt, type LayoutBundle,
} from "@mini/types/layoutBundle";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as {
  stored: unknown; installed: string[]; decoded: LayoutBundle; dropped: string[];
};
const ARR = { value: "arrangement" };

describe("golden fixtures: a stored layout keeps opening", () => {
  // One fixture per released envelope version. A format change without a migration fails here.
  for (let v = 1; v <= LAYOUT_BUNDLE_VERSION; v++) {
    it(`v${v} decodes to what it always did`, () => {
      const f = fixture(`layout-bundle-v${v}.json`);
      const r = decodeBundle(f.stored, { installed: (id) => f.installed.includes(id), parseArrangement: () => ARR });
      if (!r.ok) throw new Error(r.message);
      const { arrangement, ...parts } = r.bundle.parts;
      expect(arrangement).toBe("arrangement");
      expect({ ...r.bundle, parts }).toEqual(f.decoded);
      expect(r.dropped).toEqual(f.dropped);
    });
  }

  it("never carries sites, workspaces or unknown fields", () => {
    const r = decodeBundle(fixture("layout-bundle-v1.json").stored, { parseArrangement: () => ARR });
    const s = JSON.stringify(r.ok && r.bundle);
    expect(s).not.toContain("example.com");
    expect(s).not.toContain("ws_secret");
    expect(s).not.toContain("futureField");
  });

  it("has a migration for every version below the current one", () => {
    for (let v = 1; v < LAYOUT_BUNDLE_VERSION; v++) expect(MIGRATIONS[v], `MIGRATIONS[${v}]`).toBeTypeOf("function");
  });
});

describe("decodeBundle refuses whole", () => {
  it("what is not a layout", () => {
    for (const v of [null, 42, "x", [], {}, { format: "other", v: 1, parts: {} }]) expect(decodeBundle(v)).toMatchObject({ ok: false, reason: "not-a-layout" });
  });
  it("a newer layout, without applying any of it", () => {
    const r = decodeBundle({ format: "mini.layout", v: LAYOUT_BUNDLE_VERSION + 1, name: "x", parts: { dashboard: { items: ["builtin:clock"] } } });
    expect(r).toMatchObject({ ok: false, reason: "newer" });
    expect(!r.ok && r.message).toMatch(/newer Mini/);
  });
  it("a broken version or nothing usable", () => {
    expect(decodeBundle({ format: "mini.layout", v: "1", parts: {} })).toMatchObject({ ok: false, reason: "broken" });
    expect(decodeBundle({ format: "mini.layout", v: 0, parts: {} })).toMatchObject({ ok: false, reason: "broken" });
    expect(decodeBundle({ format: "mini.layout", v: 1, name: "x", parts: { shell: { shell: { "shell.x": { colour: 1 } } } } })).toMatchObject({ ok: false, reason: "broken" });
  });
  it("names an arrangement it cannot read and keeps the rest", () => {
    const r = decodeBundle({ format: "mini.layout", v: 1, name: "x", parts: { arrangement: { junk: true }, dashboard: { items: ["builtin:clock"] } } }, { parseArrangement: () => null });
    expect(r.ok && r.dropped).toEqual(["The pane arrangement could not be read"]);
    expect(r.ok && r.bundle.parts.dashboard).toEqual({ items: [{ widget: "builtin:clock" }] });
  });
});

describe("encodeBundle", () => {
  it("round-trips and leaves empty parts out", () => {
    const b = encodeBundle({ name: "  Mine ", parts: { shell: { shell: { "shell.sidebar": { gap: 4 } }, apps: {} }, dashboard: { items: [] } }, from: { user: "usr_1", name: "V" } });
    expect(b).toEqual({ format: "mini.layout", v: 1, name: "Mine", from: { user: "usr_1", name: "V" }, parts: { shell: { shell: { "shell.sidebar": { gap: 4 } }, apps: {} } } });
    const back = decodeBundle(JSON.parse(JSON.stringify(b)));
    expect(back.ok && back.bundle).toEqual(b);
  });
  it("pickParts keeps only what was chosen", () => {
    const b = encodeBundle({ name: "x", parts: { shell: { shell: { "shell.sidebar": { gap: 4 } }, apps: {} }, dashboard: { items: [{ widget: "builtin:clock" }] } } });
    expect(Object.keys(pickParts(b, ["dashboard"]).parts)).toEqual(["dashboard"]);
  });
  it("preserves sanitized custom widgets and drops dangling custom references", () => {
    const b = encodeBundle({
      name: "Ops",
      parts: {
        dashboard: {
          items: [{ widget: "custom:c_sales", size: "m" }, { widget: "custom:c_missing", size: "s" }],
          customs: {
            c_sales: {
              id: "c_sales",
              title: "Sales",
              description: "Daily total",
              template: "metric",
              source: { action: "tables.query.v1", input: { table: "sales", apiKey: "secret-123" } },
              map: { value: "total" },
              refreshSec: 300,
            },
          },
        },
      },
    });
    const decoded = decodeBundle(JSON.parse(JSON.stringify(b)));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.bundle.parts.dashboard?.items).toEqual([{ widget: "custom:c_sales", size: "m" }]);
    expect(decoded.bundle.parts.dashboard?.customs?.c_sales?.source.input).toEqual({ table: "sales" });
    expect(JSON.stringify(decoded.bundle)).not.toContain("secret-123");
  });
});

describe("widgets a person built", () => {
  const custom = (id: string, input?: Record<string, unknown>) => ({ id, title: `Widget ${id}`, template: "metric", source: { action: "tables.query.v1", ...(input ? { input } : {}) }, map: { value: "$.n" }, refreshSec: 300 });
  it("keep plain values and drop the ones that read as a sign-in, whatever the field is called", () => {
    const kept = {
      repo: "mini", query: "is:open author:me", limit: 5, done: false, tags: ["a", "b"], page: "https://example.com/articles/2026?page=2", id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
      city: "Token Street 5", since: 1766900000000,
    };
    const dropped = {
      a: "ghp_abcdefghijklmnopqrst1234", b: "4242 4242 4242 4242", c: "password: hunter2", d: "https://example.com/list?access_token=abc123", e: "see https://user:pw@example.com/x",
      f: ["fine", "sk-live-abcdefghijklmnopqrstu"], g: "Bearer abcdefghijkl123456", h: "postgres://me:pw@db.example.com/x", i: 4242424242424242, j: "https://example.com/magic-link/9f3a7c2b1d8e4f60aa", pin: "1234",
    };
    expect(cleanSharedCustom("c", custom("c", kept))?.source.input).toEqual(kept);
    expect(cleanSharedCustom("c", custom("c", dropped))?.source.input).toBeUndefined();
  });
  const b = encodeBundle({ name: "Ops", parts: { dashboard: { items: [{ widget: "builtin:clock" }, { widget: "custom:c1" }, { widget: "custom:c2" }], customs: { c1: custom("c1", { repo: "mini", tags: ["x", "y"] }), c2: custom("c2") } as never } } });
  it("are listed with what they were set to look up", () => {
    expect(builtWidgets(b)).toEqual([{ id: "c1", title: "Widget c1", typed: "repo: mini · tags: x, y" }, { id: "c2", title: "Widget c2", typed: "" }]);
  });
  it("can be left out one by one, and an empty Dashboard goes too", () => {
    const one = withoutBuilt(b, new Set(["c1"])).parts.dashboard;
    expect(one?.items).toEqual([{ widget: "builtin:clock" }, { widget: "custom:c2" }]);
    expect(Object.keys(one?.customs ?? {})).toEqual(["c2"]);
    expect(withoutBuilt(b, new Set())).toBe(b);
    const only = encodeBundle({ name: "x", parts: { dashboard: { items: [{ widget: "custom:c1" }], customs: { c1: custom("c1", { repo: "mini" }) } as never } } });
    expect(withoutBuilt(only, new Set(["c1"])).parts).toEqual({});
  });
});

/** A heavily customised layout: 60 sidebar and top bar regions and 6 apps with 20 regions each (the doc's "still to measure"). */
function heavy(regions = 60, apps = 6, perApp = 20): LayoutBundle {
  const ov = { padding: { t: 12, r: 12, b: 12, l: 12 }, margin: { t: 4, b: 4 }, gap: 8, radius: 10, border: 1, bold: true };
  const shell = Object.fromEntries(Array.from({ length: regions }, (_, i) => [`shell.sidebar.section-${i}`, ov]));
  const appsOv = Object.fromEntries(Array.from({ length: apps }, (_, a) => [`dev.mini.app${a}`, Object.fromEntries(Array.from({ length: perApp }, (_, i) => [`app.region.${i}`, ov]))]));
  return encodeBundle({ name: "Heavy", parts: { shell: { shell, apps: appsOv } } });
}

describe("fits: size is checked before sending, never truncated", () => {
  it("measured: a heavily customised layout fits a team setting; a message takes about 120 regions", () => {
    // Recorded in the design doc. Every region here sets padding, margin, gap, radius, border and weight (about 125 bytes each).
    const big = heavy(60, 6, 20); // 180 regions
    expect(fits(big, "setting")).toMatchObject({ ok: true });
    expect(fits(big, "message")).toMatchObject({ ok: false, largest: "shell" });
    expect(fits(big, "message").bytes).toBeGreaterThan(20_000);
    expect(fits(heavy(60, 3, 20), "message").ok).toBe(true); // 120 regions
  });
  it("over the cap names the largest part", () => {
    const f = fits(heavy(400, 10, 100), "message");
    expect(f).toMatchObject({ ok: false, max: LANE_BYTES.message, largest: "shell" });
    expect(f.message).toMatch(/Sidebar and top bar is the largest part/);
  });
  it("counts UTF-8 bytes of the whole message body", () => {
    const b = encodeBundle({ name: "日本語の名前", parts: { dashboard: { items: [{ widget: "builtin:clock" }] } } });
    expect(fits(b, "message").bytes).toBe(utf8Bytes(layoutMessageBody(b)));
    expect(fits(b, "message").bytes).toBeGreaterThan(layoutMessageBody(b).length);
  });
});

describe("the message lane", () => {
  const b = encodeBundle({ name: "Release week", parts: { dashboard: { items: [{ widget: "builtin:clock" }] } } });
  it("a share and a proposal read back as what they are", () => {
    expect(layoutSubject(b)).toBe(`${SHARE_SUBJECT}Release week`);
    const share = parseLayoutMessage({ subject: layoutSubject(b), body: layoutMessageBody(b) });
    expect(share?.kind).toBe("share");
    expect(decodeBundle(share!.raw)).toMatchObject({ ok: true, bundle: b });
    const prop = parseLayoutMessage({ subject: layoutSubject(b, "proposal"), body: layoutMessageBody(b, "proposal") });
    expect(prop?.kind).toBe("proposal");
    expect(layoutSubject(b, "proposal").startsWith(PROPOSAL_SUBJECT)).toBe(true);
  });
  it("the first line is readable in a message list", () => {
    expect(layoutMessageBody(b).split("\n")[0]).toMatch(/^A Mini layout, "Release week" \(dashboard\)/);
    expect(layoutMessageBody(b).split("\n")[0]!.length).toBeLessThan(200);
  });
  it("an ordinary message is not a layout", () => {
    expect(parseLayoutMessage({ subject: "hello", body: "hi\n\n{}" })).toBeNull();
    expect(parseLayoutMessage({ subject: `${SHARE_SUBJECT}x`, body: "no bundle" })).toBeNull();
    expect(parseLayoutMessage({ subject: `${SHARE_SUBJECT}x`, body: "line\n\n{broken" })).toBeNull();
  });
});

describe("revOf", () => {
  it("ignores key order and changes with the value", () => {
    expect(revOf({ a: 1, b: { c: [1, 2] } })).toBe(revOf({ b: { c: [1, 2] }, a: 1 }));
    expect(revOf({ a: 1 })).not.toBe(revOf({ a: 2 }));
    expect(canonicalJson({ b: 1, a: undefined, c: null })).toBe('{"b":1,"c":null}');
  });
});
