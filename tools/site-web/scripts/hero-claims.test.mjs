import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHero } from "./hero-claims.mjs";

const D = "https://mini-platform-downloads.web.app/";
const hero = (inner) => `<section class="hero" id="top"><div class="cta-row">${inner}</div></section>`;
const buttons = `<a href="${D}" class="lg primary btn">Download</a><a class="btn lg" href="https://github.com/x/y">GitHub</a>`;
const CAPTION = "<figcaption>Recording the native window is a manual step done on a Mac at release time.</figcaption>";
const video = (attrs, caption = CAPTION) => `<video ${attrs}></video>${caption}`;
const FULL = 'data-clip muted playsinline loop controls poster="/p.jpg" width="1600" height="900" preload="none" aria-label="Demo"';

test("passes with both buttons, however the classes are ordered, and no video", () => {
  assert.deepEqual(checkHero(hero(buttons)), []);
});

test("flags a missing Download or GitHub button", () => {
  assert.deepEqual(checkHero(hero(`<a class="btn lg" href="https://github.com/x/y">G</a>`)), ["the hero has no primary Download button"]);
  assert.deepEqual(checkHero(hero(`<a class="btn primary" href="${D}">D</a>`)), ["the hero has no GitHub button next to Download"]);
});

test("a complete video with a reduced-motion rule passes", () => {
  assert.deepEqual(checkHero(hero(buttons + video(FULL))), []);
});

test("data-muted does not count as muted", () => {
  const problems = checkHero(hero(buttons + video(FULL.replace("muted", "data-muted"))));
  assert.deepEqual(problems, ["the hero video is missing muted"]);
});

test("the loader marker, loop, controls, poster, a label and preload none are required", () => {
  const problems = checkHero(hero(buttons + video('muted playsinline width="1" height="1" preload="metadata"')));
  assert.deepEqual(problems, ["data-clip", "loop", "controls", "poster", "aria-label"].map((n) => `the hero video is missing ${n}`).concat('the hero video is missing preload="none"'));
});

test("an autoplay attribute would start the clip before reduced motion is known", () => {
  assert.deepEqual(checkHero(hero(buttons + video(`${FULL} autoplay`))), ["the hero video autoplays before site.js can honour reduced motion"]);
});

test("a hero video whose caption does not call native capture a manual release step is flagged", () => {
  assert.deepEqual(checkHero(hero(buttons + video(FULL, "<figcaption>Real footage.</figcaption>"))), ["the hero video caption does not say recording the native window is a manual release step"]);
  assert.deepEqual(checkHero(hero(buttons + video(FULL, ""))), ["the hero video caption does not say recording the native window is a manual release step"]);
});

test("a video outside the hero is not judged as the hero video", () => {
  assert.deepEqual(checkHero(`${hero(buttons)}<section>${video("controls")}</section>`), []);
});
