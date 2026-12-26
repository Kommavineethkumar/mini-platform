// @vitest-environment happy-dom
// Room.tsx: a script's first result comes in, and one more run of the same script moves nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { useResultRoom } from "../src/ui/Room";

it("names the first result and another kind of result, and calls one more run of the same what it is", () => {
  const root = document.createElement("div");
  const seen: string[] = [];
  function Probe({ state }: { state: string }) { const r = useResultRoom(state); seen.push(`${r.shows}${r.again ? " again" : ""}`); return null; }
  for (const state of ["idle", "running", "done", "done", "running", "done", "running", "failed", "idle", "done"]) act(() => { render(<Probe state={state} />, root); });
  expect(seen).toEqual(["", "running", "done", "done", "done again", "done again", "done again", "failed", "", "done"]);
});
