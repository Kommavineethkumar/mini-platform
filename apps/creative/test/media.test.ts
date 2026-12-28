// @vitest-environment happy-dom
// Pictures, links and files on the board (Labs): the strict shape a card's media may have, and how a paste or a drop is read.
import { describe, expect, it } from "vitest";
import { itemProblem } from "../src/model";
import {
  cardWords, fileMedia, isCardMedia, kindText, linkAddress, linkLine, linkMedia, mediaLab, mediaLabel, mediaOf, peekOf, readTransfer,
  siteStamp, sizeText, type TransferLike,
} from "../src/media";
import { CODE_LINK, laneAt, makeCards, noteOnce, typingIn } from "../src/mediaDrop";

const pic = { k: "picture", src: "data:image/webp;base64,UklGRg==", w: 320, h: 200, tone: "#a0b0c0" };
const transfer = (data: Record<string, string>, files: File[] = []): TransferLike => ({
  files, types: [...Object.keys(data), ...(files.length ? ["Files"] : [])], getData: (t) => data[t] ?? "",
});

describe("making the cards", () => {
  it("leaves out a link that may let someone in, and says so; the other things are added", async () => {
    const added: string[] = [], said: string[] = [];
    const add = (_lane: string, text: string) => { added.push(text); };
    await makeCards([
      { kind: "link", url: "https://example.com/list?access_token=abc" }, { kind: "link", url: "https://example.com/magic-link/9f3a7c2b1d8e4f60aa" }, { kind: "link", url: "https://example.com/plan?page=2" },
    ], "ideas", add, (t) => { said.push(t); });
    expect(added).toEqual(["example.com › plan"]);
    expect(said.join(" ").split(CODE_LINK)).toHaveLength(2);
  });
  it("still shows such a link on a card that is on the board", () => {
    expect(isCardMedia({ k: "link", url: "https://example.com/list?access_token=abc", host: "example.com" })).toBe(true);
  });
});

describe("media on a card", () => {
  it("is read strictly", () => {
    expect(isCardMedia(pic)).toBe(true);
    expect(isCardMedia({ ...pic, extra: 1 })).toBe(false);
    expect(isCardMedia({ ...pic, src: "https://example.com/a.png" })).toBe(false);
    expect(isCardMedia({ ...pic, src: "data:image/svg+xml;base64,PHN2Zz4=" })).toBe(false);
    expect(isCardMedia({ ...pic, w: 0 })).toBe(false);
    expect(isCardMedia({ k: "link", url: "https://example.com/x", host: "example.com" })).toBe(true);
    expect(isCardMedia({ k: "link", url: "https://example.com/x", host: "other.com" })).toBe(false);
    expect(isCardMedia({ k: "link", url: "javascript:alert(1)", host: "" })).toBe(false);
    expect(isCardMedia({ k: "file", name: "Plan.pdf", type: "application/pdf", size: 1200 })).toBe(true);
    expect(isCardMedia({ k: "file", name: "Plan.pdf", type: "application/pdf", size: -1 })).toBe(false);
  });

  it("belongs on a person's card only", () => {
    const card = { t: "card", text: "Hi", lane: "ideas", by: { id: "me", name: "Rico" }, at: 1 };
    expect(itemProblem({ ...card, media: pic })).toBeNull();
    expect(itemProblem({ ...card, media: { ...pic, k: "video" } })).not.toBeNull();
  });

  it("is made only while the switch is on", () => {
    expect(mediaLab({})).toBe(false);
    expect(mediaLab({ labsMediaCards: true })).toBe(true);
  });
});

describe("links", () => {
  it("are http or https, with no user name and no white space", () => {
    expect(linkAddress("https://example.com/a")).not.toBeNull();
    expect(linkAddress("ftp://example.com")).toBeNull();
    expect(linkAddress("https://me:pw@example.com")).toBeNull();
    expect(linkAddress("https://example.com/a b")).toBeNull();
  });

  it("read as a site and a few words, never fetched", () => {
    expect(linkLine(new URL("https://www.github.com/acme/mini/pull/474"))).toBe("github.com › mini › pull › 474");
    expect(linkLine(new URL("https://docs.example.com/a1b2c3d4e5f6g7h8i9/getting-started.html"))).toBe("docs.example.com › getting started");
    expect(linkMedia("https://example.com/x", "  The  plan ")).toEqual({ k: "link", url: "https://example.com/x", host: "example.com", title: "The plan" });
    const a = siteStamp("www.figma.com"), b = siteStamp("figma.com");
    expect(a).toEqual(b);
    expect(a.letter).toBe("F");
  });
});

