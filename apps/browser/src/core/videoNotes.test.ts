import { describe, expect, it } from "vitest";
import { emptyPage, fileOf, isVideoFrame, keyOf, linesFor, markedTime, mayHaveVideo, noteAt, noteFor, notesFor, ownPage, pageOf, plainNotes, readIndex, readPage, sentenceAt, timeLink, withRow, withSpeed, NOTHING, type VideoNote } from "./videoNotes";

const note = (id: string, at: number, x: Partial<VideoNote> = {}): VideoNote => ({ id, at, text: id, len: 420, ...x });

describe("the address a video goes by", () => {
  it("is the same however the person came to it, and keeps what says which page", () => {
    const yt = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
    for (const u of [`${yt}&t=90s`, "https://youtu.be/aqz-KE-bpKQ?si=x&t=4", "https://m.youtube.com/watch?list=PL1&v=aqz-KE-bpKQ&index=3"]) expect(pageOf(u)).toBe(yt);
    expect(pageOf("https://a.example/l?b=2&a=1&utm_source=x#comments")).toBe("https://a.example/l?a=1&b=2");
    // Another site's `t` may be the page itself: a forum's topic.
    expect(pageOf("https://forum.example/view?t=123")).toBe("https://forum.example/view?t=123");
    expect(pageOf("https://school.example/app#/lesson/4")).toBe("https://school.example/app#/lesson/4");
    expect(pageOf("https://sam:secret@a.example/v")).toBe("https://a.example/v");
    expect(keyOf(yt)).toMatch(/^[0-9a-f]{16}$/); expect(keyOf(yt)).not.toBe(keyOf(`${yt}x`));
  });
  it("is never a music player's, or no web page's", () => {
    expect(mayHaveVideo("https://music.youtube.com/watch?v=aqz-KE-bpKQ")).toBe(false);
    expect(mayHaveVideo("mini://newtab")).toBe(false);
    expect(mayHaveVideo("https://www.youtube.com/watch?v=aqz-KE-bpKQ")).toBe(true);
  });
});

