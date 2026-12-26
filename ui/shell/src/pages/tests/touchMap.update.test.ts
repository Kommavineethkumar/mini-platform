// "What it can touch", what an update changes (LIB-09) and the words around an install (LIB-03): pure helpers.
import { describe, expect, it } from "vitest";
import { andList, diffSentences, keepCurrentText, reachSentence, tileStatus, touchAreas, updateDiff, withDropped, type TouchLine } from "../common/touchMap";

const lines: TouchLine[] = [
  { id: "storage.kv", on: true, autoGranted: true },
  { id: "host.pty", on: true },
  { id: "net.fetch", on: true, isNew: true, change: "wider" },
  { id: "vault", on: false, isNew: true, change: "new" },
];

describe("what an update changes", () => {
  it("folds in what the installed version asked for and this one does not, and nothing without the old list", () => {
    expect(withDropped(lines)).toEqual(lines);
    const all = withDropped(lines, ["host.pty", "host.git", "host.git", "shell.sidebar"]);
    expect(all.filter((l) => l.dropped).map((l) => l.id)).toEqual(["host.git"]);
  });
  it("sorts every line into added, wider, kept or dropped, by tile name", () => {
    expect(updateDiff(withDropped(lines, ["storage.kv", "host.pty", "net.fetch", "host.git"]))).toEqual({ added: ["Vault"], wider: ["Network"], kept: ["its own storage", "Terminal"], dropped: ["Git"] });
  });
  it("says it in sentences, and says when an update asks for nothing new", () => {
    expect(diffSentences(updateDiff(lines), "1.0.0", "0.9.2")).toEqual(["1.0.0 adds Vault.", "Network reaches further than before.", "0.9.2 already asked for its own storage and Terminal."]);
    expect(diffSentences(updateDiff([{ id: "host.pty", on: true }]), "", undefined)).toEqual(["This update asks for nothing new.", "It already asked for Terminal."]);
    expect(diffSentences({ added: [], wider: ["Files", "Git"], kept: [], dropped: [] }, "2.0.0")).toEqual(["Files and Git reach further than before."]);
  });
  it("never says the installed version asked for something it did not: Bills 0.1.0 asked only for its own storage", () => {
    const next: TouchLine[] = [
      { id: "storage.kv", on: true, autoGranted: true }, { id: "notify", on: true, autoGranted: true },
      { id: "schedule", on: true, isNew: true, change: "new" }, { id: "actions.invoke", on: true, isNew: true, change: "new" },
    ];
    expect(diffSentences(updateDiff(withDropped(next, ["storage.kv"])), "0.2.0", "0.1.0")).toEqual([
      "0.2.0 adds Schedule and Other apps.", "It also uses Notifications, which every app may use.", "0.1.0 already asked for its own storage.",
    ]);
    // Notifications it did ask for before are still said to be so.
    expect(diffSentences(updateDiff(withDropped(next, ["storage.kv", "notify"])), "0.2.0", "0.1.0").at(-1)).toBe("0.1.0 already asked for its own storage and Notifications.");
  });
  it("draws a dropped line out of reach, never lit or switchable, and says why", () => {
    const tiles = touchAreas(withDropped(lines, ["host.git"])).flatMap((a) => a.tiles);
    const git = tiles.find((t) => t.id === "host.git")!;
    expect(git).toMatchObject({ state: "dim", dropped: true, asked: false, isNew: false });
    expect(tileStatus(git, "review")).toBe("Out of reach. This version no longer asks for it.");
    const net = tiles.find((t) => t.id === "net.fetch")!;
    expect(net).toMatchObject({ isNew: true, wider: true });
    expect(tileStatus(net, "review")).toContain("Reaches further in this update.");
    const vault = tiles.find((t) => t.id === "vault")!;
    expect(tileStatus(vault, "review")).toContain("New in this update.");
    // An unknown dropped id does not grow an Other area.
    expect(touchAreas(withDropped(lines, ["x.unknown"])).some((a) => a.id === "other")).toBe(false);
  });
});

describe("the words around an install", () => {
  it("lists names in plain English", () => {
    expect(andList([])).toBe("");
    expect(andList(["A"])).toBe("A");
    expect(andList(["A", "B"])).toBe("A and B");
    expect(andList(["A", "B", "C"])).toBe("A, B and C");
  });
  it("says what Keep current leaves behind", () => {
    expect(keepCurrentText("0.9.2", "1.0.0", true)).toBe("Still on 0.9.2. Nothing was installed. 1.0.0 stays in Updates until you accept it.");
    expect(keepCurrentText("0.9.2", "1.0.0", false)).toBe("Still on 0.9.2. Nothing was installed.");
    expect(keepCurrentText(undefined, "", true)).toBe("Nothing was installed. The update stays in Updates until you accept it.");
  });
  it("says what a just-installed app can reach", () => {
    expect(reachSentence(["storage.kv", "notify", "shell.sidebar", "notify"])).toBe("It can reach its own storage and notifications, and nothing else.");
    expect(reachSentence(["collab.messages", "portal.api", "actions.invoke", "host.git", "model", "vault", "web.pdf"]))
      .toBe("It can reach team messages, Portal, other apps, Git, AI models, Vault and PDFs from the web, and nothing else.");
    expect(reachSentence(["schedule", "condense", "host.process"])).toBe("It can reach schedule, text shortening or translation and programs on this computer, and nothing else.");
    expect(reachSentence([])).toBe("It reaches nothing outside itself.");
  });
});
