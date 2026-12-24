// A picture another app sent (arrivals.ts `pictureArrival`, App.tsx): one card with a small copy of it and the way back to the picture itself.
import { describe, expect, it } from "vitest";
import { readSentPicture, type SentPicture } from "@mini/sdk/picture";
import { pictureArrival, sentProblem } from "../src/arrivals";
import { sourceIcon, sourceName, sourceWords, teamSource, type CardSource } from "../src/cardSource";
import type { PictureMedia } from "../src/media";
import { validEntry } from "../src/model";

const media: PictureMedia = { k: "picture", src: "data:image/jpeg;base64,/9j/AAAA", w: 640, h: 480 };
const sent = (data: Record<string, unknown>, from = "dev.mini.files") => readSentPicture({ intent: "share.file", from, data: { name: "a.jpg", mime: "image/jpeg", base64: "/9j/AAAA", ...data } }) as SentPicture;
const file = () => pictureArrival(sent({ title: "Harbour at dawn.png", back: { view: "main", params: { path: "photos/Harbour.png" } } }), media);

describe("a picture sent to a session", () => {
  it("is one card with the picture's name and its copy, that opens the file again", () => {
    const a = file();
    expect(a).toMatchObject({ from: "Files", title: "Harbour at dawn", cards: [{ text: "Harbour at dawn", media }] });
    const s = a.cards[0]?.source as CardSource;
    expect(s.ref).toEqual({ kind: "file", path: "photos/Harbour.png", title: "Harbour at dawn.png" });
    expect([sourceWords(s), sourceIcon(s), sourceName(s)]).toEqual(["Files", "image", "Open where this came from: Harbour at dawn.png, Files"]);
    expect(validEntry("c1", { t: "card", text: "Harbour at dawn", lane: "ideas", by: { id: "u", name: "Rico" }, at: 1, media, source: s })).toBeNull();
  });
  it("keeps a file and a PDF off a session other people can open, and a page on it", () => {
    const pdf = pictureArrival(sent({ title: "Survey, p. 12", back: { view: "main", params: { path: "docs/survey.pdf", page: 12 } } }, "dev.mini.reader"), media);
    expect(pdf.title).toBe("Survey, p. 12");
    expect(sourceWords(pdf.cards[0]?.source as CardSource)).toBe("p. 12");
    for (const a of [file(), pdf]) expect(teamSource(a.cards[0]?.source as CardSource)).toBeNull();
    const page = pictureArrival(sent({ title: "Port guide", url: "https://port.example/g", back: { view: "main", params: { url: "https://port.example/g" } } }, "dev.mini.browser"), media);
    expect(teamSource(page.cards[0]?.source as CardSource)?.ref).toMatchObject({ kind: "page", url: "https://port.example/g" });
  });
  it("from an app that says nothing of where it is, is a card without a way back", () => {
    const a = pictureArrival(sent({ title: "" }, "com.example.camera"), media);
    expect(a).toMatchObject({ from: "another app", cards: [{ text: "a" }] });
    expect(a.cards[0]?.source).toBeUndefined();
    expect(sentProblem("picture", "Files")).toBe("The picture Files sent could not be opened, so it was not offered.");
  });
});
