// The zero-change harness for theme format 2 (docs/superpowers/plans/2026-12-11-theme-format-2.md, P0). A format 1 theme sends the
// frame no `look`, so everything the frame applies to its root from `pack` messages, an `init` bundle and the first-paint boot
// script must stay exactly what it is today. The golden is DATA (the properties, attributes, classes and dataset the root ends up
// with), never the boot script's text: S2 changes that text. Written and recorded on the untouched tree.
import { describe, expect, it } from "vitest";
import { createMini } from "../src/index";
import { BOOT_SCRIPT } from "../src/vite";
import { makeFetch, makeShell, tick } from "./harness";

/** A stand-in for `document.documentElement` that records everything applied to it. */
function stubRoot() {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  const dataset: Record<string, string | undefined> = {};
  const style = {
    colorScheme: "",
    setProperty: (k: string, v: string) => { props.set(k, v); },
    removeProperty: (k: string) => props.delete(k),
  };
  return {
    props, attrs, classes, dataset, style,
    classList: {
      toggle: (c: string, on?: boolean) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      add: (c: string) => { classes.add(c); },
      remove: (c: string) => { classes.delete(c); },
    },
    setAttribute: (k: string, v: string) => { attrs.set(k, v); },
    removeAttribute: (k: string) => { attrs.delete(k); },
  };
}
type Root = ReturnType<typeof stubRoot>;

const sorted = <T>(entries: [string, T][]) => Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
/** What the root carries now, as plain sorted data. */
function applied(r: Root) {
  return {
    classes: [...r.classes].sort(),
    colorScheme: r.style.colorScheme,
    properties: sorted([...r.props.entries()]),
    attributes: sorted([...r.attrs.entries()]),
    dataset: sorted(Object.entries(r.dataset).filter(([, v]) => v !== undefined) as [string, string][]),
  };
}

/** Run the boot script as the browser would, against `mb = {d, t}` (no `c`, no `m`). */
function boot(root: Root, mb: unknown) {
  const search = `?view=main&instance=a&mb=${encodeURIComponent(JSON.stringify(mb))}`;
  new Function("location", "document", BOOT_SCRIPT)({ search }, { documentElement: root });
}

const TOKENS_DARK = { ground: "#07080c", raised: "#0e1117", ink: "#e1e5ee", "r-md": "8px", "x-lamp": "#7cc8ff", "surface-radius": "10px" };
const TOKENS_LIGHT = { ground: "#eaeff5", raised: "#f6f9fc", ink: "#212b3d", "r-md": "8px" };

function start(init: Record<string, unknown> = {}) {
  const shell = makeShell({ init });
  const root = stubRoot();
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root, document: undefined });
  return { shell, root, mini };
}

describe("look zero: the first-paint boot script", () => {
  it("dark, with a pack's tokens", () => {
    const root = stubRoot();
    boot(root, { d: 1, t: TOKENS_DARK });
    expect(applied(root)).toMatchInlineSnapshot(`
      {
        "attributes": {},
        "classes": [
          "dark",
        ],
        "colorScheme": "dark",
        "dataset": {},
        "properties": {
          "--ground": "#07080c",
          "--ink": "#e1e5ee",
          "--r-md": "8px",
          "--raised": "#0e1117",
          "--surface-radius": "10px",
          "--x-lamp": "#7cc8ff",
        },
      }
    `);
  });
  it("light, with a pack's tokens", () => {
    const root = stubRoot();
    boot(root, { d: 0, t: TOKENS_LIGHT });
    expect(applied(root)).toMatchInlineSnapshot(`
      {
        "attributes": {},
        "classes": [],
        "colorScheme": "light",
        "dataset": {},
        "properties": {
          "--ground": "#eaeff5",
          "--ink": "#212b3d",
          "--r-md": "8px",
          "--raised": "#f6f9fc",
        },
      }
    `);
  });
  it("light and dark with no pack", () => {
    const a = stubRoot(); boot(a, { d: 1, t: null });
    const b = stubRoot(); boot(b, { d: 0, t: null });
    expect([applied(a), applied(b)]).toMatchInlineSnapshot(`
      [
        {
          "attributes": {},
          "classes": [
            "dark",
          ],
          "colorScheme": "dark",
          "dataset": {},
          "properties": {},
        },
        {
          "attributes": {},
          "classes": [],
          "colorScheme": "light",
          "dataset": {},
          "properties": {},
        },
      ]
    `);
  });
});

