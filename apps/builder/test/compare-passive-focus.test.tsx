import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { AppStage } from "../src/ui/PreviewPane";

const h = vi.hoisted(() => ({ unused: vi.fn(() => { throw new Error("No preview, host, or app actions in this test"); }) }));
// Exercise the stage controls without ever creating a preview document.
vi.mock("preact/jsx-runtime", async original => {
  const runtime = await original<typeof import("preact/jsx-runtime")>();
  const inert = (create: typeof runtime.jsx | typeof runtime.jsxs | typeof runtime.jsxDEV) =>
    (type: unknown, props: unknown, key?: unknown, ...rest: unknown[]) => Reflect.apply(create, undefined,
      type === "iframe" ? ["span", {"aria-hidden": true}, key, ...rest] : [type, props, key, ...rest]);
  return { ...runtime, jsx: inert(runtime.jsx), jsxs: inert(runtime.jsxs), jsxDEV: inert(runtime.jsxDEV) };
});
vi.mock("../src/ui/usePreview", () => ({usePreview: () => ({ frame:{}, doc:null, command:h.unused, reload:h.unused, loaded:h.unused, errors:[] })}));
vi.mock("../src/core/preview", () => ({buildAppDoc: () => "",previewSandbox:() => "",previewTabs:h.unused}));
vi.mock("../src/core/generate", () => ({draftToManifest:h.unused,skillName:h.unused}));
vi.mock("../src/core/words", () => ({readRetext:h.unused}));
vi.mock("../src/ui/LookPanel", () => ({LookPanel:h.unused,LOOK_WIDTH:0}));
vi.mock("../src/ui/AllSizes", () => ({AllSizes:h.unused}));
vi.mock("../src/ui/BotSimulator", () => ({BotSimulator:h.unused}));
vi.mock("../src/ui/WidgetTile", () => ({WidgetSimulator:h.unused}));

const root = document.createElement("div");
afterEach(() => { act(() => render(null,root)); root.remove(); });
const prior = {before:{html:"",ask:"Fixture edit"}};
function stage(compare: typeof prior | {before:null} | undefined) {
  act(() => render(<AppStage draft={{} as Parameters<typeof AppStage>[0]["draft"]} theme="light" data="empty" width="phone"
    onData={h.unused} onWidth={h.unused} compare={compare} />,root));
}
const must = <T,>(value: T | null | undefined) => { if (!value) throw new Error("Fixture control missing"); return value; };
const compareButton = () => [...root.querySelectorAll("button")].find(el => el.textContent === "Compare");
const slider = () => root.querySelector('[role="slider"]');
it.each([
  ["off", false], ["off", true], ["first version", false], ["first version", true],
] as const)("protects focus when Compare retires (%s, moved focus %s)", async (why, moved) => {
  document.body.append(root);
  stage(prior);
  const button = must(compareButton());
  button.focus();
  await act(async () => button.click());
  const old = must(slider());
  expect(document.activeElement).toBe(old);
  const phone = must(root.querySelector<HTMLButtonElement>('[aria-label="Device size"] [aria-selected="true"]'));
  const reload = must(root.querySelector<HTMLButtonElement>('button[aria-label="Reload the app"]'));
  if (moved) phone.focus();
  stage(why === "off" ? undefined : {before:null});
  expect(slider()).toBeNull();
  expect(old.isConnected).toBe(false);
  const settledFocus = document.activeElement;
  stage(prior);
  expect(slider()).toBeNull();
  expect(settledFocus).toBe(moved ? phone : reload);
  expect(document.activeElement).toBe(settledFocus);
  expect(h.unused).not.toHaveBeenCalled();
  expect(root.querySelector("iframe")).toBeNull();
});

it.each([false,true])("retains the existing Escape focus behavior (moved focus %s)", async moved => {
  document.body.append(root);
  stage(prior);
  const opener=must(compareButton());
  opener.focus();
  await act(async () => opener.click());
  expect(document.activeElement).toBe(must(slider()));
  const outside=must(root.querySelector<HTMLButtonElement>('button[aria-label="Reload the app"]'));
  if (moved) outside.focus();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"})); });
  expect(slider()).toBeNull();
  expect(document.activeElement).toBe(moved ? outside : opener);
  expect(h.unused).not.toHaveBeenCalled();
  expect(root.querySelector("iframe")).toBeNull();
});
