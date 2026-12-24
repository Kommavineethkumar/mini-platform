// The shell's Text size, density and Reduce transparency (CONTRACT § 5 `appearance`): the SDK writes `--text-scale`,
// `data-density` and `data-transparency` on the root, removes each on null, ignores junk field by field, reads the same
// fields from a 1-shot `init`, and keeps working against shells that never send them.
import { describe, expect, it } from "vitest";
import { createMini, parseDensity, parseTextScale, parseTransparency } from "../src/index";
import { fakeRoot, makeFetch, makeShell } from "./harness";

const tick = () => new Promise((r) => setTimeout(r, 0));
function fullRoot() {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  return {
    ...fakeRoot(), props, attrs,
    style: { setProperty: (k: string, v: string) => { props.set(k, v); }, removeProperty: (k: string) => props.delete(k) },
    setAttribute: (k: string, v: string) => { attrs.set(k, v); },
    removeAttribute: (k: string) => { attrs.delete(k); },
  };
}
async function ready(init: Record<string, unknown> = {}) {
  const shell = makeShell({ init });
  const root = fullRoot();
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root });
  await mini.ready();
  return { mini, shell, root };
}

describe("parseTextScale, parseDensity, parseTransparency", () => {
  it("take Mini's values and null, and nothing else", () => {
    for (const v of [0.9, 1, 1.15, 1.3]) expect(parseTextScale(v)).toBe(v);
    expect(parseTextScale(1.23456)).toBe(1.235);
    expect(parseTextScale(null)).toBeNull();
    for (const bad of [0, 0.5, 2, 99, -1, NaN, Infinity, "1.3", "1.3); color: red", true, {}, undefined]) expect(parseTextScale(bad), String(bad)).toBeUndefined();
    expect(parseDensity("compact")).toBe("compact");
    expect(parseDensity(null)).toBeNull();
    for (const bad of ["comfortable", "COMPACT", "", 1, undefined]) expect(parseDensity(bad), String(bad)).toBeUndefined();
    expect(parseTransparency("reduced")).toBe("reduced");
    expect(parseTransparency("full")).toBe("full");
    expect(parseTransparency(null)).toBeNull();
    for (const bad of ["system", "on", "", 1, undefined]) expect(parseTransparency(bad), String(bad)).toBeUndefined();
  });
});

describe("the appearance message", () => {
  it("marks the Classic icons on the root, for the kit's bots, and takes the mark off for Mini's own", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "appearance", iconPack: "classic" });
    await tick();
    expect(root.attrs.get("data-icon-pack")).toBe("classic");
    shell.send({ type: "appearance", iconPack: "neon" });
    await tick();
    expect(root.attrs.get("data-icon-pack")).toBe("classic");
    shell.send({ type: "appearance", iconPack: null });
    await tick();
    expect(root.attrs.has("data-icon-pack")).toBe(false);
    expect((await ready({ iconPack: "classic" })).root.attrs.get("data-icon-pack")).toBe("classic");
  });

  it("writes the three values on the root and removes them on null", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "appearance", textScale: 1.3, density: "compact", transparency: "reduced" });
    await tick();
    expect(root.props.get("--text-scale")).toBe("1.3");
    expect(root.attrs.get("data-density")).toBe("compact");
    expect(root.attrs.get("data-transparency")).toBe("reduced");
    shell.send({ type: "appearance", textScale: null, density: null, transparency: null });
    await tick();
    expect(root.props.has("--text-scale")).toBe(false);
    expect(root.attrs.size).toBe(0);
  });

  it("ignores junk field by field, a missing field, and messages from anyone but the shell", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "appearance", textScale: 1.15, density: "compact", transparency: "reduced" });
    await tick();
    shell.send({ type: "appearance", textScale: "2; color: red", density: "huge", transparency: "maybe" });
    shell.send({ type: "appearance" });
    shell.stranger({ mini: 1, type: "appearance", textScale: null, density: null, transparency: null });
    await tick();
    expect(root.props.get("--text-scale")).toBe("1.15");
    expect(root.attrs.get("data-density")).toBe("compact");
    expect(root.attrs.get("data-transparency")).toBe("reduced");
    // One field at a time leaves the others alone.
    shell.send({ type: "appearance", density: null });
    await tick();
    expect(root.attrs.has("data-density")).toBe(false);
    expect(root.props.get("--text-scale")).toBe("1.15");
  });

  it("a 1-shot init applies them before ready() resolves", async () => {
    const { root } = await ready({ textScale: 0.9, density: "compact", transparency: null });
    expect(root.props.get("--text-scale")).toBe("0.9");
    expect(root.attrs.get("data-density")).toBe("compact");
    expect(root.attrs.has("data-transparency")).toBe(false);
  });

  it("an older shell that never sends it: nothing is written", async () => {
    const { mini, shell, root } = await ready();
    shell.send({ type: "theme", theme: "light" });
    await tick();
    expect(mini.theme).toBe("light");
    expect(root.props.size).toBe(0);
    expect(root.attrs.size).toBe(0);
  });

  it("a theme that changes while the page is open takes the first frame's colour scheme with it", async () => {
    const { shell, root } = await ready();
    const style = root.style as unknown as { colorScheme?: string };
    shell.send({ type: "theme", theme: "light" });
    await tick();
    expect(style.colorScheme).toBeUndefined(); // a page without the boot script keeps its own style sheet's
    style.colorScheme = "light";
    shell.send({ type: "theme", theme: "dark" });
    await tick();
    expect(style.colorScheme).toBe("dark");
  });

  it("a root without style or attributes (a stubbed DOM) is left alone", async () => {
    const shell = makeShell();
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot() });
    await mini.ready();
    shell.send({ type: "appearance", textScale: 1.3, density: "compact", transparency: "reduced" });
    await tick();
    expect(mini.theme).toBe("dark");
  });
});
