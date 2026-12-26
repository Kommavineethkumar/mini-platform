// @vitest-environment happy-dom
// "Another project…" in the "Send to…" window: what may leave the place it is in, which apps of the other place take it, and the words.
import type { InstalledApp } from "@mini/types";
import { describe, expect, it } from "vitest";
import type { Place } from "./elsewhere";
import { elsewhereData, handlersThere, noAppThere, placeWords } from "./sendElsewhere";

const IDS = { back: { view: "main", params: { session: "s1" } }, source: { kind: "page" }, sessionId: "s1", task: "t1", kinFrom: "k1", path: "/a", app: "dev.mini.notes", url2: "x" };

describe("what goes", () => {
  it("is the words alone: every id, way back and source is dropped", () => {
    expect(elsewhereData("share.text", { ...IDS, title: "Plan", text: "Words", url: "https://a.example/" })).toEqual({ title: "Plan", text: "Words" });
    expect(elsewhereData("share.url", { ...IDS, title: "Fares", url: "https://a.example/", excerpt: "From 20" })).toEqual({ title: "Fares", url: "https://a.example/", excerpt: "From 20" });
    expect(elsewhereData("create.event", { ...IDS, title: "Review", notes: "Bring it", start: 5, end: "2026-12-28", url: "https://a.example/" })).toEqual({ title: "Review", notes: "Bring it", start: 5, end: "2026-12-28" });
    expect(elsewhereData("share.text", { text: "Words", title: null })).toEqual({ text: "Words" });
  });
  it("is nothing for another intent, a link that is no website, or what the host would refuse", () => {
    for (const intent of ["create.task", "create.note", "ask.agent", "open.url", "share.file", "task.link", "constructor"]) expect(elsewhereData(intent, { title: "T", text: "x", url: "https://a.example/", prompt: "x" })).toBeNull();
    for (const url of ["mini://open?app=x&item=y", "file:///a.txt", "javascript:alert(1)", "", 4]) expect(elsewhereData("share.url", { url })).toBeNull();
    expect(elsewhereData("share.text", { text: "  " })).toBeNull();
    expect(elsewhereData("share.text", { text: "x", title: "é".repeat(251) })).toBeNull();
    expect(elsewhereData("share.text", { text: "x", title: { a: 1 } })).toBeNull();
    expect(elsewhereData("create.event", { title: "x", start: {} })).toBeNull();
    expect(elsewhereData("create.event", { start: 5 })).toBeNull();
  });
});

const app = (id: string, name: string, intents: object[], more: object = {}) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "ui/" }, views: [{ id: "main", title: name }], intents }, ...more }) as unknown as InstalledApp;
const text = (more: object = { view: "main" }) => ({ intent: "share.text", title: "Take it", ...more });

describe("the apps there", () => {
  it("are those that are on and open a view for it, by name, and never the sending app", () => {
    const list = [
      app("notes", "Notes", [text()]), app("board", "Board", [text(), text({ action: "board.add.v1" })]), app("off", "Off", [text()], { enabled: false }),
      app("acts", "Acts", [text({ action: "acts.do.v1" })]), app("gone", "Gone", [text({ view: "other" })]), app("me", "Me", [text()]), app("none", "None", []),
      app("link", "Link", [{ intent: "share.url", title: "Keep", view: "main" }]),
    ];
    expect(handlersThere(list, "share.text", { text: "x" }, "me")).toEqual([
      { id: "board/view:main", intent: "share.text", appId: "board", appName: "Board", title: "Take it", kind: "view", view: "main", icon: "/api/v1/apps/board/icon" },
      { id: "notes/view:main", intent: "share.text", appId: "notes", appName: "Notes", title: "Take it", kind: "view", view: "main", icon: "/api/v1/apps/notes/icon" },
    ]);
  });
  it("leave out one that takes another kind of link", () => {
    const url = (schemes: string[]) => ({ intent: "share.url", title: "Keep", view: "main", schemes });
    expect(handlersThere([app("a", "A", [url(["file"])]), app("b", "B", [url(["https"])])], "share.url", { url: "https://a.example/" }, "me").map((h) => h.appId)).toEqual(["b"]);
  });
});

it("says what goes, from where, and what stays, for any app", () => {
  expect(placeWords("share.text", { title: "Plan", text: "One\nTwo\nThree\nFour" }, "Creative", "Acme")).toEqual({
    title: "Send to another project", goes: "From Creative", lines: ["Plan", "One", "Two"], stays: "What is in Acme stays in Acme.", leave: "Back",
  });
  expect(placeWords("share.url", { url: "https://a.example/" }, "Browser")).not.toHaveProperty("stays");
  const place = { context: { workspace: "w" }, kind: "project", label: { workspace: "Design", project: "Website refresh" } } as Place;
  expect([noAppThere("share.text", place), noAppThere("share.url", place), noAppThere("create.event", place)]).toEqual([
    "No app in Website refresh takes text yet.", "No app in Website refresh takes links yet.", "No app in Website refresh takes events yet.",
  ]);
});
