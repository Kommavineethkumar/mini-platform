// Which posts are one story. A wrong join hides a post under another's words, so the near misses matter more than the hits.
import { describe, expect, it } from "vitest";
import { sameStory, storiesOf } from "../src/core/stories";

const NOW = 1_800_000_000_000, HOUR = 3_600_000;
let n = 0;
const post = (siteId: string, title: string, summary = "", hours = 0) => ({ id: `p${++n}`, siteId, title, summary, at: NOW - hours * HOUR });
const same = (a: [string, string], b: [string, string], hours = 0) => { const x = post("a", ...a), y = post("b", ...b, hours); expect(sameStory(y, x)).toBe(sameStory(x, y)); return sameStory(x, y); };

const LAMP: [string, string] = ["Council votes to keep the old lighthouse lit", "The lamp costs less to run than a street light, the engineer told the meeting, and boats still thank it."];
const BEAM: [string, string] = ["Old lighthouse to stay lit after council vote", "Eleven councillors voted to keep the lamp on. It costs less to run than a street light, the meeting was told."];

describe("the same story", () => {
  it("shares words in title and text", () => {
    expect(same(LAMP, BEAM)).toBe(true);
    expect(same(["Webb telescope finds water vapour on distant planet", "Astronomers say the atmosphere of K2-18b holds water vapour, measured by the telescope over two nights."],
      ["Water vapour found on planet K2-18b, astronomers say", "The Webb telescope measured the atmosphere over two nights and found signs of water vapour."])).toBe(true);
  });
  it("or the whole headline, when there is no text", () => {
    expect(same(["Harbour bridge closes tonight after cracks found in pillar", ""], ["Harbour bridge closes tonight after cracks found in pillar", ""])).toBe(true);
    expect(same(["Harbour bridge closes tonight", ""], ["Harbour bridge closes tonight", ""])).toBe(false);
  });
  it("also in Tamil", () => {
    expect(same(["சென்னை துறைமுகம் நாளை மூடப்படும் அறிவிப்பு", "புயல் காரணமாக சென்னை துறைமுகம் நாளை முழுவதும் மூடப்படும் என்று அதிகாரிகள் தெரிவித்தனர்."],
      ["சென்னை துறைமுகம் நாளை மூடப்படும்", "புயல் காரணமாக கப்பல்கள் நிறுத்தப்படும் என்று அதிகாரிகள் தெரிவித்தனர்."])).toBe(true);
    expect(same(["சென்னை துறைமுகம் நாளை மூடப்படும்", "புயல் காரணமாக கப்பல்கள் நிறுத்தப்படும்."], ["முதல் மழை", "காலையில் வானம் தெளிவாக இருந்தது."])).toBe(false);
  });
});

describe("two stories", () => {
  it.each<[string, [string, string], [string, string]]>([
    ["another thing with the same change", ["Ferry timetable changes from Monday", "The last crossing moves to 22:40, and the 06:15 will wait for the train."], ["Bus timetable changes from Monday", "Line 4 gets a stop at the school, and the 06:15 goes ten minutes early."]],
    ["another version", ["Phone maker releases system update 27.2", "The update fixes a fault in the camera and makes the battery last longer."], ["Phone maker releases system update 27.3", "The update fixes a fault in the camera and makes the battery last longer."]],
    ["the same event in another place", ["Storm closes the harbour in Porto", "Waves of six metres kept every fishing boat in port on Tuesday."], ["Storm closes the harbour in Lisbon", "Waves of six metres kept every fishing boat in port on Tuesday."]],
    ["the same person, other news", ["Mayor Vance opens the new library", "The library on Rope Street has a reading room and a garden."], ["Mayor Vance resigns over harbour contract", "The contract was signed without a vote, the council said."]],
    ["the same subject", ["How to sharpen a kitchen knife", "Start with a wet stone and hold the blade at a low angle."], ["Which kitchen knife to buy", "A heavy blade is easier for a beginner than a light one."]],
    ["a series every site has", ["Links for the week of December 24", "Things I read and liked this week."], ["Links for the week of December 24", "Things I read and liked this week."]],
    ["season's greetings", ["Merry Christmas and a happy new year", ""], ["Merry Christmas and a happy new year", ""]],
    ["function words of German", ["Warum der Winter über die Stadt kommt", "Und dann ist es auch noch nicht vorbei mit dem Schnee."], ["Warum der Sommer über die Berge geht", "Und dann ist es auch noch nicht vorbei mit der Hitze."]],
  ])("%s", (_what, a, b) => expect(same(a, b)).toBe(false));
  it("days apart, or from one site", () => {
    expect(same(LAMP, BEAM, 71)).toBe(true);
    expect(same(LAMP, BEAM, 80)).toBe(false);
    expect(sameStory(post("a", ...LAMP), post("a", ...BEAM))).toBe(false);
  });
  it("in Japanese and Chinese, always: there are no words to compare", () => {
    const tea: [string, string] = ["港の灯台が残ることに iPhone Webb Council Lighthouse", "Council lighthouse lamp street light engineer meeting"];
    expect(same(tea, tea)).toBe(false);
    expect(same(["议会投票保留旧灯塔", "灯塔的灯比路灯便宜。"], ["议会投票保留旧灯塔", "灯塔的灯比路灯便宜。"])).toBe(false);
  });
});

it("puts a story under its first post, keeps the order, and never chains", () => {
  const a = post("a", ...LAMP), other = post("a", "Two swans, one car park", "No agreement yet."), b = post("b", ...BEAM), c = post("c", ...LAMP), again = post("b", ...LAMP);
  const got = storiesOf([a, other, b, c, again]);
  expect(got.map((s) => [s.lead.id, s.also.map((p) => p.id)])).toEqual([[a.id, [b.id, c.id]], [other.id, []], [again.id, []]]);
  expect(storiesOf([])).toEqual([]);
});
it("is quick with many posts", () => {
  const many = Array.from({ length: 3000 }, (_, i) => post(`s${i % 200}`, `${LAMP[0]} ${i}`, LAMP[1], i % 60)), at = performance.now();
  expect(storiesOf(many).reduce((k, s) => k + 1 + s.also.length, 0)).toBe(3000);
  expect(performance.now() - at).toBeLessThan(2000);
});
