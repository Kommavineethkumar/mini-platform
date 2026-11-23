// What every app that shows a bot agrees on (sdk/types/bot.ts): how a listed bot's look is read, what counts as a bot's
// picture, and how the pictures of a list of bots are fetched from the Agent.
import { describe, expect, it, vi } from "vitest";
import {
  BOT_HUES, BOT_IDENTITY_LIMITS, BOT_PICTURE_ACTION, BOT_PICTURE_MAX_BYTES, botLookOf, botPictureOf, botPictureSrc, firstGrapheme, isOneGrapheme,
  readBotPictures,
} from "@mini/types";

const b64 = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");
const png = (bytes = 12) => `data:image/png;base64,${b64(bytes)}`;

describe("a listed bot's look", () => {
  it("is drawn from the bot's id when the Agent sent none, or something that is not a look", () => {
    for (const raw of [undefined, null, "blue", 4, [], {}]) expect(botLookOf(raw, "b1")).toEqual({ seed: "b1" });
  });

  it("keeps its own seed, hue and mark", () => {
    expect(botLookOf({ seed: "s1", hue: 210, glyph: "R" }, "b1")).toEqual({ seed: "s1", hue: 210, glyph: "R" });
  });

  it("drops each part that is malformed and keeps the rest", () => {
    expect(botLookOf({ seed: "", hue: "210", glyph: 4 }, "b1")).toEqual({ seed: "b1" });
    expect(botLookOf({ seed: 9, hue: Number.NaN, glyph: "  " }, "b1")).toEqual({ seed: "b1" });
    expect(botLookOf({ seed: "s", hue: Number.POSITIVE_INFINITY, glyph: " R " }, "b1")).toEqual({ seed: "s", glyph: "R" });
  });

  it("reads any finite angle as a hue from 0 to 359", () => {
    expect(botLookOf({ hue: 400.7 }, "b1").hue).toBe(40);
    expect(botLookOf({ hue: -30 }, "b1").hue).toBe(330);
    expect(botLookOf({ hue: 0 }, "b1").hue).toBe(0);
    expect(botLookOf({ hue: 360 }, "b1").hue).toBe(0);
  });

  it("says the bot has a picture only when the Agent marked it with true", () => {
    expect(botLookOf({ picture: true }, "b1")).toEqual({ seed: "b1", picture: true });
    for (const picture of [false, "yes", 1, png(), {}]) expect(botLookOf({ picture }, "b1")).toEqual({ seed: "b1" });
  });
});

describe("a bot's picture", () => {
  it("is a small image data URL", () => {
    expect(botPictureSrc(png())).toBe(png());
    for (const type of ["jpeg", "webp", "gif"]) {
      const url = `data:image/${type};base64,${b64(30)}`;
      expect(botPictureSrc(url)).toBe(url);
    }
  });

  it("names its type one way", () => {
    expect(botPictureSrc(`data:IMAGE/JPG;base64,${b64(30)}`)).toBe(`data:image/jpeg;base64,${b64(30)}`);
  });

  it("may weigh the limit and not a byte more", () => {
    expect(BOT_PICTURE_MAX_BYTES).toBe(64 * 1024);
    expect(botPictureSrc(png(BOT_PICTURE_MAX_BYTES))).toBe(png(BOT_PICTURE_MAX_BYTES));
    expect(botPictureSrc(png(BOT_PICTURE_MAX_BYTES + 1))).toBeUndefined();
    expect(botPictureSrc(png(4 * 1024 * 1024))).toBeUndefined();
  });

  it("is nothing else: not a drawing that can carry script, not a link, not half a payload", () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='x()'/>").toString("base64")}`;
    for (const bad of [
      undefined, null, 7, {}, "", "data:image/png;base64,", svg, "https://example.com/face.png", "javascript:alert(1)",
      "data:text/html;base64,PGI+", "data:image/png,rawbytes", `data:image/png;base64,${b64(12)}!`, `data:image/png;base64,${b64(12).slice(0, -1)}`,
      `data:image/png;base64,${b64(12)}"><script>`, ` ${png()}`, `${png()}\n`,
    ]) expect(botPictureSrc(bad), String(bad).slice(0, 40)).toBeUndefined();
  });

  it("is read from what the Agent's picture action answered", () => {
    expect(BOT_PICTURE_ACTION).toBe("agent.bot.picture.v1");
    expect(botPictureOf({ picture: png() })).toBe(png());
    for (const out of [undefined, null, {}, { picture: "nope" }, { picture: null }, png(), [png()]]) expect(botPictureOf(out)).toBeUndefined();
  });
});

