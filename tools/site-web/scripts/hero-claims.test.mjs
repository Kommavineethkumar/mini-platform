import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHero } from "./hero-claims.mjs";

const D = "https://mini-platform-downloads.web.app/";
const hero = (inner) => `<section class="hero" id="top"><div class="cta-row">${inner}</div></section>`;
const buttons = `<a href="${D}" class="lg primary btn">Download</a><a class="btn lg" href="https://github.com/x/y">GitHub</a>`;
const video = (attrs) => `<video ${attrs}></video>`;
const FULL = 'muted playsinline autoplay loop poster="/p.jpg" width="1600" height="900" preload="metadata"';
const RM = "@media (prefers-reduced-motion: reduce) { video { display: none } }";

test("passes with both buttons, however the classes are ordered, and no video", () => {
  assert.deepEqual(checkHero(hero(buttons), ""), []);
});

test("flags a missing Download or GitHub button", () => {
  assert.deepEqual(checkHero(hero(`<a class="btn lg" href="https://github.com/x/y">G</a>`), ""), ["the hero has no primary Download button"]);
  assert.deepEqual(checkHero(hero(`<a class="btn primary" href="${D}">D</a>`), ""), ["the hero has no GitHub button next to Download"]);
});

test("a complete video with a reduced-motion rule passes", () => {
  assert.deepEqual(checkHero(hero(buttons + video(FULL)), RM), []);
});

test("data-muted does not count as muted", () => {
  const problems = checkHero(hero(buttons + video(FULL.replace("muted", "data-muted"))), RM);
  assert.deepEqual(problems, ["the hero video is missing muted"]);
});

test("autoplay, loop and the poster are required", () => {
  const problems = checkHero(hero(buttons + video('muted playsinline width="1" height="1" preload="metadata"')), RM);
  assert.deepEqual(problems, ["autoplay", "loop", "poster"].map((n) => `the hero video is missing ${n}`));
});

test("a video needs a reduced-motion rule", () => {
  assert.match(checkHero(hero(buttons + video(FULL)), "")[0], /prefers-reduced-motion/);
  assert.match(checkHero(hero(buttons + video(FULL)), "@media (prefers-reduced-motion: reduce) { .a { b: c } }")[0], /prefers-reduced-motion/);
});

test("a video outside the hero is not judged as the hero video", () => {
  assert.deepEqual(checkHero(`${hero(buttons)}<section>${video("controls")}</section>`, ""), []);
});
