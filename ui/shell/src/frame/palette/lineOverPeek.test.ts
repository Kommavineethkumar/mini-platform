import { expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem, PaletteKind } from "../../state/rank";
import { lineOverPeek } from "./Peek";
import { PEEKS } from "./peekKinds";

const row = (kind: PaletteKind, sub: string): PaletteItem => ({ id: `${kind}:1`, kind, title: "Budget", sub, data: { id: `${kind}:1`, kind, title: "Budget", sub, appId: "a", ref: "1" } });
const can = [PEEKS.note?.action, PEEKS.task?.action].map((id) => ({ id })) as ActionInfo[];

it("says a note's words and a task's facts once: in the preview, not over it too", () => {
  expect(lineOverPeek(row("note", "What we need: Venue"), can, false)).toBeUndefined();
  expect(lineOverPeek(row("task", "To do · Due today"), can, false)).toBeUndefined();
  expect(lineOverPeek(row("note", "Today at 4:35 PM · Templates"), can, true), "the time is not in the preview").toBe("Today at 4:35 PM");
});
it("keeps the line where nothing below says it", () => {
  expect(lineOverPeek(row("note", "What we need: Venue"), [], false), "its app cannot be read").toBe("What we need: Venue");
  expect(lineOverPeek(row("event", "Today at 5:25 PM"), can, false)).toBe("Today at 5:25 PM");
  expect(lineOverPeek({ id: "command:x", kind: "view", title: "Home", sub: "The page" }, can, false)).toBe("The page");
});
