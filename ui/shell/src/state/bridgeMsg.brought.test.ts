// `files.brought` goes one way, from the shell to an app, as a command (CONTRACT § 5, "Files the person brings"). An app cannot send it
// or say anything else about files the person brings, whatever it posts. The files themselves are checked by `parseBrought`
// (sdk/js/test/brought.test.ts), and what the shell sends is held in state/bringHand.test.ts.
import { expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {} as Window;
const from = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:1");

it("refuses it from an app, as a message of its own and as a command", () => {
  const files = [{ file: new File(["x"], "a.csv"), path: "a.csv" }];
  expect(from({ mini: 1, type: "files.brought", files })).toBeNull();
  expect(from({ mini: 1, type: "command", name: "files.brought", args: { files }, id: "x" })).toBeNull();
  expect(from({ mini: 1, type: "files.onBrought", on: true })).toBeNull();
});
