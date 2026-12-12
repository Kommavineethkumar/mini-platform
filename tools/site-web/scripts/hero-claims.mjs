// The homepage hero, checked without a browser:
//   - Download and GitHub sit side by side as buttons (matched by where they link, not by class order)
//   - any <video> in the hero is a loader-driven clip (data-clip): muted, inline, looping, sized, labelled, with a poster,
//     its own controls (the no-script and reduced-motion fallback) and preload="none"; site.js plays it only while visible
const DOWNLOADS = "https://mini-platform-downloads.web.app/";

const hasAttr = (tag, name) => new RegExp(`\\s${name}(?=[\\s=>/])`).test(tag);
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** Returns the problems with the hero's buttons and video. */
export function checkHero(html) {
  const problems = [];
  const hero = /<section class="hero"[\s\S]*?<\/section>/.exec(html)?.[0];
  if (!hero) return ["the page has no hero section"];
  const links = [...hero.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  const button = (tag) => /\sclass="[^"]*\bbtn\b/.test(tag);
  if (!links.some((tag) => button(tag) && /\sclass="[^"]*\bprimary\b/.test(tag) && attr(tag, "href") === DOWNLOADS)) problems.push("the hero has no primary Download button");
  if (!links.some((tag) => button(tag) && /^https:\/\/github\.com\//.test(attr(tag, "href") ?? ""))) problems.push("the hero has no GitHub button next to Download");
  const videos = [...hero.matchAll(/<video\b[^>]*>/g)].map((m) => m[0]);
  for (const tag of videos) {
    for (const need of ["data-clip", "muted", "playsinline", "loop", "controls", "poster", "width", "height", "aria-label"]) if (!hasAttr(tag, need)) problems.push(`the hero video is missing ${need}`);
    if (attr(tag, "preload") !== "none") problems.push('the hero video is missing preload="none"');
    if (hasAttr(tag, "autoplay")) problems.push("the hero video autoplays before site.js can honour reduced motion");
  }
  if (videos.length && !/<\/video>[\s\S]*?<figcaption>[^<]*\bmanual\b[^<]*<\/figcaption>/i.test(hero)) problems.push("the hero video caption does not say recording the native window is a manual release step");
  return problems;
}
