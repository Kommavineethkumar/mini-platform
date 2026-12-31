// @vitest-environment happy-dom
// Articles: whoever read a text last read exactly that one, also when the text is a file.
import { expect, it } from "vitest";
import articles from "../src/core/ready/pages/articles";
import type { Kept } from "./readyHands";
import { use } from "./readyHands";

it("another file with the same name is another text, and is read again", { timeout: 60_000 }, () => use(articles, async (by) => {
  const file = (size: number) => [{ id: `article0${size}`, name: "article.docx", type: "application/msword", size }], versions = by.kept.versions as Kept;
  const a = (by.kept.articles as Kept).add({ article: "The harbour", writer: "Ana Costa", editor: "Tom Reed" }), v = versions.add({ article: a.id, by: "Ana Costa", what: "First text", files: file(4000) });
  (by.kept.steps as Kept).add({ who: "Ana Costa", article: a.id, step: "Handed in" });
  await by.open("articles", a.id);
  await by.press("Edited, it is ready");
  expect(by.text("#one-stage")).toContain("Ready");
  versions.update(v.id, { files: file(5200) });
  await by.open("articles", a.id);
  expect(by.text("#one-stage")).toContain("To edit");
  expect(by.text("#verdict")).toContain("After that the text was changed.");
}));
