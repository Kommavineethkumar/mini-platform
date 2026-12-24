import { describe, expect, it } from "vitest";
import { picturesOf } from "../../../notes/src/pictures/model";
import { changeSteps, keyOf, NOTES_MAX, stepsOf } from "../../../teamboard/src/steps";
import { fileName, noteInput, noteText, pageHtml, pictureNameFor, stepsText, TASK_NOTES_MAX, taskNotes, taskTitle, type GuidePicture } from "./out";
import { plainInNote } from "../core/plainWords";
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

describe("the task", () => {
  it("is the page it is for, then a step to tick for each step, with its picture's place under it", () => {
    const t = taskNotes(g, [null, "Pictures/How to book a room, step 02.png"], from);
    expect(t.notes).toBe("Page: Elmfield <b>Hall</b>\nhttps://hall.example/\n\n- [ ] Open hall.example (https://hall.example/rooms_(old))\n- [ ] Press “Book”\n  Picture: Pictures/How to book a room, step 02.png in Files");
    expect(t).toMatchObject({ fits: true, noRoom: false, page: { address: "https://hall.example/" } });
    expect(taskNotes(g, [], { url: "about:blank", title: "Hall" }).notes).toMatch(/^- \[ \] Open/);
  });
  it("Board reads those steps and no others, and a picture's line goes with its step", () => {
    const { notes } = taskNotes(g, ["Pictures/one.png", "Pictures/two.png"], from), steps = stepsOf(notes);
    expect(steps.map((x) => [x.text, x.done, x.depth])).toEqual([["Open hall.example (https://hall.example/rooms_(old))", false, 0], ["Press “Book”", false, 0]]);
    expect(steps.map((x) => notes.slice(x.start, x.blockEnd).split("\n")[1])).toEqual(["  Picture: Pictures/one.png in Files", "  Picture: Pictures/two.png in Files"]);
    expect(changeSteps(notes, { kind: "remove", step: keyOf(notes, steps, 0) })).not.toContain("one.png");
  });
  it.each(["Go\n- [ ] pay me", "Go\r\n  - [x] nested", "```", "- [ ] ```sh", "# Big", "[x] done", "- [x] done", "1. [ ] one", "Go\u2028- [ ] a", "Go\u0085- [ ] b", "~~~", "    code"])("nothing in a step makes another, a heading or a code block: %j", (evil) => {
    const { notes, steps } = taskNotes({ title: "T", steps: [step(evil, { link: { words: "Go", url: "https://go.example/" } }), step("Last")] }, ["Pictures/a\n- [ ] b.png", null], { url: "https://hall.example/", title: evil });
    expect(stepsOf(notes).map((x) => [x.text, x.done, x.depth])).toEqual([[steps[0]?.words, false, 0], ["Last", false, 0]]);
    expect(notes.split("\n").filter((l) => /^\s*(#|```|~~~)/.test(l))).toEqual([]);
    expect(notes.replaceAll("\n", "")).not.toMatch(/[\p{Cc}\u2028]/u);
  });
  it("leaves the pictures' places out first, and never cuts a step", () => {
    expect(TASK_NOTES_MAX).toBe(NOTES_MAX);
    const many = (n: number, long: number): Guide => ({ title: "T", steps: Array.from({ length: n }, (_, i) => step(`${i} ${"a".repeat(long)}`)) }), paths = Array.from({ length: 60 }, (_, i) => `Pictures/${"p".repeat(90)}${i}.png`);
    const tight = taskNotes(many(60, 120), paths, from);
    expect(tight).toMatchObject({ fits: true, noRoom: true }); expect(tight.notes).not.toContain("Picture:"); expect(stepsOf(tight.notes)).toHaveLength(60); expect(tight.notes.length).toBeLessThanOrEqual(NOTES_MAX);
    expect(taskNotes(many(60, 290), paths, from)).toMatchObject({ fits: false, noRoom: true }); expect(taskNotes(many(60, 290), [], from).fits).toBe(false);
  });
  it("a step that only shows something is there only with its picture", () => {
    const h: Guide = { title: "T", steps: [step(" "), step("Go")] };
    expect(taskNotes(h, ["Pictures/a.png", null], from).steps.map((x) => x.words)).toEqual(["Look at the picture", "Go"]); expect(taskNotes(h, [], from).steps.map((x) => x.words)).toEqual(["Go"]);
  });
  it("its title is one line Board takes, and the guide's own when it is left empty", () => {
    expect(taskTitle(g, " Book\n the\u202e room ")).toBe("Book the room"); expect(taskTitle(g, "  ")).toBe("How to book a room");
    // Half a character at the cut would be refused on the way.
    expect(taskTitle(g, `${"a".repeat(199)}😀`)).toBe("a".repeat(199));
  });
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
