// The shell's theme pack (CONTRACT § 5 `pack`): the SDK writes the pack's validated tokens as custom properties on the root,
// replaces them with each message, clears them on null, and leaves out any name or value that is not on its list.
import { describe, expect, it } from "vitest";
import { PACK_TOKENS_MAX, createMini, parsePackFrame, parsePackLayout, parsePackTokens } from "../src/index";
import { fakeRoot, makeFetch, makeShell } from "./harness";

const tick = () => new Promise((r) => setTimeout(r, 0));
function styledRoot() {
  const props = new Map<string, string>();
  return { ...fakeRoot(), props, style: { setProperty: (k: string, v: string) => { props.set(k, v); }, removeProperty: (k: string) => props.delete(k) } };
}
async function ready() {
  const shell = makeShell();
  const root = styledRoot();
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root });
  await mini.ready();
  return { mini, shell, root };
}

describe("parsePackTokens", () => {
  it("takes colours for the kit's surfaces and text, px lengths for its radii, and a pack's own x- colours", () => {
    expect(parsePackTokens({ ground: "#07080C", ink: " rgb(225,229, 238) ", "r-md": "8px", "r-2xl": "22.5px", "x-lamp": "#7cc8ff", "x-glow": "#7cc8ff40" }))
      .toEqual({ ground: "#07080c", ink: "rgb(225, 229, 238)", "r-md": "8px", "r-2xl": "22.5px", "x-lamp": "#7cc8ff", "x-glow": "#7cc8ff40" });
  });

  it("leaves out a name it does not know and a value of the wrong kind", () => {
    expect(parsePackTokens({
      accent: "#fff", "sys-accent": "#fff", "focus-ring": "#fff", font: "#fff", "r-huge": "8px", "x-": "#fff", "x-Lamp": "#fff", "--ground": "#fff",
      ground: "var(--x)", raised: "url(x)", desk: "red", side: "#fff;background:url(x)", wash: 3, field: null, ink: "8px",
      "r-xs": "#fff", "r-sm": "100px", "r-md": "1em", "r-lg": "-2px", "r-xl": "calc(1px)",
    })).toEqual({});
  });

  it("takes the accent-text lightness bounds as plain numbers from 0 to 1, and nothing else under those names", () => {
    expect(parsePackTokens({ "accent-text-max": ".44", "accent-text-min": "0.82" })).toEqual({ "accent-text-max": ".44", "accent-text-min": "0.82" });
    expect(parsePackTokens({ "accent-text-max": "2", "accent-text-min": "var(--x)", "accent-text-mid": ".5" })).toEqual({});
  });

  it("is null for no pack, and undefined for anything that is not a map", () => {
    expect(parsePackTokens(null)).toBeNull();
    for (const bad of [undefined, "night", 3, true, ["ground"]]) expect(parsePackTokens(bad), String(bad)).toBeUndefined();
  });

  it("stops at its limit", () => {
    const many = Object.fromEntries(Array.from({ length: PACK_TOKENS_MAX + 20 }, (_, i) => [`x-t${i}`, "#fff"]));
    expect(Object.keys(parsePackTokens(many) ?? {})).toHaveLength(PACK_TOKENS_MAX);
  });
});

describe("parsePackLayout", () => {
  it("takes where the field goes, and places nothing for anything else", () => {
    expect(parsePackLayout({ field: "bottom" })).toEqual({ field: "bottom" });
    expect(parsePackLayout({ field: "top", lists: "shelf" })).toEqual({ field: "top" });
    expect(parsePackLayout({ field: "island" })).toEqual({ field: "island" });
    for (const bad of [null, undefined, "bottom", ["bottom"], {}, { field: "middle" }, { field: 3 }, { field: "bottom;x" }]) expect(parsePackLayout(bad), JSON.stringify(bad)).toEqual({});
  });
});

