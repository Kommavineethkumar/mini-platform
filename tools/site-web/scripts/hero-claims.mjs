// The homepage hero, checked without a browser:
//   - Download and GitHub sit side by side as buttons (matched by where they link, not by class order)
//   - any <video> in the hero is muted, plays inline, autoplays, loops, is sized, and has a poster
//   - once a video is present, the stylesheet has a reduced-motion rule for it
const DOWNLOADS = "https://mini-platform-downloads.web.app/";

const hasAttr = (tag, name) => new RegExp(`\\s${name}(?=[\\s=>/])`).test(tag);
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** Returns the problems with the hero's buttons and video. `css` is the site stylesheet. */
export function checkHero(html, css) {
  const problems = [];
  const hero = /<section class="hero"[\s\S]*?<\/section>/.exec(html)?.[0];
  if (!hero) return ["the page has no hero section"];
  const links = [...hero.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  const button = (tag) => /\sclass="[^"]*\bbtn\b/.test(tag);
  if (!links.some((tag) => button(tag) && /\sclass="[^"]*\bprimary\b/.test(tag) && attr(tag, "href") === DOWNLOADS)) problems.push("the hero has no primary Download button");
  if (!links.some((tag) => button(tag) && /^https:\/\/github\.com\//.test(attr(tag, "href") ?? ""))) problems.push("the hero has no GitHub button next to Download");
  const videos = [...hero.matchAll(/<video\b[^>]*>/g)].map((m) => m[0]);
  for (const tag of videos) {
    for (const need of ["muted", "playsinline", "autoplay", "loop", "poster", "width", "height"]) if (!hasAttr(tag, need)) problems.push(`the hero video is missing ${need}`);
    if (attr(tag, "preload") !== "metadata") problems.push('the hero video is missing preload="metadata"');
  }
  if (videos.length) {
    const at = css.indexOf("prefers-reduced-motion: reduce");
    if (at === -1 || !/video/.test(css.slice(at))) problems.push("the hero has a video but the stylesheet has no prefers-reduced-motion rule for it");
  }
  return problems;
}
