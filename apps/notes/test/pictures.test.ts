// "Pictures in notes" (labs): what counts as a picture, where a new one's line goes, and what the rest of Notes reads of it.
import { describe, expect, it } from "vitest";
import { appendBlock, createInput, defaultMode, kindFor, parseCapture } from "../src/capture/capture";
import { isPictureLine, previewOf, snippetFor, titleOf, titleSpan } from "../src/core";
import { dropPlace, follow, newPictureName, pastedPictures, pictureLink, pictureRow, pictureTypeOf, picturePath, picturesOf, placePictures, rowsOf, shapeOf } from "../src/pictures/model";
import { exportNote, markdownHtml } from "../src/portable";
import { todosIn } from "../src/todos/model";

const ROTA = "![Stall rota](Pictures/Stall%20rota.png)", BOATS = "![Boats](Pictures/boats.jpg)";
/** `text` with "|" for the caret, and the text after pictures are put there, with "|" where the caret ends up. */
const put = (marked: string, links = [ROTA]) => {
  const at = marked.indexOf("|"), text = marked.replace("|", ""), e = placePictures(text, at, links);
  const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
  return `${out.slice(0, e.selFrom)}|${out.slice(e.selFrom)}`;
};

describe("which address is a picture of this workspace", () => {
  it("a relative path to a picture", () => {
    expect(picturePath("Pictures/Stall%20rota.png")).toBe("Pictures/Stall rota.png");
    expect(picturePath("./photos/2026/IMG_2041.JPEG")).toBe("photos/2026/IMG_2041.JPEG");
    expect(picturePath("Pictures/屋台.webp")).toBe("Pictures/屋台.webp");
  });
  it("nothing else: no web address, no way out of the workspace, no hidden folder, no other file", () => {
    for (const url of ["https://example.com/a.png", "http://a/b.png", "//example.com/a.png", "data:image/png;base64,AA.png", "file:///etc/a.png", "javascript:a.png", "https%3A//example.com/a.png",
      "/etc/a.png", "../a.png", "Pictures/../../a.png", "Pictures/%2E%2E/a.png", "..%2Fa.png", "Pictures\\a.png", "C:\\a.png", ".ssh/a.png", "Pictures/.hidden.png", "Pictures/%00a.png", "Pictures//a.png",
      "Pictures/a.svg", "Pictures/a.pdf", "Pictures/", "Pictures/%E0%A4%A.png", "", 4, null]) expect(picturePath(url), String(url)).toBeNull();
  });
  it("a link that is written reads back as the same path, whatever the name", () => {
    for (const path of ["Pictures/Stall rota.png", "Pictures/Plan (old) 50% #2?.png", "Pictures/a[1]_b*c.png", "Pictures/Ünï 屋台 “x”.webp", "Pictures/a|b`c.gif", "Pictures/wide\u3000space.png"]) {
      const link = pictureLink("My [first] plan", path);
      expect(pictureRow(link), link).toEqual([{ label: "My first plan", path }]);
      expect(titleOf(`${link}\n\nWords`)).toBe("Words");
    }
    expect(pictureLink("Kitchen", "Pictures/Kitchen refit.png")).toBe("![Kitchen](Pictures/Kitchen%20refit.png)");
  });
  it("finds a note's pictures once each, and not those in code", () => {
    expect(picturesOf(`${ROTA}\n\n- [ ] Awnings ${BOATS}\n\n${ROTA}\n\n\`\`\`\n![No](Pictures/no.png)\n\`\`\`\n![Web](https://example.com/a.png)`).map((p) => p.path)).toEqual(["Pictures/Stall rota.png", "Pictures/boats.jpg"]);
    expect(pictureRow(`${ROTA} and words`)).toBeNull();
    expect(pictureRow(`${ROTA} ${BOATS}`)).toHaveLength(2);
    expect(pictureRow(`${ROTA} ![Web](https://example.com/a.png)`)).toBeNull();
  });
});