describe("a paste or a drop", () => {
  it("brings one link from plain text, with the words a browser copied with it", () => {
    expect(readTransfer(transfer({ "text/plain": "https://example.com/plan", "text/html": '<a href="https://example.com/plan">The plan</a>' })))
      .toEqual([{ kind: "link", url: "https://example.com/plan", title: "The plan" }]);
    expect(readTransfer(transfer({ "text/x-moz-url": "https://example.com/a\nA page" }))).toEqual([{ kind: "link", url: "https://example.com/a", title: "A page" }]);
  });

  it("leaves ordinary text alone", () => {
    expect(readTransfer(transfer({ "text/plain": "see https://example.com for more" }))).toEqual([]);
    expect(readTransfer(transfer({ "text/plain": "just words" }))).toEqual([]);
  });

  it("takes files first, pictures as pictures, at most eight", () => {
    const png = new File(["x"], "Screenshot 2026-12-18 at 10.02.png", { type: "image/png" });
    const pdf = new File(["x"], "Plan.pdf", { type: "application/pdf" });
    const got = readTransfer(transfer({ "text/plain": "https://example.com" }, [png, pdf]));
    expect(got.map((g) => g.kind)).toEqual(["picture", "file"]);
    const [first, second] = got;
    expect(first && cardWords(first)).toBe("A picture");
    expect(second && cardWords(second)).toBe("Plan.pdf");
    expect(readTransfer(transfer({}, Array.from({ length: 12 }, () => pdf)))).toHaveLength(8);
  });
});

describe("files", () => {
  it("say their kind and size in words", () => {
    expect(kindText("application/pdf", "a.pdf")).toBe("PDF");
    expect(kindText("", "budget.xlsx")).toBe("Spreadsheet");
    expect(sizeText(1)).toBe("1 byte");
    expect(sizeText(2_516_582)).toBe("2.4 MB");
    expect(mediaLabel(fileMedia({ name: "a.pdf", type: "application/pdf", size: 2048 }))).toBe("PDF, 2 KB");
  });

  it("show the first lines of a text file and keep the file itself", async () => {
    expect(peekOf("one\r\ntwo\n\n\n\nthree\nfour\nfive\nsix")).toBe("one\ntwo\n\nthree\nfour");
    const notes = new File(["# Ideas\n- a\n- b\n"], "notes.md", { type: "text/markdown" });
    const made = await mediaOf({ kind: "file", file: notes });
    expect(made?.media).toEqual({ k: "file", name: "notes.md", type: "text/markdown", size: notes.size, peek: "# Ideas\n- a\n- b" });
  });

  it("make a picture the browser cannot draw into a file card", async () => {
    const png = new File(["not a png"], "Beach.png", { type: "image/png" });
    const made = await mediaOf({ kind: "picture", file: png });
    expect(made?.media.k).toBe("file");
  });
});

describe("where a paste lands", () => {
  it("finds the lane and knows a field", () => {
    document.body.innerHTML = '<section class="lane" data-lane="ideas"><p id="in"></p><input id="f"></section>';
    expect(laneAt(document.getElementById("in"), ["ideas"])).toBe("ideas");
    expect(laneAt(document.getElementById("in"), ["other"])).toBeNull();
    expect(typingIn(document.getElementById("f"))).toBe(true);
    expect(typingIn(document.getElementById("in"))).toBe(false);
  });

  it("says what sharing does once per kind on a device", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
    expect(noteOnce("link", store)).toBe(true);
    expect(noteOnce("link", store)).toBe(false);
    expect(noteOnce("picture", store)).toBe(true);
  });
});

describe("plain picture names", () => {
  it("become 'A picture', real names stay", () => {
    const words = (name: string) => cardWords({ kind: "picture", file: new File(["x"], name, { type: "image/png" }) });
    expect(words("image.png")).toBe("A picture");
    expect(words("IMG_2041.jpeg")).toBe("A picture");
    expect(words("Screen Shot 2026-12-18 at 9.41.02 AM.png")).toBe("A picture");
    expect(words("Offsite venue.jpg")).toBe("Offsite venue");
  });
});
