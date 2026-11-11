// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { HeartbeatSheet } from "../src/ui/Heartbeat";

it("starts a bot responsibility in read-only mode with its chat selected", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<HeartbeatSheet bot presetChat="conv_scout" onClose={() => {}} onSaved={() => {}} />, root));
  expect([...document.querySelectorAll("input")].some((i) => i.value === "conv_scout")).toBe(true);
  const mode = [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "read"));
  expect(mode?.value).toBe("read");
  await act(() => render(null, root));
  root.remove();
});
