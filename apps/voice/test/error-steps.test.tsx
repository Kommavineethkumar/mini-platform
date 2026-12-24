// @vitest-environment happy-dom
// VOI-05: a denied or missing microphone shows the exact steps as a numbered list under the message; other errors show none.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { ErrorSteps } from "../src/ui/Main";
import { explainSend, explainTranscribe, micSteps, said } from "../src/core/errors";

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

it("says a call that never reached Mini, and a provider with no key, without an address or an id", () => {
  const lost = Object.assign(new Error("Could not reach the host at http://127.0.0.1:7414/api/v1"), { code: "network_error" });
  expect(said(lost)).toBe("Mini did not answer. Try again in a moment.");
  expect(explainSend(lost).message).toBe("Could not hand that to the Agent: Mini did not answer. Try again in a moment.");
  expect(explainSend({ code: "invalid_input", message: "provider `prov_01a2` has no models configured; pass `model`" }).message).toBe("The Agent has no AI model to answer with yet. Add one in Settings › Agent › Models, or keep your words as something else.");
  expect(said(new Error("The rate is out of range."))).toBe("The rate is out of range.");
  expect(explainTranscribe({ code: "invalid_input", message: "provider `stub` has no API key; add one in Settings › Agent › Models" }).message).toBe("The speech service has no API key yet. Add one in Settings › Agent › Models.");
});
