// #scene=marks: a few highlights that were made before.
import { anchorOf, lettersOf } from "../src/core/anchor";
import { blocksFromHtml, blocksText } from "../src/core/blocks";
import { articleId, type Highlight, type HighlightColor } from "../src/core/highlights";
import type { Sample } from "./data";

/** Marks `words` in the texts of the sample, as a person would have. */
export function withHighlights(s: Sample): void {
  const all: [string, HighlightColor, string, string?][] = [
    ["limpet", "yellow", "That night the tide came in, and all four of them left."],
    ["limpet", "blue", "A tight fit keeps water in through the dry hours, so a limpet that gets lost is a limpet that dries out.", "Tell Mira about this one, for the class in spring."],
    ["limpet", "green", "It does not go back to the area. It goes back to the spot, and it turns until it fits."],
    ["kudai", "pink", "குடை இருந்திருந்தால் நான் அங்கே நின்றிருக்க மாட்டேன்."],
    ["chair", "yellow", "New glue does not hold on to old glue."],
  ];
  s.marks = {};
  for (const [i, [postId, color, words, note]] of all.entries()) {
    const post = s.posts.find((p) => p.id === postId), id = articleId(post?.url);
    if (!post || !id) continue;
    const page = lettersOf(blocksText(blocksFromHtml(s.bodies[postId] ?? "", post.url))), at = page.letters.indexOf(lettersOf(words).letters);
    const a = at < 0 ? null : anchorOf(page, page.from[at] ?? 0, page.to[at + lettersOf(words).letters.length - 1] ?? 0, 1200);
    if (!a) continue;
    const h: Highlight = { ...a, id: `h${i}`, color, at: 1000 + i, ...(note ? { note } : {}) };
    const was = s.marks[`marks:${id}`] as { items: Highlight[] } | undefined;
    s.marks[`marks:${id}`] = { id, url: post.url, title: post.title, site: s.sites.find((x) => x.id === post.siteId)?.title ?? "", items: [...(was?.items ?? []), h], changedAt: 9000 - i, post: { siteId: post.siteId, id: post.id } };
  }
}
