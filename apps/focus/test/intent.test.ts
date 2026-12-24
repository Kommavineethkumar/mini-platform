import { expect, it } from "vitest";
import manifest from "../manifest.json";

it("passes the board task on when the Team board or Schedule asks for a block, by the names the start action takes", () => {
  const intent = manifest.intents.find((i) => i.intent === "focus.start"), start = manifest.actions.find((a) => a.id === "focus.session.start.v1");
  expect(intent).toMatchObject({ action: "focus.session.start.v1", map: { title: "$.title", minutes: "$.minutes", linkedTaskId: "$.linkedTaskId" } });
  expect(Object.keys(start?.input.properties ?? {})).toEqual(expect.arrayContaining(Object.keys(intent?.map ?? {})));
});
