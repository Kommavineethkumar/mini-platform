import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { IntentHandler } from "@mini/types";
import { choiceDoing, choiceNoun, defaultKey, fileFacts, fileKind, fitting, handlerApp, intentOne, intentVerb, linkAddress, linkChoices, linkKind, intentPress, noAppWords, onlyView, opensDirectly, pickIndex, pinnedView, rememberedChoice, rememberedFor, sentPreview, summarize, withDefault } from "./intents";
import { parseAppMessage } from "./bridgeMsg";

const h = (id: string, extra: Partial<IntentHandler> = {}): IntentHandler => ({ id, intent: "open.url", appId: id.split("/")[0], appName: id, title: id, kind: "view", icon: "", ...extra });

describe("intent chooser logic", () => {
  it("filters handlers by URL scheme", () => {
    const list = [h("browser/view:main"), h("editor/view:main", { schemes: ["file"] })];
    expect(fitting(list, { url: "https://a.example" }).map((x) => x.id)).toEqual(["browser/view:main"]);
    expect(fitting(list, { url: "file:///tmp/a.rs" }).map((x) => x.id)).toEqual(["browser/view:main", "editor/view:main"]);
    expect(fitting(list, { text: "no url" }).map((x) => x.id)).toEqual(["browser/view:main"]);
  });
  it("remembers one handler per intent", () => {
    const list = [h("a/x"), h("b/y")];
    const d = withDefault({ "share.url": "a/x", junk: 3 }, "open.url", "b/y");
    expect(d).toEqual({ "share.url": "a/x", "open.url": "b/y" });
    expect(rememberedFor(d, "open.url", list)?.id).toBe("b/y");
    expect(rememberedFor(d, "share.url", [h("b/y")])).toBeUndefined(); // uninstalled since
    expect(withDefault(d, "open.url", null)).toEqual({ "share.url": "a/x" });
    expect(rememberedFor(null, "open.url", list)).toBeUndefined();
  });
  it("carries a choice over when the chosen app moved its handler to one view, and never onto an action or a guess", () => {
    const sheet = h("dev.mini.notes/view:capture", { intent: "share.url" });
    const agent = h("dev.mini.agent/view:panel", { intent: "share.url" });
    const old = { "share.url": "dev.mini.notes/notes.create.v1" };
    expect(rememberedFor(old, "share.url", [agent, sheet])?.id).toBe("dev.mini.notes/view:capture");
    expect(rememberedChoice(old, "share.url", { url: "https://a.example/" }, [agent, sheet])?.id).toBe("dev.mini.notes/view:capture");
    // A silent action is never chosen for the person on the strength of an older choice.
    expect(rememberedFor({ "share.url": "dev.mini.notes/view:capture" }, "share.url", [agent, h("dev.mini.notes/notes.create.v1", { kind: "action" })])).toBeUndefined();
    // Two handlers of that app: which one is a guess, so Mini asks.
    expect(rememberedFor(old, "share.url", [agent, sheet, h("dev.mini.notes/view:main", { intent: "share.url" })])).toBeUndefined();
    // The app is gone: nothing else is chosen.
    expect(rememberedFor(old, "share.url", [agent])).toBeUndefined();
  });
  it("a handler the sender named is used at once only when it opens a view", () => {
    expect(pinnedView([h("dev.mini.notes/view:capture", { intent: "share.text" })])).toBe(true);
    expect(pinnedView([h("dev.mini.notes/notes.create.v1", { intent: "create.note", kind: "action" })])).toBe(false);
    expect(pinnedView([])).toBe(false);
    expect(pinnedView([h("a/view:x"), h("b/view:y")])).toBe(false);
  });
  it("names a file link whose name has a bare percent sign", () => {
    expect(summarize("open.url", { url: "file:///tmp/100% done.txt" })).toBe("/tmp/100% done.txt");
    expect(summarize("open.url", { url: "file:///tmp/a%20b.txt" })).toBe("/tmp/a b.txt");
  });

  it("summarizes what is sent", () => {
    expect(summarize("share.url", { url: "https://example.com/a", title: "A page" })).toBe("A page · example.com");
    expect(summarize("share.url", { url: "https://example.com/a", title: "example.com" })).toBe("example.com");
    expect(summarize("share.url", { url: "https://example.com/a", title: "T".repeat(200) })).toMatch(/^T+… · example\.com$/); // the site stays
    expect(summarize("open.url", { url: "file:///tmp/my%20file.rs" })).toBe("/tmp/my file.rs");
    expect(summarize("ask.agent", { prompt: "Why\n does   it fail?" })).toBe("Why does it fail?");
    expect(summarize("create.note", { text: "x".repeat(200) }).length).toBe(90);
  });
  it("gives the whole address of a web link being opened, and of nothing else", () => {
    expect(linkAddress("open.url", { url: "https://Example.com/a?note=my%20secret" })).toBe("https://example.com/a?note=my%20secret");
    expect(linkAddress("open.url", { url: "file:///tmp/a.rs" })).toBeNull();
    expect(linkAddress("open.url", { url: "https://" })).toBeNull();
    expect(linkAddress("share.url", { url: "https://example.com/a" })).toBeNull();
  });
  it("reads ⌘1–9", () => {
    expect(pickIndex({ key: "1", metaKey: true })).toBe(0);
    expect(pickIndex({ key: "9", ctrlKey: true })).toBe(8);
    expect(pickIndex({ key: "1" })).toBeNull();
    expect(pickIndex({ key: "0", metaKey: true })).toBeNull();
    expect(pickIndex({ key: "2", metaKey: true, altKey: true })).toBeNull();
  });
  it("validates intent.send from frames", () => {
    const win = {};
    const parse = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win);
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "share.url", data: { url: "https://a" } })).toEqual({ type: "intent.send", id: "a1", intent: "share.url", data: { url: "https://a" }, choose: false });
    expect(parse({ mini: 1, type: "intent.send", intent: "share.url", data: {} })).toBeNull(); // needs an id
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "Share URL", data: {} })).toBeNull();
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "share.url", data: "x" })).toBeNull();
    expect(parse({ mini: 1, type: "intent.send", id: "a1", intent: "share.text", data: { text: "x".repeat(3 * 1024 * 1024 + 1) } })).toBeNull();
  });
});