describe("the pictures of a list of bots", () => {
  const bots = [
    { id: "b1", look: { seed: "b1", picture: true as const } },
    { id: "b2", look: { seed: "b2" } },
    { id: "b3", look: { seed: "s3", picture: true as const } },
    { id: "b4" },
  ];

  it("asks only for the bots that have one, and keys each by its bot", async () => {
    const ask = vi.fn(async (id: string) => ({ picture: png(id === "b1" ? 12 : 15) }));
    expect(await readBotPictures(bots, ask)).toEqual({ b1: png(12), b3: png(15) });
    expect(ask.mock.calls.map((c) => c[0])).toEqual(["b1", "b3"]);
  });

  it("leaves out a bot whose picture could not be read or is not a picture, and still gives the others", async () => {
    const ask = vi.fn(async (id: string) => {
      if (id === "b1") throw new Error("the Agent is busy");
      return { picture: id === "b3" ? png() : "data:image/svg+xml;base64,AAAA" };
    });
    expect(await readBotPictures([...bots, { id: "b5", look: { seed: "b5", picture: true as const } }], ask)).toEqual({ b3: png() });
  });

  it("asks nothing when no bot has a picture", async () => {
    const ask = vi.fn();
    const plain = bots.filter((b) => b.id === "b2" || b.id === "b4");
    expect(plain).toHaveLength(2);
    expect(await readBotPictures(plain, ask)).toEqual({});
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks once for a bot listed twice", async () => {
    const ask = vi.fn(async () => ({ picture: png() }));
    const twice = [...bots.slice(0, 1), ...bots.slice(0, 1)];
    expect(twice.map((b) => b.id)).toEqual(["b1", "b1"]);
    expect(await readBotPictures(twice, ask)).toEqual({ b1: png() });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("reads at most as many as it is told to, the first listed first", async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `b${i}`, look: { seed: "s", picture: true as const } }));
    const ask = vi.fn(async () => ({ picture: png() }));
    expect(Object.keys(await readBotPictures(many, ask, { max: 3 }))).toEqual(["b0", "b1", "b2"]);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("does not ask again for a picture it was already given", async () => {
    const ask = vi.fn(async (_id: string) => ({ picture: png(15) }));
    expect(await readBotPictures(bots, ask, { have: { b1: png(12) } })).toEqual({ b1: png(12), b3: png(15) });
    expect(ask.mock.calls.map((c) => c[0])).toEqual(["b3"]);
  });
});

describe("the most a bot's identity may hold", () => {
  it("is one set of numbers, read by the Agent, the Builder and the Portal", () => {
    expect(BOT_IDENTITY_LIMITS).toEqual({ tagline: 80, about: 400, greeting: 600, starters: 4, starter: 120, lookSeed: 64 });
    expect(BOT_HUES).toBe(360);
  });
});

describe("a look's mark is one character as a person sees it", () => {
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  const flag = "\u{1F1EE}\u{1F1F3}";
  it("takes the first whole character, an emoji of several code points included", () => {
    expect(firstGrapheme("")).toBe("");
    expect(firstGrapheme("Rx")).toBe("R");
    expect(firstGrapheme(`${family}!`)).toBe(family);
    expect(firstGrapheme(`${flag}${flag}`)).toBe(flag);
  });
  it("says whether a text is exactly one", () => {
    for (const one of ["R", "\u00E9", family, flag]) expect(isOneGrapheme(one)).toBe(true);
    for (const not of ["", "Rx", `${family}!`, `${flag}${flag}`]) expect(isOneGrapheme(not)).toBe(false);
  });
  it("without a segmenter still takes a whole code point, never half of one", () => {
    const real = Intl.Segmenter;
    Object.defineProperty(Intl, "Segmenter", { value: undefined, configurable: true, writable: true });
    try {
      expect(firstGrapheme("\u{1F600}x")).toBe("\u{1F600}");
      expect(isOneGrapheme("\u{1F600}")).toBe(true);
      expect(isOneGrapheme("ab")).toBe(false);
    } finally {
      Object.defineProperty(Intl, "Segmenter", { value: real, configurable: true, writable: true });
    }
  });
});
