// The shell's Increase contrast (CONTRACT § 5 `contrast`): the SDK sets `data-contrast="more"` on the root, removes it on null,
// ignores anything else, and keeps working against shells that never send it.
import { describe, expect, it } from "vitest";
import { createMini, parseContrast } from "../src/index";
import { fakeRoot, makeFetch, makeShell } from "./harness";

const tick = () => new Promise((r) => setTimeout(r, 0));
function attrRoot() {
  const attrs = new Map<string, string>();
  return { ...fakeRoot(), attrs, setAttribute: (k: string, v: string) => { attrs.set(k, v); }, removeAttribute: (k: string) => { attrs.delete(k); } };
}
async function ready() {
  const shell = makeShell();
  const root = attrRoot();
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root });
  await mini.ready();
  return { mini, shell, root };
}

describe("parseContrast", () => {
  it("takes \"more\" and null, and nothing else", () => {
    expect(parseContrast("more")).toBe("more");
    expect(parseContrast(null)).toBeNull();
    for (const bad of ["MORE", "less", "system", "", 1, true, undefined, {}, ["more"]]) expect(parseContrast(bad), String(bad)).toBeUndefined();
  });
});

describe("the contrast message", () => {
  it("sets data-contrast=more and removes it on null", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "contrast", contrast: "more" });
    await tick();
    expect(root.attrs.get("data-contrast")).toBe("more");
    shell.send({ type: "contrast", contrast: null });
    await tick();
    expect(root.attrs.has("data-contrast")).toBe(false);
  });

  it("ignores junk, a missing field, and messages from anyone but the shell", async () => {
    const { shell, root } = await ready();
    shell.send({ type: "contrast", contrast: "more" });
    await tick();
    shell.send({ type: "contrast", contrast: "less" });
    shell.send({ type: "contrast", contrast: "more\" onload=\"x" });
    shell.send({ type: "contrast" });
    shell.stranger({ mini: 1, type: "contrast", contrast: null });
    await tick();
    expect(root.attrs.get("data-contrast")).toBe("more");
    expect(root.attrs.size).toBe(1);
  });

  it("an older shell that never sends it: nothing is written and the theme still works", async () => {
    const { mini, shell, root } = await ready();
    shell.send({ type: "theme", theme: "light" });
    shell.send({ type: "accent", accent: "#0a63d6" });
    await tick();
    expect(mini.theme).toBe("light");
    expect(root.attrs.size).toBe(0);
  });

  it("a root without attributes (a stubbed DOM) is left alone", async () => {
    const shell = makeShell();
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot() });
    await mini.ready();
    shell.send({ type: "contrast", contrast: "more" });
    await tick();
    expect(mini.theme).toBe("dark");
  });
});
