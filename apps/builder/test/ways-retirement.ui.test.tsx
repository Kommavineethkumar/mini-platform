// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { URL as FileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { Fragment, h, render } from "preact";
import type { ComponentType } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import ts from "typescript";
import { expect, it } from "vitest";
import type { ProjectInfo } from "../src/core/persist";

type Shelf = ComponentType<{ apps: ProjectInfo[]; ways?: boolean; onOpenApp(id: string): void }>;
const start = readFileSync(new FileURL("../src/ui/StartScreen.tsx", import.meta.url), "utf8");
const ways = readFileSync(new FileURL("../src/core/ways.ts", import.meta.url), "utf8");
const slice = (a: string, b: string) => {
  const from = start.indexOf(a), end = start.indexOf(b, from + a.length);
  if (from < 0 || end < 0 || start.lastIndexOf(a) !== from || start.lastIndexOf(b) !== end) throw new Error("Other ways gallery source changed");
  return start.slice(from, end);
};
const shelf = slice("const MENU_WIDTH =", "/** The name as a field:");
const frame = shelf.indexOf("<iframe"), frameEnd = shelf.indexOf("/>", frame);
if (frame < 0 || frameEnd < frame || shelf.lastIndexOf("<iframe") !== frame) throw new Error("Builder picture element changed");
const script = ts.transpileModule(
  (ways.replace(/^import type .*;\n/m, "") +
    slice("export const appName =", "export interface StartScreenProps") +
    shelf.slice(0, frame) + '<div data-inert-picture aria-hidden="true" />' + shelf.slice(frameEnd + 2)).replace(/^export /gm, "") + "\nYourApps",
  { reportDiagnostics: true, fileName: "isolated-other-ways.tsx",
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "h", jsxFragmentFactory: "Fragment" } },
);
if (script.diagnostics?.length || script.outputText.includes('"iframe"')) throw new Error("Unsafe Other ways extraction");

const baseline: ProjectInfo[] = [
  { id: "b", name: "Fake Tally (bolder)", blueprint: "focus", copyOf: "t", updatedAt: 3 },
  { id: "n", name: "Fake Notes", blueprint: "focus", updatedAt: 2 },
  { id: "t", name: "Fake Tally", blueprint: "focus", updatedAt: 1 },
];
function setup() {
  const root = document.createElement("div");
  document.body.append(root);
  const opened: string[] = [];
  const never = () => { throw new Error("Unexpected Other ways side effect"); };
  const Gallery = runInNewContext(script.outputText, {
    Fragment, h, useEffect, useLayoutEffect, useRef, useState, document, window, HTMLElement,
    localStorage: { getItem: never, setItem: never }, ago: () => "just now", Icon: () => null, IconButton: () => null, Banner: never, Skeleton: never, Dialog: never, Popover: never,
  }, { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } }) as Shelf;
  const update = async (enabled: boolean, apps = baseline) => {
    await act(async () => { render(h(Gallery, { apps, ...(enabled ? { ways: true } : {}), onOpenApp: (id) => opened.push(id) }), root); });
    expect(root.querySelector("iframe")).toBeNull();
  };
  const family = () => root.querySelector<HTMLButtonElement>(".bd-app-ways-btn");
  const names = () => [...root.querySelectorAll(".bd-app-name")].map((n) => n.textContent);
  const toggle = async () => {
    const b = family();
    if (!b) throw new Error("Missing Other ways disclosure");
    await act(async () => { b.click(); });
  };
  const openCopy = async () => {
    const row = [...root.querySelectorAll<HTMLButtonElement>("button.bd-app-open")].find((button) => button.textContent?.includes("Fake Tally (bolder)") ||
      button.getAttribute("aria-label") === "Open Fake Tally (bolder)");
    if (!row) throw new Error("Missing copy");
    await act(async () => { row.click(); });
  };
  const dispose = async () => { await act(async () => { render(null, root); }); root.remove(); };
  return { update, family, names, toggle, opened, openCopy, dispose };
}
it("keeps a retired family closed on re-enable until a new explicit press", async () => {
  const f = setup();
  try {
    await f.update(true); await f.toggle();
    expect(f.family()?.getAttribute("aria-expanded")).toBe("true");
    expect(f.names()).toEqual(["Fake Tally", "Bolder", "Fake Notes"]);
    await f.update(false);
    expect(f.family()).toBeNull();
    expect(f.names()).toEqual(["Fake Tally (bolder)", "Fake Notes", "Fake Tally"]);
    await f.openCopy(); expect(f.opened).toEqual(["b"]);
    await f.update(true);
    expect(f.family()?.getAttribute("aria-expanded")).toBe("false");
    expect(f.names()).toEqual(["Fake Tally", "Fake Notes"]);
    await f.toggle(); await f.openCopy();
    expect(f.opened).toEqual(["b", "b"]);
  } finally { await f.dispose(); }
});
it("keeps an expanded family through unrelated metadata changes", async () => {
  const f = setup();
  try {
    await f.update(true); await f.toggle();
    await f.update(true, baseline.map((x) => x.id === "n" ? { ...x, name: "Fake Notes renamed" } : x));
    expect(f.family()?.getAttribute("aria-expanded")).toBe("true");
    expect(f.names()).toEqual(["Fake Tally", "Bolder", "Fake Notes renamed"]);
    expect(f.opened).toEqual([]);
  } finally { await f.dispose(); }
});
it("does not reopen when the vanished last alternative returns", async () => {
  const f = setup();
  try {
    await f.update(true); await f.toggle();
    await f.update(true, baseline.filter(({ id }) => id !== "b"));
    expect(f.family()).toBeNull();
    await f.update(true);
    expect(f.family()?.getAttribute("aria-expanded")).toBe("false");
    expect(f.names()).toEqual(["Fake Tally", "Fake Notes"]);
    await f.toggle(); expect(f.names()).toEqual(["Fake Tally", "Bolder", "Fake Notes"]);
    expect(f.opened).toEqual([]);
  } finally { await f.dispose(); }
});
