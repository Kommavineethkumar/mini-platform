import { describe, expect, it } from "vitest";
import { picturesOf } from "../../../notes/src/pictures/model";
import { fileName, noteInput, noteText, pageHtml, pictureNameFor, plainInNote, stepsText, type GuidePicture } from "./out";
import type { Guide, Step } from "./steps";

const step = (text: string, by: Partial<Step> = {}): Step => ({ id: text, text, part: null, doc: { marks: [], cut: null, shown: [] }, ...by });
const open = step("Open hall.example", { link: { words: "hall.example", url: "https://hall.example/rooms_(old)" } });
const from = { url: "https://hall.example/?session=abc", title: "Elmfield <b>Hall</b>" };
const g: Guide = { title: "How to book a room", steps: [open, step("Press “Book”")] };
const EVIL = `Press “</p><script>alert(1)</script><img src=x onerror='a()'>" [x](javascript:a) ![y](Pictures/z.png) #tag *b* _i_ \`c\` ~~d~~ [[Note]] https://evil.example”`;
const pic: GuidePicture = { mediaType: "image/png", data: "UElD", w: 600, h: 360 };
const unseen = (s: string) => s.replace(/\u2060/g, "");

describe("the note", () => {
  it("is a title and numbered steps, each with its picture on a line of its own", () => {
    expect(noteText(g, [null, "Pictures/How to book a room, step 02 (2).png"])).toBe(
      "# How to book a room\n\n1. Open [hall.example](https://hall.example/rooms%5F%28old%29)\n\n2. Press “Book”\n\n![Step 2](Pictures/How%20to%20book%20a%20room,%20step%2002%20%282%29.png)");
    expect(picturesOf(noteText(g, [null, "Pictures/How to, 50% (2).png"]))).toEqual([{ label: "Step 2", path: "Pictures/How to, 50% (2).png" }]);
  });
  it("a page's words stay words: no link, picture, tag, code or bold comes of them", () => {
    const text = noteText({ title: `# ${EVIL}`, steps: [step(EVIL), step("[ ] not a to-do")] }, [null, null]);
    expect(unseen(text)).toContain(EVIL);
    expect(picturesOf(text)).toEqual([]);
    expect(text).not.toMatch(/\]\(|\[\[|https:\/\/evil|#tag|\*b|_i|`c|~~|\d\. \[ \]/);
    expect(plainInNote("Press “Book”")).toBe("Press “Book”");
  });
  it("says which page it is about, without its searches and sessions, and is a note and not a clip", () => {
    expect(noteInput(g, [null, null], from)).toMatchObject({ kind: "note", url: "https://hall.example/", sourceTitle: "Elmfield <b>Hall</b>", app: "Browser" });
    expect(noteInput(g, [null, null], { url: "about:blank", title: "" })).not.toHaveProperty("url");
  });
  it("leaves out a step with nothing to say or show, and numbers the rest", () => { expect(noteText({ title: "", steps: [step(" "), step("Go")] }, [null, null])).toBe("# How to\n\n1. Go"); });
});

describe("the page", () => {
  const html = pageHtml({ title: EVIL, steps: [open, step(EVIL), step("Done")] }, [null, pic, { ...pic, data: `"><script>` }], from, new Date(2026, 11, 24));
  it("holds no script and nothing to fetch, whatever the site wrote", () => {
    expect(html).toContain("default-src 'none'");
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelectorAll("script,iframe,object,embed,link,form,[onerror],[onclick]")).toHaveLength(0);
    expect([...doc.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["data:image/png;base64,UElD"]);
    expect([...doc.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://hall.example/", "https://hall.example/rooms_(old)"]);
    expect(doc.querySelectorAll("li p")[1]?.textContent).toBe(EVIL);
    expect(doc.title).toContain("<script>");
    expect(html).not.toContain("session=abc");
  });
  it("says when it was made, and reads in the dark and on paper", () => { expect(html).toContain("made 24 December 2026"); expect(html).toContain("@media print"); expect(html).toContain("prefers-color-scheme: dark"); });
});

it("as text, a step says where it leads", () => { expect(stepsText(g)).toBe("How to book a room\n\n1. Open hall.example (https://hall.example/rooms_(old))\n2. Press “Book”\n"); });
it("file names hold only what a disk takes", () => {
  expect(fileName({ ...g, title: "../How to: \"book\" / a <room>?" })).toBe("How to book a room");
  expect(pictureNameFor(g, 3, "image/jpeg")).toBe("How to book a room, step 03.jpg");
});