describe("links from other apps (flow BRW-24)", () => {
  it("knows the kind of a link by its scheme", () => {
    expect(linkKind("https://a.example/x")).toBe("web");
    expect(linkKind("HTTP://a.example")).toBe("web");
    expect(linkKind("mailto:a@b.example")).toBe("mail");
    expect(linkKind("file:///tmp/a.md")).toBe("file");
    expect(linkKind("ftp://a.example")).toBeNull();
    expect(linkKind(undefined)).toBeNull();
  });
  it("remembers a link choice per kind, and other intents per intent", () => {
    expect(defaultKey("open.url", { url: "https://a.example" })).toBe("open.url:web");
    expect(defaultKey("open.url", { url: "file:///a" })).toBe("open.url:file");
    expect(defaultKey("open.url", { url: "gopher://a" })).toBe("open.url");
    expect(defaultKey("share.url", { url: "https://a.example" })).toBe("share.url");
    expect(choiceNoun("open.url", { url: "https://a.example" })).toBe("web links");
    expect(choiceNoun("share.url", { url: "https://a.example" })).toBe("links");
    expect(choiceNoun("recipe.run", { kind: "file" })).toBe("recipes");
    expect(intentVerb("recipe.run")).toBe("Run a recipe on this");
    expect(choiceNoun("builder.suggest", {})).toBe("changes to apps");
    expect(intentVerb("task.link")).toBe("Add to a task");
    expect(noAppWords("task.link", {})).toBe("No app here keeps links on tasks yet. Get one in the Library.");
  });
  it("uses the kind's choice first, then a choice made for every link before kinds", () => {
    const list = [h("dev.mini.browser/view:main"), h("dev.mini.preview/view:main")];
    const web = { url: "https://a.example" };
    expect(rememberedChoice({ "open.url:web": "dev.mini.preview/view:main", "open.url": "dev.mini.browser/view:main" }, "open.url", web, list)?.id).toBe("dev.mini.preview/view:main");
    expect(rememberedChoice({ "open.url": "dev.mini.browser/view:main" }, "open.url", web, list)?.id).toBe("dev.mini.browser/view:main");
    expect(rememberedChoice({ "open.url:file": "dev.mini.preview/view:main" }, "open.url", web, list)).toBeUndefined();
    expect(rememberedChoice({ "share.url": "dev.mini.browser/view:main" }, "share.url", web, list)?.id).toBe("dev.mini.browser/view:main");
  });
  it("opens a link directly when only one app can open it", () => {
    expect(opensDirectly("open.url", [h("dev.mini.browser/view:main")])).toBe(true);
    expect(opensDirectly("open.url", [h("a/x"), h("b/y")])).toBe(false);
    expect(opensDirectly("share.url", [h("a/x")])).toBe(false);
    // A link for a task only asks which task: with one app for it there is nothing to choose first.
    expect(opensDirectly("task.link", [h("a/view:main")])).toBe(true);
    expect(opensDirectly("task.link", [h("a/x", { kind: "action" })])).toBe(false);
    expect(opensDirectly("task.link", [h("a/view:main"), h("b/view:main")])).toBe(false);
  });
  it("lists the remembered link choices for Settings, kinds first", () => {
    expect(handlerApp("dev.mini.browser/view:main")).toBe("dev.mini.browser");
    expect(linkChoices({ "open.url": "x/view:main", "open.url:file": "dev.mini.editor/view:main", "open.url:web": "dev.mini.browser/view:main", "share.url": "n/a", "open.url:mail": 3 }))
      .toEqual([
        { key: "open.url:web", kind: "web", noun: "web links", handlerId: "dev.mini.browser/view:main", appId: "dev.mini.browser" },
        { key: "open.url:file", kind: "file", noun: "file links", handlerId: "dev.mini.editor/view:main", appId: "dev.mini.editor" },
        { key: "open.url", kind: null, noun: "every other link", handlerId: "x/view:main", appId: "x" },
      ]);
    expect(linkChoices(null)).toEqual([]);
    expect(linkChoices([])).toEqual([]);
  });
});