describe("where a new picture goes", () => {
  it("under the line the caret ends, clear of what follows, ready to write on", () => {
    expect(put("Costs|")).toBe(`Costs\n\n${ROTA}\n\n|`);
    expect(put("Costs|\n\nNext")).toBe(`Costs\n\n${ROTA}\n\n|\n\nNext`);
    expect(put("Costs\n|\nNext")).toBe(`Costs\n\n${ROTA}\n\n|\n\nNext`);
    expect(put("|")).toBe(`${ROTA}\n\n|`);
    expect(put("|# Title")).toBe(`${ROTA}\n\n|# Title`);
  });
  it("between the words the caret splits, without their space", () => {
    expect(put("before |after")).toBe(`before\n\n${ROTA}\n\n|after`);
  });
  it("inside a line of a list, a to-do, a quote or a table it stays in the line", () => {
    expect(put("- [ ] Fix the tap|\n- [ ] Paint")).toBe(`- [ ] Fix the tap ${ROTA}|\n- [ ] Paint`);
    const row = "| Tap | here |", at = row.indexOf("here"), e = placePictures(row, at, [ROTA]);
    expect(row.slice(0, e.from) + e.insert + row.slice(e.to)).toBe(`| Tap | ${ROTA} here |`);
    // Before the mark it is not in the item yet.
    expect(put("|- one")).toBe(`${ROTA}\n\n|- one`);
  });
  it("several at once are neighbours; two pastes are not", () => {
    expect(put("Costs|", [ROTA, BOATS])).toBe(`Costs\n\n${ROTA}\n${BOATS}\n\n|`);
    expect(put(`${ROTA}\n\n|`, [BOATS])).toBe(`${ROTA}\n\n${BOATS}\n\n|`);
  });
  it("stays beside the same words while the text changes before it is kept", () => {
    const was = "one two three", at = 7;
    expect(follow(at, was, "zero one two three")).toBe(12);
    expect(follow(at, was, "one two three four")).toBe(7);
    // Its own word is gone: where that was.
    expect(follow(at, was, "one four")).toBe(4);
    expect(follow(at, was, was)).toBe(at);
    expect(follow(13, was, "")).toBe(0);
  });
  it("a drop goes between lines, and past a table rather than into it", () => {
    const text = "Title\nOne\n| a | b |\n| - | - |\n| 1 | 2 |\nEnd";
    expect(dropPlace(text, 1, false)).toBe(6);
    expect(dropPlace(text, 1, true)).toBe(9);
    expect(dropPlace(text, 3, false)).toBe(text.indexOf("\nEnd"));
    expect(dropPlace(text, 2, true)).toBe(text.indexOf("\nEnd"));
    expect(dropPlace(text, 2, false)).toBe(text.indexOf("| a"));
    expect(dropPlace(text, 99, true)).toBe(text.length);
  });
});

