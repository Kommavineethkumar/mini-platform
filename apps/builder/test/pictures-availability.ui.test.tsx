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

const file = (name: string) => readFileSync(new FileURL("../src/ui/" + name, import.meta.url), "utf8");
const app = file("App.tsx"), start = file("StartScreen.tsx");
const slice = (text: string, a: string, b: string) => {
  const from = text.indexOf(a), to = text.indexOf(b, from + a.length);
  if (from < 0 || to < 0 || text.lastIndexOf(a) !== from || text.lastIndexOf(b) !== to) throw new Error("App pictures source changed");
  return text.slice(from, to);
};
const loader = slice(app, "  const [pictures, setPictures]", "\n  const openApp = async");
const gallery = slice(start, "const MENU_WIDTH =", "/** The name as a field:");
const first = gallery.indexOf("<iframe"), last = gallery.indexOf("/>", first);
if (first < 0 || last < first || gallery.lastIndexOf("<iframe") !== first) throw new Error("App pictures gallery frame changed");
const script = ts.transpileModule([
  slice(start, "export const appName =", "export interface StartScreenProps"),
  gallery.slice(0, first) + '<div data-available-picture aria-hidden="true" />' + gallery.slice(last + 2),
  `function Driver({ apps, picturesLab, host }) {
    const atStart = true;
    ${loader}
    return <YourApps apps={apps} ${slice(app, "{...(picturesLab ? { pictures } : {})}", " {...(waysLab ? { ways: true } : {})}")} />;
  }`,
  "Driver",
].join("\n").replace(/^export /gm, ""), { reportDiagnostics: true, fileName: "isolated-pictures.tsx",
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "h", jsxFragmentFactory: "Fragment" },
});
if (script.diagnostics?.length || script.outputText.includes('"iframe"')) throw new Error("Unsafe App pictures extraction");

const one: ProjectInfo = { id: "alpha", name: "Fake Alpha", blueprint: "focus", updatedAt: 5 };
const two: ProjectInfo = { id: "beta", name: "Fake Beta", blueprint: "focus", updatedAt: 4 };
type Result = { app?: { html: "fake-availability" } };
function setup() {
  const root = document.createElement("div");
  document.body.append(root);
  const calls: string[] = [];
  const pending: Array<{ id: string; resolve(d: Result): void; reject(e: Error): void }> = [];
  const never = () => { throw new Error("Unexpected inert gallery action"); };
  const host = { store: { project: (id: string) => {
    calls.push(id);
    return new Promise<Result>((resolve, reject) => pending.push({ id, resolve, reject }));
  } } };
  const Driver = runInNewContext(script.outputText, {
    Fragment, h, useEffect, useLayoutEffect, useRef, useState, document, window,
    localStorage: { getItem: () => null, setItem: never }, copyText: never, ago: () => "just now", Icon: () => null,
    MAX_PICTURES: 12, groupWays: never,
    pictureOf: (value: unknown) => {
      if (value === undefined) return undefined;
      if (value !== "fake-availability") throw new Error("Unexpected picture content in fixture");
      return { doc: "not-a-document", accent: "#aabbcc" };
    },
  }, { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } }) as ComponentType<{
    apps: ProjectInfo[]; picturesLab: boolean; host: typeof host;
  }>;
  const update = async (picturesLab: boolean, apps: ProjectInfo[]) => {
    await act(async () => { render(h(Driver, { apps, picturesLab, host }), root); });
    expect(root.querySelector("iframe")).toBeNull();
  };
  const finish = async (id: string, outcome: "failed" | "absent" | "available") => {
    const which = pending.findIndex((p) => p.id === id);
    if (which < 0) throw new Error("No pending metadata read for " + id);
    const [p] = pending.splice(which, 1);
    if (!p) throw new Error("Missing held metadata read");
    await act(async () => {
      if (outcome === "failed") p.reject(new Error("Fake transient failure"));
      else p.resolve(outcome === "available" ? { app: { html: "fake-availability" } } : {});
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
  };
  const shown = () => [...root.querySelectorAll("[data-available-picture]")].map((p) => p.closest(".bd-app")?.querySelector(".bd-app-name")?.textContent);
  const names = () => [...root.querySelectorAll(".bd-app-name")].map((p) => p.textContent);
  const dispose = async () => { await act(async () => { render(null, root); }); root.remove(); };
  return { calls, update, finish, shown, names, dispose };
}

it("rechecks a failed picture read on an explicit re-enable without rereading confirmed absence", async () => {
  const f = setup();
  const apps = [one, two];
  try {
    await f.update(true, apps);
    await f.finish("alpha", "failed"); await f.finish("beta", "absent");
    expect(f.shown()).toEqual([]);
    expect(f.calls).toEqual(["alpha", "beta"]);
    expect(f.names()).toEqual(["Fake Alpha", "Fake Beta"]);
    await f.update(false, apps);
    expect(f.calls).toEqual(["alpha", "beta"]);
    await f.update(true, apps);
    expect(f.calls).toEqual(["alpha", "beta", "alpha"]);
    await f.finish("alpha", "available");
    expect(f.shown()).toEqual(["Fake Alpha"]);
    await f.update(true, [...apps]);
    expect(f.calls).toEqual(["alpha", "beta", "alpha"]);
  } finally { await f.dispose(); }
});

it("leaves a pending picture retired while Off and accepts just the fresh enabled metadata", async () => {
  const f = setup();
  const apps = [one];
  try {
    await f.update(true, apps); await f.update(false, apps);
    await f.finish("alpha", "available");
    expect(f.shown()).toEqual([]);
    expect(f.names()).toEqual(["Fake Alpha"]);
    await f.update(true, apps);
    expect(f.calls).toEqual(["alpha", "alpha"]);
    expect(f.shown()).toEqual([]);
    await f.finish("alpha", "available");
    expect(f.shown()).toEqual(["Fake Alpha"]);
  } finally { await f.dispose(); }
});