describe("files, folders and terminals from other apps", () => {
  it("tells the kind of a file by its type, else by the ending of its name", () => {
    const kind = (path: string, mime?: string) => fileKind({ path, ...(mime ? { mime } : {}) });
    expect([kind("/w/a.pdf"), kind("/w/download", "application/pdf")]).toEqual(["pdf", "pdf"]);
    expect([kind("/w/a.rs"), kind("/w/Makefile"), kind("C:\\w\\a.ts"), kind("/w/x", "text/plain"), kind("/w/x", "application/json"), kind("/w/x", "application/x-sh")]).toEqual(Array(6).fill("text"));
    expect([kind("/w/a.PNG"), kind("/w/a.mp4"), kind("/w/a.zip"), kind("/w/a", "application/zip")]).toEqual(["picture", "media", "other", "other"]);
    // The type wins over the ending, and a type that says nothing does not.
    expect([kind("/w/a.ts", "video/mp4"), kind("/w/a.ts", "application/octet-stream")]).toEqual(["media", "text"]);
  });
  it("counts a CSV among spreadsheets, so an app chosen for code is not chosen for it", () => {
    const kinds = [{ path: "/w/a.csv", mime: "text/csv" }, { path: "/w/a.csv" }, { path: "/w/A.TSV", mime: "text/plain" }, { path: "/w/a.xlsx" }, { path: "/w/a", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }].map(fileKind);
    expect(kinds).toEqual(Array(5).fill("table"));
    expect([choiceNoun("open.file", { path: "/w/a.csv" }), defaultKey("open.file", { path: "/w/a.csv" })]).toEqual(["spreadsheets", "open.file:table"]);
    expect(rememberedChoice({ "open.file:text": "editor/view:main" }, "open.file", { path: "/w/a.csv" }, [h("editor/view:main", { intent: "open.file" })])).toBeUndefined();
  });
  it("remembers the app for one kind of file only, and an older choice for all files still counts", () => {
    const reader = h("reader/view:main", { intent: "open.file" }), editor = h("editor/view:main", { intent: "open.file" });
    const pdf = { path: "/w/a.pdf" }, code = { path: "/w/a.ts" };
    const d = withDefault({}, defaultKey("open.file", pdf), reader.id);
    expect(d).toEqual({ "open.file:pdf": "reader/view:main" });
    expect(rememberedChoice(d, "open.file", pdf, [editor, reader])?.id).toBe("reader/view:main");
    expect(rememberedChoice(d, "open.file", code, [editor, reader])).toBeUndefined();
    expect(rememberedChoice({ "open.file": editor.id }, "open.file", code, [editor, reader])?.id).toBe("editor/view:main");
    expect([choiceNoun("open.file", pdf), choiceNoun("open.file", code)]).toEqual(["PDFs", "text and code files"]);
    expect(linkChoices(d)).toEqual([]); // the Settings card is about links
  });
  it("opens at once with one app that shows it, and never an action", () => {
    for (const intent of ["open.file", "open.table", "show.file", "open.terminal", "show.changes", "open.places", "find.text", "open.links", "pick.dates", "create.bill", "create.countdown", "create.belonging", "pick.booking"]) {
      expect(opensDirectly(intent, [h("a/view:main")])).toBe(true);
      expect(opensDirectly(intent, [h("a/view:main"), h("b/view:main")])).toBe(false);
      expect(opensDirectly(intent, [h("a/do.v1", { kind: "action" })])).toBe(false);
    }
    expect(opensDirectly("share.file", [h("a/view:main")])).toBe(false);
  });
  it("tells the host the file's path, name and type, and never what is in it", () => {
    expect(fileFacts("open.file", { path: "/w/a.ts", mime: "text/plain", page: { line: 2 } })).toEqual({ path: "/w/a.ts", mime: "text/plain" });
    expect(fileFacts("share.file", { name: "a.txt", mime: "text/plain", base64: "aGk=" })).toEqual({ name: "a.txt", mime: "text/plain" });
    expect(fileFacts("open.url", { path: "/w/a.ts" })).toEqual({});
  });
  it("says what is sent in a person's words", () => {
    expect(summarize("open.file", { path: `${WORKSPACE}/src/a.ts` })).toBe("src/a.ts");
    expect(summarize("show.file", { path: WORKSPACE })).toBe("Workspace folder");
    expect(summarize("open.file", { path: `/w/${"deep/".repeat(40)}name.ts` })).toMatch(/^….{80,89}$/);
    expect(summarize("open.file", { path: `/w/${"deep/".repeat(40)}name.ts` })).toMatch(/name\.ts$/); // the name stays
    expect(summarize("open.terminal", { cwd: `${WORKSPACE}/web`, command: "npm test" })).toBe("npm test · web");
    expect(summarize("show.changes", { paths: [`${WORKSPACE}/src/a.ts`] })).toBe("src/a.ts");
    expect(summarize("open.links", { title: "Trip plan", links: [{}, {}] })).toBe("Trip plan · 2 links");
    expect(summarize("open.links", { links: "x" })).toBe("0 links");
    expect(noAppWords("open.links", {})).toBe("No app here opens links together yet. Get one in the Library.");
    expect(summarize("show.changes", { paths: ["/w/a.ts", "/w/b.ts", 3] })).toBe("2 files");
    expect(summarize("show.changes", {})).toBe("Everything changed since your last commit");
    expect(noAppWords("show.changes", {})).toBe("No app here shows what changed in your files yet. Get one in the Library.");
    for (const [intent, words] of [["show.note", "notes"], ["show.task", "tasks"], ["show.event", "events"]] as const) {
      expect(noAppWords(intent, { id: "x" })).toBe(`No app here opens ${words} yet. Get one in the Library.`);
      expect(intentVerb(intent)).toBe("Open in");
    }
    expect(noAppWords("open.places", { text: "a.ts:1" })).toBe("No app here opens the places a text names yet. Get one in the Library.");
    expect(noAppWords("find.text", { text: "price" })).toBe("No app here finds text in your files yet. Get one in the Library.");
    expect(summarize("find.text", { text: "price" })).toBe("price");
    expect(intentPress("find.text")).toBe("Find");
    expect(noAppWords("commit.message", { text: "Fix" })).toBe("No app here takes commit messages yet. Get one in the Library.");
    expect(noAppWords("open.file", { path: "/w/a.ts" })).toBe("No app here opens text and code files yet. Get one in the Library.");
    expect(noAppWords("show.file", {})).toBe("No app here shows files in their folder yet. Get one in the Library.");
    expect(noAppWords("open.terminal", {})).toBe("No app here opens a terminal yet. Get one in the Library.");
    expect(noAppWords("share.text", {})).toBe("No app here takes text yet. Get one in the Library.");
  });
});

