// @vitest-environment happy-dom
// VOI-05: a denied or missing microphone shows the exact steps as a numbered list under the message; other errors show none.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { ErrorSteps } from "../src/ui/Main";
import { micSteps } from "../src/core/errors";

it("lists the steps in order, and nothing without them", async () => {
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<ErrorSteps steps={micSteps("denied", "mac")} />, root));
  const list = root.querySelector("ol");
  expect(list?.getAttribute("aria-label")).toBe("What to do");
  expect([...root.querySelectorAll("li")].map((li) => li.textContent?.replace(/\u00a0/g, " "))).toEqual(micSteps("denied", "mac"));
  await act(() => render(<ErrorSteps />, root));
  expect(root.querySelector("ol")).toBeNull();
  await act(() => render(<ErrorSteps steps={[]} />, root));
  expect(root.querySelector("ol")).toBeNull();
  await act(() => render(null, root)); root.remove();
});
