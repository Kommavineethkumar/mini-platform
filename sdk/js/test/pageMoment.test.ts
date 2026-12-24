import { describe, expect, it } from "vitest";
import { MOMENT_MAX_S, momentLabel, momentOf, momentSeconds, momentUrl } from "../src/pageMoment";
import { parseSource, sourceKey, sourceLabel, sourceOpenLabel, sourceUrl, sourceView } from "../src/source";

describe("a moment in a page's address", () => {
  it("is written the way each site reads it, and read back", () => {
    const rows: [page: string, link: string][] = [
      ["https://www.youtube.com/watch?v=abcdefghijk", "https://www.youtube.com/watch?v=abcdefghijk&t=754s"],
      ["https://m.youtube.com/watch?v=abcdefghijk&list=PL1", "https://m.youtube.com/watch?v=abcdefghijk&list=PL1&t=754s"],
      ["https://youtu.be/abcdefghijk?si=Q1", "https://youtu.be/abcdefghijk?si=Q1&t=754s"],
      ["https://www.youtube.com/embed/abcdefghijk", "https://www.youtube.com/embed/abcdefghijk?start=754"],
      ["https://vimeo.com/76979871", "https://vimeo.com/76979871#t=754s"],
      ["https://films.example/tides.mp4", "https://films.example/tides.mp4#t=754"],
      ["https://radio.example/show?id=9&q=a%20b", "https://radio.example/show?id=9&q=a%20b#t=754"],
    ];
    for (const [page, link] of rows) {
      expect(momentUrl(page, 754.9)).toBe(link);
      expect(momentOf(link)).toEqual({ url: page, seconds: 754 });
      expect(momentOf(page)).toBeNull();
    }
  });
  it("takes the place of a time or a place on the page that is already there", () => {
    expect(momentUrl("https://www.youtube.com/watch?t=5&v=abcdefghijk#comments", 60)).toBe("https://www.youtube.com/watch?v=abcdefghijk&t=60s");
    expect(momentUrl("https://films.example/a#chapter-2", 60)).toBe("https://films.example/a#t=60");
    // The page itself is after the "#" here: a time would open another page.
    expect(momentUrl("https://lessons.example/#/course/3", 60)).toBeNull();
  });
  it("reads the ways people and sites write a time, and nothing else", () => {
    for (const t of ["754", "754s", "12m34s", "0h12m34s", "12:34", "0:12:34", "754.8"]) expect(momentSeconds(t)).toBe(754);
    expect(momentSeconds("1h2m3s")).toBe(3723); expect(momentSeconds("1:02:03")).toBe(3723); expect(momentSeconds("2m")).toBe(120); expect(momentSeconds("0")).toBe(0);
    for (const t of ["", "s", "abc", "-5", "1:75", "1:99:00", "12:34:56:78", "1e9", String(MOMENT_MAX_S + 1), "9".repeat(30), 754, null]) expect(momentSeconds(t)).toBeNull();
    expect(momentOf("https://youtu.be/abcdefghijk?t=12m34s")).toEqual({ url: "https://youtu.be/abcdefghijk", seconds: 754 });
    expect(momentOf("https://films.example/a.mp4#t=10,20")).toEqual({ url: "https://films.example/a.mp4", seconds: 10 });
    for (const u of ["https://films.example/a#t=soon", "https://films.example/a?t=754", "https://www.youtube.com/results?t=754", "https://x.example/#access_token=abc&t=4", "mini://history#t=4", "nope", 7]) expect(momentOf(u)).toBeNull();
    for (const [u, s] of [["mini://newtab", 4], ["https://a.example/", -1], ["https://a.example/", Number.NaN], ["https://a.example/", 1e9]] as const) expect(momentUrl(u, s)).toBeNull();
  });
  it("is shown as a clock", () => {
    expect([0, 7.9, 754, 3723, -4, Number.NaN].map(momentLabel)).toEqual(["0:00", "0:07", "12:34", "1:02:03", "0:00", "0:00"]);
  });
});

describe("a source at a moment", () => {
  it("keeps what stands after # only when it is exactly a moment", () => {
    expect(sourceUrl("https://films.example/a.mp4#t=754")).toBe("https://films.example/a.mp4#t=754");
    expect(sourceUrl("https://vimeo.com/1?utm_source=x#t=754s")).toBe("https://vimeo.com/1#t=754s");
    for (const h of ["top", "access_token=abc", "t=754&access_token=abc", "t=abc", "t=", "t=1234567", "t=12m34s", "t=5,9", "/t=5", ":~:text=words", "T=5"]) {
      expect(sourceUrl(`https://films.example/a.mp4#${h}`)).toBe("https://films.example/a.mp4");
    }
  });
  it("opens at the time, says it, and stays one page", () => {
    const at = parseSource({ kind: "page", url: "https://films.example/a.mp4#t=754", title: "Tides" }), page = parseSource({ kind: "page", url: "https://films.example/a.mp4" });
    if (!at || !page) throw new Error("no source");
    expect(sourceView(at).params).toEqual({ url: "https://films.example/a.mp4#t=754" });
    expect(sourceLabel(at)).toBe("Tides · films.example, 12:34");
    expect(sourceOpenLabel(at)).toBe("Open films.example at 12:34");
    expect(sourceOpenLabel(page)).toBe("Open films.example");
    expect(sourceKey(at)).toBe(sourceKey(page));
    expect(sourceKey({ kind: "page", url: "https://www.youtube.com/watch?v=abcdefghijk&t=9s" })).toBe(sourceKey({ kind: "page", url: "https://youtube.com/watch?v=abcdefghijk" }));
  });
});
