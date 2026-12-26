// @vitest-environment happy-dom
// The choices before a ready-made app is used (src/core/starterChoices.ts): each kind of choice on every app that offers it, and the
// result still passes what a made app has to pass and runs.
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { readStyle } from "../src/core/app/look";
import { sanitize } from "../src/core/app/sanitize";
import { FRESH_SEED } from "../src/core/app/smoke";
import { newWord } from "../src/core/fieldRows";
import { makeReady, READY } from "../src/core/ready";
import { chosen, starterOffers, type StarterChoices, type StarterPage, withChoices } from "../src/core/starterChoices";
import { runApp } from "./smokeRun";

const made = (page: StarterPage, c: StarterChoices): StarterPage => {
  const got = withChoices(page, c);
  if ("problem" in got) throw new Error(got.problem);
  return got;
};

describe.each(READY.map((r) => [r.id] as const))("%s", (id) => {
  it("can be named and coloured, and says so", async () => {
    const page = await makeReady(id), got = made(page, { name: "Ours & more", accent: "#0d7c74", display: "book" });
    expect(got.html).toContain("<h1>Ours &amp; more</h1>");
    expect(got.header.name).toBe("Ours & more");
    expect(readStyle(got.html)).toMatchObject({ accent: "#0d7c74", display: "book" });
    expect(checkApp(got.html, got.header)).toEqual([]);
    expect(sanitize(got.html).html).toBe(got.html);
  });
  it("keeps running without any one of its screens, and with none of the fields it can do without", { timeout: 60_000 }, async () => {
    const page = await makeReady(id), offers = starterOffers(page);
    for (const s of offers.screens) {
      const got = made(page, { without: [s.id], empty: true });
      expect(starterOffers(got).screens.map((x) => x.id)).toEqual(offers.screens.length > 2 ? offers.screens.filter((x) => x.id !== s.id).map((x) => x.id) : []);
      const pass = await runApp(got.html, { ...FRESH_SEED });
      expect(pass.syntax, s.id).toBeUndefined();
      expect(pass.errors, s.id).toEqual([]);
    }
    if (!offers.fields.length) return;
    const pass = await runApp(made(page, { hidden: offers.fields.flatMap((t) => t.fields.map((f) => f.key)), without: offers.screens.slice(1).map((s) => s.id) }).html, {});
    expect(pass.syntax).toBeUndefined();
    expect(pass.errors).toEqual([]);
  });
  it("takes other words for a choice", { timeout: 60_000 }, async () => {
    const page = await makeReady(id);
    for (const w of starterOffers(page).words) {
      const got = withChoices(page, { words: { [w.key]: [...w.words.map((x, i) => (i === 0 ? { ...x, word: "Quite new" } : x)), newWord("One more")] } });
      if ("problem" in got) { expect(got.problem, w.key).toMatch(/\.$/); continue; }
      expect(starterOffers(got).words.find((x) => x.key === w.key)?.words.map((x) => x.word)).toEqual(["Quite new", ...w.words.slice(1).map((x) => x.word), "One more"]);
      expect((await runApp(got.html, {})).errors).toEqual([]);
    }
  });
});

it("says nothing was chosen when all is as the app has it", async () => {
  const offers = starterOffers(await makeReady("tracker"));
  expect(offers).toMatchObject({ name: "Project tracker", accent: "#6d4fd8", examples: true });
  expect(chosen(offers, { name: " Project  tracker ", accent: "#6d4fd8", without: [], hidden: [], words: { [offers.words[0].key]: offers.words[0].words } })).toBeNull();
  expect(chosen(offers, { name: "", empty: true })).toEqual({ empty: true });
});
it("starts empty when that is chosen", async () => {
  const page = await makeReady("stock"), got = made(page, { empty: true });
  expect(page.html).toContain(".examples([");
  expect(got.html).not.toContain(".examples([");
  expect(starterOffers(got).examples).toBe(false);
});
it("offers no more than an app of its own kind can change", async () => {
  expect(starterOffers(await makeReady("wheel"))).toMatchObject({ screens: [], fields: [], words: [], examples: false });
});
