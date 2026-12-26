// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SharedPanelProps } from "../src/SharedPanel";
import type { TeamShare } from "../src/shareRoom";

vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, onActive: () => () => {}, ui: {} } }));

const { SharedPanel } = await import("../src/SharedPanel");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));

const share: TeamShare = { key: "a", by: "Kim", mine: false, at: 1, got: 1, seq: 1, waiting: false, suggestions: [], command: "npm test", output: "", left: 0, run: null, note: "" };
const show = (state: SharedPanelProps["state"]) => act(() => render(
  <SharedPanel shares={[share]} books={[]} from={null} state={state} canShare lookedAt={0} over={false} focus={false}
    onRead={() => {}} onOpenBook={() => {}} onNewBook={() => {}} onShareLast={() => {}} onRetry={() => {}} onClose={() => {}} />, root));

it("counts the rows only while they show: not beside a note that the list could not be reached", () => {
  show("live");
  const head = () => root.querySelector("h2")?.parentElement?.textContent ?? "";
  expect(root.querySelectorAll("[data-prow]")).toHaveLength(1);
  expect(head()).toContain("1");
  show("failed");
  expect(root.textContent).toContain("Could not reach what your team shared");
  expect(head()).toBe("Shared by your team");
});
