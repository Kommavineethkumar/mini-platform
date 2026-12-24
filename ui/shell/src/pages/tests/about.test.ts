// @vitest-environment happy-dom
// Settings › About › Licences (PL-36, PL-37): list, search, texts, Chromium pack notice, system note.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { About, CHROMIUM_NOTICE, filterComponents, type Licenses } from "../settings/About";

const repo = join(import.meta.dirname, "../../../../..");
const real = JSON.parse(readFileSync(join(repo, "third-party-licenses.json"), "utf8")) as Licenses;
const fixture: Licenses = {
  components: [
    { kind: "rust", name: "serde", version: "1.0.0", declaredLicense: "MIT OR Apache-2.0", copyright: ["Copyright (c) Serde developers"], texts: ["t1"] },
    { kind: "rust", name: "option-ext", version: "0.2.0", declaredLicense: "MPL-2.0", repository: "https://example.com/option-ext", copyleft: ["MPL-2.0"], texts: [] },
    { kind: "js", name: "preact", version: "10.0.0", declaredLicense: "MIT", texts: ["t1"] },
  ],
  texts: { t1: { license: "MIT", text: "Permission is hereby granted, free of charge" } },
  notBundled: [{ name: "WebKitGTK 4.1", where: "Linux", license: "LGPL-2.1-or-later", how: "Linked dynamically from the operating system." }],
};

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const body = u.endsWith("LICENSE") ? "Apache License Version 2.0" : u.endsWith("NOTICE") ? "Mini\nCopyright" : JSON.stringify(fixture);
    return new Response(body, { status: 200 });
  }));
});
afterEach(() => { render(null, root); root.remove(); vi.unstubAllGlobals(); });

const text = () => root.textContent ?? "";
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (label: RegExp) => [...root.querySelectorAll("button")].find((b) => label.test(b.textContent ?? ""))!;

describe("About", () => {
  it("loads the embedded notices from /licenses/* and shows packages, the Chromium notice and the system note", async () => {
    await act(() => { render(h(About, {}), root); });
    await flush();
    const urls = (fetch as any).mock.calls.map((c: any[]) => c[0] as string);
    expect(urls.filter((u: string) => u.startsWith("/licenses/")).sort()).toEqual(["/licenses/LICENSE", "/licenses/NOTICE", "/licenses/third-party-licenses.json"]);
    expect(text()).toContain("Apache License 2.0");
    expect(text()).toContain("3 packages");
    expect(text()).toContain("serde");
    expect(text()).toContain("chrome://credits");
    expect(text()).toContain(CHROMIUM_NOTICE);
    expect(text()).toContain("part of your system");
    expect(text()).toContain("WebKitGTK 4.1");
  });

  it("shows the licence and notice texts on demand", async () => {
    await act(() => { render(h(About, {}), root); });
    await flush();
    expect(text()).not.toContain("Apache License Version 2.0");
    await act(() => { button(/Show licence/).click(); });
    expect(text()).toContain("Apache License Version 2.0");
    // It scrolls in a box of its own, which the keyboard has to reach to read on.
    const box = root.querySelector<HTMLElement>('pre[data-name="license"]');
    expect([box?.tabIndex, box?.getAttribute("aria-label")]).toEqual([0, "Mini licence"]);
    await act(() => { button(/Show notice/).click(); });
    expect(text()).toContain("Copyright");
  });

  it("searches by name and licence, and a row opens its copyright and text", async () => {
    await act(() => { render(h(About, {}), root); });
    await flush();
    const input = root.querySelector("input[name=licence-search]") as HTMLInputElement;
    await act(() => { input.value = "mpl"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(text()).toContain("1 of 3 packages");
    expect(root.querySelector("[data-name=option-ext]")).not.toBeNull();
    expect(root.querySelector("[data-name=serde]")).toBeNull();
    await act(() => { (root.querySelector("[data-name=option-ext] button") as HTMLElement).click(); });
    expect(text()).toContain("source is at");
    expect(text()).toContain("https://example.com/option-ext");
    await act(() => { input.value = "nothing-like-this"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(text()).toContain("No package matches");
    await act(() => { input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { (root.querySelector("[data-name=serde] button") as HTMLElement).click(); });
    expect(text()).toContain("Copyright (c) Serde developers");
    expect(text()).toContain("MIT text");
  });

  it("says so when the files cannot be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
    await act(() => { render(h(About, {}), root); });
    await flush();
    expect(text()).toMatch(/Could not load the licence file/);
  });
});

describe("filterComponents on the real third-party-licenses.json", () => {
  it("has the shape the page reads and finds the MPL component", () => {
    expect(real.components.length).toBeGreaterThan(100);
    expect(Object.keys(real.texts).length).toBeGreaterThan(5);
    for (const c of real.components) for (const id of c.texts ?? []) expect(real.texts[id], `${c.name} text ${id}`).toBeDefined();
    const mpl = filterComponents(real.components, "mpl-2.0");
    expect(mpl.some((c) => c.name === "option-ext" && c.copyleft?.includes("MPL-2.0"))).toBe(true);
    expect(filterComponents(real.components, "  ")).toBe(real.components);
    expect(filterComponents(real.components, "serde MIT").every((c) => /serde/i.test(c.name))).toBe(true);
    expect(real.notBundled.length).toBeGreaterThan(0);
  });
});
