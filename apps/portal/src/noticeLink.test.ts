import { expect, it } from "vitest";
import type { OrgNotification } from "@mini/types";
import { fitTask, linkAtEnd } from "./noticeLink";

const LINK = "mini://open?app=dev.mini.creative&item=boxes&ws=ws_1&prj=prj_1";
it("takes the link that stands alone at the end of a message, and leaves the words", () => {
  expect(linkAtEnd(`@{user:b} Please look at a card: Is it blue?\n${LINK}`)).toEqual({ text: "@{user:b} Please look at a card: Is it blue?", link: { app: "dev.mini.creative", key: "boxes", workspace: "ws_1", project: "prj_1" } });
  expect(linkAtEnd(`One\nTwo\n${LINK}\n`)?.text).toBe("One\nTwo");
});
it("leaves any other message as it was written", () => {
  for (const body of ["Hello", LINK, `Look at ${LINK}`, `${LINK}\nWhat do you think?`, "Read this\nhttps://a.test", "A\nmini://open?app=core&view=settings", ""]) expect(linkAtEnd(body)).toBeNull();
});

it("knows the task that this person asked for, only from Board's own words to them", () => {
  const task = "mini://open?app=dev.mini.teamboard&item=task%3At1&ws=ws_1&prj=prj_1", body = `@{user:asha}: Finished: moved from Doing to Done. Is this what you needed?\n${task}`;
  const n = (o: object = {}) => ({ id: "m", kind: "message", title: "the task “A logo”", body, ...o }) as OrgNotification;
  expect(fitTask(n(), "asha")).toBe("t1");
  expect(fitTask(n(), "ben")).toBeNull();
  for (const o of [{ kind: "task" }, { title: "Design" }, { body: body.replace(task, LINK) }, { body: body.replace(" Is this what you needed?", "") }, { body: `Look: ${body}` }, { body: body.split("\n")[0] }]) expect(fitTask(n(o), "asha")).toBeNull();
});