describe("look zero: pack messages without a `look`", () => {
  it("applies, replaces and clears a pack's tokens, frame and field", async () => {
    const { shell, root, mini } = start();
    await mini.ready();
    const steps: unknown[] = [applied(root)];
    for (const m of [
      { type: "pack", tokens: TOKENS_DARK, layout: null, frame: "wall" },
      { type: "pack", tokens: TOKENS_LIGHT, layout: { field: "bottom" }, frame: null },
      { type: "pack", tokens: TOKENS_DARK },
      { type: "accent", accent: "#0A63D6", onAccent: "#ffffff" },
      { type: "contrast", contrast: "more" },
      { type: "pack", tokens: null, layout: null, frame: null },
    ]) {
      shell.send(m);
      await tick();
      steps.push(applied(root));
    }
    expect(steps).toMatchInlineSnapshot(`
      [
        {
          "attributes": {},
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "",
          "dataset": {},
          "properties": {},
        },
        {
          "attributes": {},
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "",
          "dataset": {
            "packFrame": "wall",
          },
          "properties": {
            "--ground": "#07080c",
            "--ink": "#e1e5ee",
            "--r-md": "8px",
            "--raised": "#0e1117",
            "--x-lamp": "#7cc8ff",
          },
        },
        {
          "attributes": {},
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "",
          "dataset": {
            "packField": "bottom",
          },
          "properties": {
            "--ground": "#eaeff5",
            "--ink": "#212b3d",
            "--r-md": "8px",
            "--raised": "#f6f9fc",
          },
        },
        {
          "attributes": {},
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "",
          "dataset": {},
          "properties": {
            "--ground": "#07080c",
            "--ink": "#e1e5ee",
            "--r-md": "8px",
            "--raised": "#0e1117",
            "--x-lamp": "#7cc8ff",
          },
        },
        {
          "attributes": {},
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "",
          "dataset": {},
          "properties": {
            "--accent": "#0a63d6",
            "--accent-fill": "#0a63d6",
            "--focus-ring": "#0a63d6",
            "--ground": "#07080c",
            "--ink": "#e1e5ee",
            "--on-accent": "#ffffff",
            "--r-md": "8px",
            "--raised": "#0e1117",
            "--sys-accent": "#0a63d6",
            "--x-lamp": "#7cc8ff",
          },
        },
        {
          "attributes": {
            "data-contrast": "more",
          },
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "",
          "dataset": {},
          "properties": {
            "--accent": "#0a63d6",
            "--accent-fill": "#0a63d6",
            "--focus-ring": "#0a63d6",
            "--ground": "#07080c",
            "--ink": "#e1e5ee",
            "--on-accent": "#ffffff",
            "--r-md": "8px",
            "--raised": "#0e1117",
            "--sys-accent": "#0a63d6",
            "--x-lamp": "#7cc8ff",
          },
        },
        {
          "attributes": {
            "data-contrast": "more",
          },
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "",
          "dataset": {},
          "properties": {
            "--accent": "#0a63d6",
            "--accent-fill": "#0a63d6",
            "--focus-ring": "#0a63d6",
            "--on-accent": "#ffffff",
            "--sys-accent": "#0a63d6",
          },
        },
      ]
    `);
  });
});

describe("look zero: an init bundle without a `look`", () => {
  it("applies the pack, accent, contrast and appearance the bundle carries", async () => {
    const { root, mini } = start({
      theme: "dark", accent: "#0A63D6", onAccent: "#ffffff", contrast: "more", textScale: 1.1, density: "compact", transparency: "reduced",
      packTokens: TOKENS_DARK, packLayout: { field: "bottom" }, motion: "reduced", visible: true,
    });
    await mini.ready();
    expect(applied(root)).toMatchInlineSnapshot(`
      {
        "attributes": {
          "data-contrast": "more",
          "data-density": "compact",
          "data-motion": "reduced",
          "data-transparency": "reduced",
        },
        "classes": [
          "dark",
          "mini",
        ],
        "colorScheme": "",
        "dataset": {
          "packField": "bottom",
        },
        "properties": {
          "--accent": "#0a63d6",
          "--accent-fill": "#0a63d6",
          "--focus-ring": "#0a63d6",
          "--ground": "#07080c",
          "--ink": "#e1e5ee",
          "--on-accent": "#ffffff",
          "--r-md": "8px",
          "--raised": "#0e1117",
          "--sys-accent": "#0a63d6",
          "--text-scale": "1.1",
          "--x-lamp": "#7cc8ff",
        },
      }
    `);
  });

  it("is the same after the boot script has run first, as in a real frame", async () => {
    const shell = makeShell({ init: { theme: "dark", packTokens: TOKENS_DARK } });
    const root = stubRoot();
    boot(root, { d: 1, t: TOKENS_DARK });
    const before = applied(root);
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root, document: undefined });
    await mini.ready();
    expect({ before, after: applied(root) }).toMatchInlineSnapshot(`
      {
        "after": {
          "attributes": {},
          "classes": [
            "dark",
            "mini",
          ],
          "colorScheme": "dark",
          "dataset": {},
          "properties": {
            "--ground": "#07080c",
            "--ink": "#e1e5ee",
            "--r-md": "8px",
            "--raised": "#0e1117",
            "--surface-radius": "10px",
            "--x-lamp": "#7cc8ff",
          },
        },
        "before": {
          "attributes": {},
          "classes": [
            "dark",
          ],
          "colorScheme": "dark",
          "dataset": {},
          "properties": {
            "--ground": "#07080c",
            "--ink": "#e1e5ee",
            "--r-md": "8px",
            "--raised": "#0e1117",
            "--surface-radius": "10px",
            "--x-lamp": "#7cc8ff",
          },
        },
      }
    `);
  });
});