describe("parsePackFrame", () => {
  it("takes a lowercase word, and nothing else", () => {
    expect(parsePackFrame("lamp")).toBe("lamp");
    expect(parsePackFrame("a-b2")).toBe("a-b2");
    for (const bad of [null, undefined, "classic", "", "Lamp", "2lamp", "-lamp", "la mp", "lamp;x", 3, ["lamp"], "a".repeat(32)]) expect(parsePackFrame(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("the pack message", () => {
  it("writes which frame is on the root, and removes it for none, classic or a word that is not one", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "pack", tokens: null, frame: "lamp" });
    await tick();
    expect(root.dataset.packFrame).toBe("lamp");
    for (const off of [null, "classic", "Lamp;x", 3]) {
      shell.send({ type: "pack", tokens: null, frame: "wall" });
      await tick();
      expect(root.dataset.packFrame).toBe("wall");
      shell.send({ type: "pack", tokens: null, frame: off });
      await tick();
      expect("packFrame" in root.dataset, String(off)).toBe(false);
    }
  });

  it("removes the frame when a pack message has no frame key at all", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "pack", tokens: null, frame: "lamp" });
    await tick();
    expect(root.dataset.packFrame).toBe("lamp");
    shell.send({ type: "pack", tokens: null });
    await tick();
    expect("packFrame" in root.dataset).toBe(false);
  });


  it("writes where the pack places the field on the root, and removes it when the pack places nothing", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "pack", tokens: { ground: "#07080c" }, layout: { field: "bottom" } });
    await tick();
    expect(root.dataset.packField).toBe("bottom");
    shell.send({ type: "pack", tokens: { ground: "#07080c" }, layout: { field: "sideways" } });
    await tick();
    expect("packField" in root.dataset).toBe(false);
    shell.send({ type: "pack", tokens: { ground: "#07080c" }, layout: { field: "top" } });
    await tick();
    expect(root.dataset.packField).toBe("top");
    shell.send({ type: "pack", tokens: null, layout: null });
    await tick();
    expect("packField" in root.dataset).toBe(false);
  });

  it("sets the tokens, replaces them with the next message, and clears them on null", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "pack", tokens: { ground: "#07080c", ink: "#e1e5ee", "x-lamp": "#7cc8ff", "r-md": "8px" } });
    await tick();
    expect(Object.fromEntries(root.props)).toEqual({ "--ground": "#07080c", "--ink": "#e1e5ee", "--x-lamp": "#7cc8ff", "--r-md": "8px" });
    shell.send({ type: "pack", tokens: { ground: "#eaeff5", ink: "#212b3d" } }); // the light half: no lamp, no radius
    await tick();
    expect(Object.fromEntries(root.props)).toEqual({ "--ground": "#eaeff5", "--ink": "#212b3d" });
    shell.send({ type: "pack", tokens: null });
    await tick();
    expect(root.props.size).toBe(0);
  });

  it("ignores a message that is not a map, and keeps what it had", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "pack", tokens: { ground: "#07080c" } });
    await tick();
    for (const bad of [undefined, "night", ["ground"], 7]) shell.send({ type: "pack", tokens: bad });
    await tick();
    expect(Object.fromEntries(root.props)).toEqual({ "--ground": "#07080c" });
  });

  it("leaves the accent alone: a pack and an accent sit side by side", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "accent", accent: "#7cc8ff", onAccent: "#04101a" });
    shell.send({ type: "pack", tokens: { ground: "#07080c", "sys-accent": "#ff0000" } });
    await tick();
    expect(root.props.get("--sys-accent")).toBe("#7cc8ff");
    shell.send({ type: "pack", tokens: null });
    await tick();
    expect(root.props.get("--accent")).toBe("#7cc8ff");
    expect(root.props.has("--ground")).toBe(false);
  });

  it("does nothing on a root without a style", async () => {
    const shell = makeShell();
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot() });
    await mini.ready();
    expect(() => shell.send({ type: "pack", tokens: { ground: "#07080c" } })).not.toThrow();
  });
});