describe("an intent in words", () => {
  const apps = join(__dirname, "../../../../apps");
  const handled = readdirSync(apps).map((d) => join(apps, d, "manifest.json")).filter(existsSync)
    .flatMap((f) => ((JSON.parse(readFileSync(f, "utf8")) as { intents?: { intent: string }[] | null }).intents ?? []).map((i) => i.intent));
  /** The standard ones of CONTRACT § 3.8, whether or not an app of Mini's takes them. */
  const known = [...new Set([...handled, "share.text", "share.url", "share.file", "open.url", "open.file", "show.file", "open.terminal", "show.changes", "create.note", "create.task", "ask.agent"])];

  it("every intent Mini's own apps take has words of its own", () => {
    expect(handled).toContain("focus.start");
    for (const i of known) {
      const said = [intentVerb(i), choiceNoun(i, {}), choiceDoing(i, {}), intentOne(i)];
      expect(said, i).not.toContain("this kind of request");
      expect(said, i).not.toContain("something");
      for (const w of said) expect(w, i).not.toMatch(/[a-z]\.[a-z]/);
    }
    expect(choiceDoing("focus.start", {})).toBe("starting a focus block");
    expect(choiceDoing("create.task", {})).toBe("adding a task");
  });
  it("one an app made up is this kind of request", () => {
    for (const i of ["acme.zap", "toString", "constructor"]) expect([intentVerb(i), choiceNoun(i, {}), choiceDoing(i, {})]).toEqual(["Send to…", "this kind of request", "this kind of request"]);
  });
  it("only one of Mini's own views is no choice", () => {
    expect(onlyView([h("dev.mini.agent/view:panel")])).toBe(true);
    expect(onlyView([h("dev.mini.focus/focus.session.start.v1", { kind: "action" })])).toBe(false);
    expect(onlyView([h("com.acme.x/view:main")])).toBe(false);
    expect(onlyView([h("dev.mini.agent/view:panel"), h("dev.mini.notes/view:capture")])).toBe(false);
    expect(onlyView([])).toBe(false);
  });
});

describe("a picture on its way (share.file)", () => {
  it("is shown as itself, with its name and the site it is from, and only when it is one", () => {
    const data = { name: "Harbour.jpg", mime: "image/jpeg", base64: "/9j/AAAA", title: "Harbour at dawn" };
    expect(sentPreview("share.file", data)).toEqual({ title: "Harbour at dawn", picture: "data:image/jpeg;base64,/9j/AAAA" });
    expect(sentPreview("share.file", { ...data, url: "https://port.example/guide" }).also).toBe("From port.example");
    for (const bad of [{ mime: "image/svg+xml" }, { mime: "text/vcard" }, { base64: '"onerror="x' }]) expect(sentPreview("share.file", { ...data, ...bad })).toEqual({ title: "Harbour.jpg" });
  });
});
