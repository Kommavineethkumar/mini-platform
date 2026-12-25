import { expect, it } from "vitest";
import { linkAtEnd } from "./noticeLink";

const LINK = "mini://open?app=dev.mini.creative&item=boxes&ws=ws_1&prj=prj_1";
it("takes the link that stands alone at the end of a message, and leaves the words", () => {
  expect(linkAtEnd(`@{user:b} Please look at a card: Is it blue?\n${LINK}`)).toEqual({ text: "@{user:b} Please look at a card: Is it blue?", link: { app: "dev.mini.creative", key: "boxes", workspace: "ws_1", project: "prj_1" } });
  expect(linkAtEnd(`One\nTwo\n${LINK}\n`)?.text).toBe("One\nTwo");
});
it("leaves any other message as it was written", () => {
  for (const body of ["Hello", LINK, `Look at ${LINK}`, `${LINK}\nWhat do you think?`, "Read this\nhttps://a.test", "A\nmini://open?app=core&view=settings", ""]) expect(linkAtEnd(body)).toBeNull();
});