describe("a link to a moment", () => {
  it("is the site's own where Mini knows it, and reads back as the same moment of the same page", () => {
    const cases: [string, string][] = [
      ["https://youtu.be/aqz-KE-bpKQ", "https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=3725s#:~:mini-t=3725"],
      ["https://vimeo.com/76979871", "https://vimeo.com/76979871#t=3725s:~:mini-t=3725"],
      ["https://www.twitch.tv/videos/12345", "https://www.twitch.tv/videos/12345?t=1h2m5s#:~:mini-t=3725"],
      ["https://www.dailymotion.com/video/x8abc", "https://www.dailymotion.com/video/x8abc?start=3725#:~:mini-t=3725"],
      ["https://school.example/lesson?id=7", "https://school.example/lesson?id=7#:~:mini-t=3725"],
      ["https://school.example/app#/lesson/4", "https://school.example/app#/lesson/4:~:mini-t=3725"],
    ];
    for (const [url, link] of cases) {
      expect(timeLink(url, 3725.8)).toBe(link);
      expect(markedTime(link)).toBe(3725);
      expect(pageOf(link)).toBe(pageOf(url));
    }
  });
  it("is not read out of any other address", () => {
    expect(markedTime("https://forum.example/view?t=123")).toBeNull();
    expect(markedTime("https://a.example/#:~:mini-t=soon")).toBeNull();
    expect(markedTime("https://a.example/#:~:text=mini-t=4")).toBeNull();
  });
  it("leads from a known player's frame to the video's own page, and from no other", () => {
    expect(ownPage("https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1")).toBe("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
    expect(ownPage("https://player.vimeo.com/video/76979871?h=8272103f6e")).toBe("https://vimeo.com/76979871/8272103f6e");
    expect(ownPage("https://youtube.com.evil.example/embed/aqz-KE-bpKQ")).toBeNull();
    expect(ownPage("javascript:alert(1)")).toBeNull();
    expect(isVideoFrame("https://fast.wistia.net/embed/iframe/abc")).toBe(true);
    expect(isVideoFrame("https://maps.example/embed")).toBe(false);
  });
});

describe("what is kept", () => {
  it("is read back field by field, in time order, and drops what makes no sense", () => {
    const p = readPage({ url: "https://a.example/v", title: "A\u0000 lesson", notes: [note("b", 90), note("a", 5, { sent: true }), note("a", 7), { id: "x", at: -1, text: "no", len: 1 }, { id: "../y", at: 1, text: "no", len: 1 }, { id: "e", at: 1, text: " ", len: 1 }, null], noteId: "n_1" });
    expect(p?.notes.map((n) => [n.id, n.at, n.sent])).toEqual([["a", 5, true], ["b", 90, undefined]]);
    expect(p).toMatchObject({ title: "A lesson", noteId: "n_1" });
    expect(readPage({ url: "javascript:1", notes: [] })).toBeNull(); expect(readPage("x")).toBeNull();
  });
  it("lists pages with notes only, the latest first, and speeds other than the usual one", () => {
    const p = { ...emptyPage("https://a.example/v", "A"), notes: [note("a", 1)] }, k = keyOf(p.url), other = keyOf("https://b.example/");
    let x = withRow(withRow(NOTHING, other, { ...p, url: "https://b.example/" }, 1), k, p, 2);
    expect(x.pages.map((r) => [r.k, r.n])).toEqual([[k, 1], [other, 1]]);
    x = withRow(x, k, { ...p, notes: [] }, 3);
    expect(x.pages.map((r) => r.k)).toEqual([other]);
    x = withSpeed(withSpeed(x, "a.example", 1.5), "b.example", 2);
    expect(withSpeed(x, "b.example", 1).speeds).toEqual({ "a.example": 1.5 });
    expect(readIndex(JSON.parse(JSON.stringify(x)))).toEqual(x);
    expect(readIndex({ speeds: { a: 9, b: 1.25 }, pages: [{ k: "x", url: "u", n: 1 }], pause: "yes" })).toEqual({ v: 1, speeds: { b: 1.25 }, pages: [] });
  });
  it("shows each video its own notes, and one whose video is gone with every one", () => {
    const a = { src: "https://a.example/1.webm", len: 420 }, b = { src: "https://a.example/2.webm", len: 240 };
    const notes = [note("one", 1, a), note("two", 2, b), note("old", 3, { len: 999 })];
    expect(notesFor(notes, a, [a, b]).map((n) => n.id)).toEqual(["one", "old"]);
    expect(notesFor(notes, b, [a, b]).map((n) => n.id)).toEqual(["two", "old"]);
    expect(notesFor(notes, a, [a])).toHaveLength(3);
    expect(fileOf("https://cdn.example/a.mp4?token=secret")).toBe("https://cdn.example/a.mp4"); expect(fileOf("blob:https://a.example/1")).toBeUndefined();
    expect([noteAt(notes, 0), noteAt(notes, 2.2), noteAt(notes, 100)]).toEqual([null, "two", "old"]);
  });
});

describe("what was being said", () => {
  const cues = [["A first one.", 0], ["The cherries ripen", 4], ["slowly there.", 7], ["They are picked", 11], ["by hand.", 14]].map(([text, start]) => ({ text: text as string, start: start as number }));
  it("is the whole sentence at the moment", () => {
    expect(sentenceAt(cues, 5)).toBe("The cherries ripen slowly there."); expect(sentenceAt(cues, 8)).toBe("The cherries ripen slowly there.");
    expect(sentenceAt(cues, 15)).toBe("They are picked by hand.");
  });
  it("is nothing in a silence, and stays short without full stops", () => {
    expect(sentenceAt(cues, 60)).toBeNull(); expect(sentenceAt([], 3)).toBeNull();
    const run = Array.from({ length: 40 }, (_, i) => ({ text: `line${i}`, start: i * 2 }));
    expect(sentenceAt(run, 40)).toBe("line17 line18 line19 line20 line21 line22 line23");
  });
});

describe("the note in Notes", () => {
  it("has the title, the link, and a line for each note with its time as a link", () => {
    const p = { ...emptyPage("https://a.example/v_1", "Coffee [and](javascript:x) *tea*"), notes: [note("b", 65, { text: "two\nlines", quote: "They are *picked*." }), note("a", 5, { text: "", picture: true, path: "/w/Pictures/A (1).jpg" })] };
    const n = noteFor(p);
    expect(n.text.split("\n\n")).toEqual([
      "# Coffee [\u2060and]\u2060(javascript:x) *\u2060tea*\u2060", "[Watch the video](https://a.example/v%5F1#:~:mini-t=) on a.example",
      "[0:05](https://a.example/v%5F1#:~:mini-t=5)", "![Picture from the video](/w/Pictures/A%20%281%29.jpg)",
      "[1:05](https://a.example/v%5F1#:~:mini-t=65) two lines \u201cThey are *\u2060picked*\u2060.\u201d",
    ]);
    expect(n.kind).toBe("note"); expect([markedTime("https://a.example/v_1#:~:mini-t="), markedTime("https://a.example/v_1")]).toEqual([-1, null]);
    expect(linesFor(p.url, [p.notes[0]])).not.toContain("0:05");
    expect(plainNotes(p)).toContain("1:05  two\nlines \u201cThey are *picked*.\u201d");
  });
});
