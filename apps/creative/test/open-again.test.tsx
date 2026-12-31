// @vitest-environment happy-dom
// A session whose room could not be opened offers to try again, and opens once that works.
import type { CollabRoomOptions } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { crowd, crowdScope } from "./live/crowd";

const fx = vi.hoisted(() => ({ room: undefined as undefined | ((name: string, options?: unknown) => Promise<unknown>) }));
const amy = { id: "amy", name: "Amy" };
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: {
    collab: { scope: () => crowdScope({ id: "amy", name: "Amy" }), onScope: () => () => {}, room: (name: string, options?: unknown) => fx.room?.(name, options) },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
  },
}));

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); });

it("opens a session on Try again after its room could not be opened", async () => {
  const c = crowd();
  let down = true;
  fx.room = async (name, options) => {
    if (down) throw new Error("The portal did not answer.");
    return c.open(amy, name, options as CollabRoomOptions<unknown>);
  };
  await act(async () => { render(<Session opening={{ session: "offsite", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  const again = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Try again");
  await vi.waitFor(() => expect(again()).toBeTruthy());
  expect(root.textContent).toContain("The portal did not answer.");
  // Still not there: the way to try stays.
  await act(async () => { again()?.click(); });
  await vi.waitFor(() => expect(again()).toBeTruthy());
  down = false;
  await act(async () => { again()?.click(); });
  await vi.waitFor(() => { expect(root.textContent).toContain("Shortlist"); expect(again()).toBeUndefined(); });
  expect(root.textContent).not.toContain("The portal did not answer.");
});
