// The shell's accent (CONTRACT § 5 `accent`): the SDK writes a validated colour as the kit's accent properties on the root,
// clears them on null, ignores anything that is not a plain colour, and keeps working against shells that never send it.
import { describe, expect, it } from "vitest";
import { createMini, parseAccentColor } from "../src/index";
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

describe("parseAccentColor", () => {
  it("takes #rgb, #rrggbb and rgb(r, g, b) with channels up to 255, and nothing else", () => {
    expect(parseAccentColor("#0A63D6")).toBe("#0a63d6");
    expect(parseAccentColor("#fff")).toBe("#fff");
    expect(parseAccentColor(" rgb(10,99, 214) ")).toBe("rgb(10, 99, 214)");
    for (const bad of ["#0a63d6ff", "#12345", "rgb(256, 0, 0)", "rgba(0,0,0,.5)", "rgb(1,2)", "red", "var(--x)", "url(x)", "#fff;background:url(x)", "expression(1)", "", 3, null, undefined, {}]) {
      expect(parseAccentColor(bad), String(bad)).toBeNull();
    }
  });
});

describe("the accent message", () => {
  it("sets the accent, ring and on-accent properties, replaces them, and clears them on null", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "accent", accent: "#c4246e", onAccent: "#ffffff" });
    await tick();
    expect(Object.fromEntries(root.props)).toEqual({ "--sys-accent": "#c4246e", "--accent": "#c4246e", "--focus-ring": "#c4246e", "--on-accent": "#ffffff", "--accent-fill": "#c4246e" });
    shell.send({ type: "accent", accent: "rgb(26, 122, 53)" }); // no onAccent: the kit's own stands
    await tick();
    expect(root.props.get("--accent")).toBe("rgb(26, 122, 53)");
    expect(root.props.has("--on-accent")).toBe(false);
    expect(root.props.has("--accent-fill")).toBe(false);
    shell.send({ type: "accent", accent: null });
    await tick();
    expect(root.props.size).toBe(0);
  });

  it("ignores a colour that is not plain, a bad on-accent, and messages from anyone but the shell", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "accent", accent: "#0a63d6" });
    await tick();
    shell.send({ type: "accent", accent: "red; background: url(https://x)" });
    shell.send({ type: "accent", accent: 7 });
    shell.send({ type: "accent" }); // no field: not a clear
    shell.stranger({ mini: 1, type: "accent", accent: "#ff0000" });
    shell.stranger({ mini: 1, type: "accent", accent: null });
    await tick();
    expect(root.props.get("--accent")).toBe("#0a63d6");
    shell.send({ type: "accent", accent: "#0a63d6", onAccent: "white" });
    await tick();
    expect(root.props.has("--on-accent")).toBe(false);
    expect(root.props.has("--accent-fill")).toBe(false);
  });

  it("an older shell that never sends it: nothing is written and the theme still works", async () => {
    const { mini, shell, root } = await ready();
    shell.send({ type: "theme", theme: "light" });
    await tick();
    expect(mini.theme).toBe("light");
    expect(root.props.size).toBe(0);
  });

  it("a root without style (a stubbed DOM) is left alone", async () => {
    const shell = makeShell();
    const root = fakeRoot();
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root });
    await mini.ready();
    shell.send({ type: "accent", accent: "#0a63d6" });
    await tick();
    expect(mini.theme).toBe("dark");
  });
});