describe("a new picture", () => {
  it("is named by its file, or by the note when a clipboard gave it no name", () => {
    expect(newPictureName("Floor plan.png", "Kitchen refit")).toBe("Floor plan");
    for (const none of ["image.png", "", "Pasted image 2.png", "blob", "image (1).png"]) expect(newPictureName(none, "Kitchen refit"), none).toBe("Kitchen refit");
    expect(newPictureName("image.png", "Untitled")).toBe("Picture");
    expect(newPictureName("IMG_2041.HEIC", "x", "k3f9")).toBe("IMG_2041 k3f9");
  });
  it("comes from a paste only when the paste is pictures: a spreadsheet copies its cells as words too", () => {
    const shot = { name: "image.png", type: "image/png" }, pdf = { name: "a.pdf", type: "application/pdf" };
    expect(pastedPictures([shot], "")).toEqual([shot]);
    expect(pastedPictures([shot], "Item\tCost\nBread\t140")).toEqual([]);
    expect(pastedPictures([{ name: "Floor plan.png", type: "image/png" }], "Floor plan.png")).toHaveLength(1);
    expect(pastedPictures([pdf], "")).toEqual([]);
  });
  it("is what its bytes say", () => {
    expect(pictureTypeOf(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("image/png");
    expect(pictureTypeOf(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1))).toBe("image/jpeg");
    expect(pictureTypeOf(new TextEncoder().encode("<svg xmlns"))).toBeNull();
  });
});

describe("how pictures share the page", () => {
  it("rows of three at most, and nobody alone under three", () => {
    const sizes = (n: number) => rowsOf(Array.from({ length: n }, (_, i) => i)).map((r) => r.length);
    expect([1, 2, 3, 4, 5, 6, 7].map(sizes)).toEqual([[1], [2], [3], [2, 2], [3, 2], [3, 3], [3, 2, 2]]);
    expect(rowsOf([1, 2, 3, 4, 5, 6, 7]).flat()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("a wide one is as wide as it is, a tall one no taller than the page can take, and a small one is not blown up", () => {
    expect(shapeOf(2200, 760).widest).toBeGreaterThan(1200);
    expect(shapeOf(1000, 2000).widest).toBe(220);
    expect(shapeOf(120, 80).widest).toBe(120);
  });
});

describe("the rest of Notes reads the words, not the marks", () => {
  it("a note that starts with a picture is called by its first words, and its line in the list says what follows", () => {
    const text = `${ROTA}\n${BOATS}\n\n# Market weekend\n\nTwo days on the square.`;
    expect(titleOf(text)).toBe("Market weekend");
    const at = titleSpan(text);
    expect(text.slice(at?.start, at?.end)).toBe("Market weekend");
    expect(previewOf(text)).toBe("Two days on the square.");
  });
  it("a note with nothing but pictures is called by the first one's label, and says how many it holds", () => {
    expect(titleOf(ROTA)).toBe("Stall rota");
    expect(previewOf(ROTA)).toBe("1 picture");
    expect(previewOf(`Rota\n\n${ROTA}\n${BOATS}`)).toBe("2 pictures");
    expect(titleOf("![](Pictures/a.png)")).toBe("Untitled");
  });
  it("a picture between words is not in the line under the title; search shows its label", () => {
    expect(previewOf(`Rota\n\nSettled.\n\n${ROTA}\n\nSend it to Ana.`)).toBe("Settled. Send it to Ana.");
    expect(snippetFor(`Rota\n\n${ROTA}`, ["stall"])).toBe("Rota Stall rota");
  });
  it("pictures on the web are as they were", () => {
    expect(isPictureLine("![Map](https://example.com/map.png)")).toBe(false);
    expect(titleOf("![Map](https://example.com/map.png)")).toBe("![Map](https://example.com/map.png)");
  });
  it("a to-do keeps its words, and a date in a picture's name is not when it is due", () => {
    const [t] = todosIn([{ id: "n", text: "Kitchen\n\n- [ ] Fix the tap ![Tap 2026-05-17](Pictures/Tap%202026-05-17.png)" }], "2026-05-01");
    expect(t).toMatchObject({ shown: "Fix the tap", due: null });
    expect(todosIn([{ id: "n", text: "Kitchen\n\n- [ ] ![Tap](Pictures/tap.png)" }], "2026-05-01")[0]?.shown).toBe("Tap");
  });
});

describe("a note as a file", () => {
  const note = { text: `# Rota\n\n${ROTA}\n${BOATS}\n\n![Map](https://example.com/map.png)`, createdAt: 0, updatedAt: 0 };
  it("Markdown keeps the lines as they are", () => { expect(exportNote(note, "markdown").text).toContain(`${ROTA}\n${BOATS}`); });
  it("a web page holds the pictures it was given and names the others; it fetches none", () => {
    const { text } = exportNote(note, "html", new Map([["Pictures/Stall rota.png", "data:image/png;base64,iVBORw0K"], ["Pictures/boats.jpg", "https://example.com/boats.jpg"]]));
    expect(text).toContain('<p class="pictures"><img src="data:image/png;base64,iVBORw0K" alt="Stall rota"> <em>[Picture: Boats]</em></p>');
    expect(text).not.toMatch(/src="(?!data:)/);
    expect(exportNote(note, "html").text).toContain("<em>[Picture: Stall rota]</em>");
  });
  it("a note cannot write a picture's place by hand", () => {
    const html = markdownHtml('<img data-picture="Pictures/a.png" alt="x"> ![a" onerror="b](Pictures/a%22.png)', new Map([["Pictures/a.png", "data:image/png;base64,AAAA"]]));
    expect(html).not.toContain("<img");
    expect(html).toContain("[Picture: a&quot; onerror=&quot;b]");
  });
});

describe("a picture saved from another app", () => {
  const picture = { path: "Pictures/Price list.png", title: "Price list" }, page = { url: "https://example.com/market", title: "Market prices" };
  const of = (capture: Record<string, unknown>) => { const c = parseCapture({ capture }); if (!c) throw new Error("nothing"); return c; };
  it("goes above the text, under the title", () => {
    expect(createInput(of({ ...page, selection: "Bread 140", picture }), "clip", "For Theo").text).toBe("Market prices\n\nFor Theo\n\n![Price list](Pictures/Price%20list.png)\n\n> Bread 140");
    expect(appendBlock(of({ selection: "Bread 140", picture }), "clip", "")).toBe("![Price list](Pictures/Price%20list.png)\n\n> Bread 140");
  });
  it("is enough on its own, and a page saved with it is a clip", () => {
    const alone = of({ picture });
    expect(defaultMode(alone)).toBe("bookmark");
    expect(kindFor(alone, "bookmark")).toBe("note");
    expect(createInput(alone, "bookmark", "").text).toBe("Price list\n\n![Price list](Pictures/Price%20list.png)");
    expect(kindFor(of({ ...page, picture }), "bookmark")).toBe("clip");
    expect(kindFor(of(page), "bookmark")).toBe("bookmark");
  });
  it("comes in an intent's data too, and a name with a percent sign is that name", () => {
    expect(parseCapture({ intent: "share.text", data: { text: "Words", picture: { path: "Pictures/50%25 off.png" } } })?.picture).toEqual({ path: "Pictures/50%25 off.png", label: "50%25 off" });
  });
  it("is left out when it is not a picture of this workspace; the words are still saved", () => {
    for (const path of ["https://example.com/a.png", "../a.png", "/etc/a.png", ".ssh/a.png", "Pictures/a.pdf", 4, undefined]) expect(of({ ...page, picture: { path, title: "x" } }).picture, String(path)).toBeUndefined();
    expect(parseCapture({ capture: { picture: { path: "../a.png" } } })).toBeNull();
  });
});
