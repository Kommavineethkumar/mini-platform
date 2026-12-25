// @vitest-environment happy-dom
// Buttons that go away with their own press, where the nearest control left is the wrong place for the keyboard: Show all in the
// list of assistants, and Connect in setup (whose page moves focus itself, so common/keepPlace.ts does not look after it).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { must } from "../../testSupport";
import { Page } from "../common/ui";
import { ModelStep } from "../onboarding";
import { AcpRegistry, REGISTRY_SHOWN } from "../settings/AcpRegistry";

let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const label = (b: Element | null) => b?.getAttribute("aria-label") ?? b?.textContent?.trim();
const button = (l: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => label(b) === l), l);
const press = async (el: HTMLElement) => { el.focus(); act(() => el.click()); await settle(); };

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("Show all in the list of assistants goes on to the first one it brought", async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, version: "1", description: "x", distribution: "npx" as const }));
  act(() => render(h(Page, null, h(AcpRegistry, { list: async () => rows, register: async () => ({}) })), root));
  await settle();
  await press(button("Show all 20"));
  expect(label(document.activeElement)).toBe(`Add A${REGISTRY_SHOWN}`);
});

it("Connect in setup goes on to the next Connect, stays where it was when it fails, and ends on Continue", async () => {
  const have: { kind: string }[] = [];
  vi.spyOn(api, "providers").mockImplementation(async () => [...have] as never);
  vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] } as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "discoverProviders").mockResolvedValue({ runtimes: ["ollama", "lmstudio"].map((kind) => ({ kind, label: kind, baseUrl: "http://localhost", reachable: true, models: ["m"] })) } as never);
  const connect = vi.spyOn(api, "autoConnectProvider").mockResolvedValue({ id: "p", kind: "x", models: ["m"] } as never);
  const ctx = { info: { index: 5, total: 7 }, step: "model", start: "me", back: () => {}, next: () => {}, toast: () => {} };
  act(() => render(h("div", { "data-onb-page": "" }, h(ModelStep, ctx as never)), root));
  await settle();
  connect.mockRejectedValueOnce(new Error("no"));
  await press(button("Connect ollama"));
  expect(label(document.activeElement)).toBe("Connect ollama");
  await press(button("Connect ollama"));
  expect(label(document.activeElement)).toBe("Connect lmstudio");
  await press(button("Connect lmstudio"));
  expect(label(document.activeElement)).toBe("Continue");
});

it("a model set up by hand takes the keyboard into its form, back to its button on Cancel, and on to Continue once it is connected", async () => {
  vi.spyOn(api, "providers").mockResolvedValue([] as never);
  vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] } as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "discoverProviders").mockResolvedValue({ runtimes: [] } as never);
  vi.spyOn(api, "addProvider").mockResolvedValue({ id: "p" } as never);
  const ctx = { info: { index: 5, total: 7 }, step: "model", start: "me", back: () => {}, next: () => {}, toast: () => {} };
  act(() => render(h("div", { "data-onb-page": "" }, h(ModelStep, ctx as never)), root));
  await settle();
  const add = must([...root.querySelectorAll("button")].map(label).find((l) => l?.startsWith("Add local for")), "Add local");
  await press(button(add));
  expect((document.activeElement as HTMLElement).tagName).toBe("INPUT");
  await press(button("Cancel"));
  expect(label(document.activeElement)).toBe(add);
  await press(button(add));
  await press(button("Connect"));
  expect(label(document.activeElement)).toBe("Continue");
});
