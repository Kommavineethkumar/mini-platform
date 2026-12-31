// @vitest-environment happy-dom
// Sign-offs: a client that the studio has finished with.
import { expect, it } from "vitest";
import signoffs from "../src/core/ready/pages/signoffs";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

const page = { ...signoffs, html: signoffs.html.replace("const PARTS =", "window.saved = (key) => load(key, null);\nconst PARTS =") };

it("reminds of no sign-off for a client that is finished with", () => use(page, async (by) => {
  for (const [client, closed] of [["Corner Books", false], ["Old Cafe", true]] as const) by.kept.pieces?.add({ client: by.kept.clients?.add({ client, closed }).id, piece: "Logo", who: "Tom Reed", due: day(5) });
  await drawn();
  const told = (by.win as unknown as { saved(k: string): { text: string }[] }).saved("reminders").map((x) => x.text);
  expect(told).toEqual(["Sign-off is due today: Logo (Corner Books)"]);
}), 30_000);
