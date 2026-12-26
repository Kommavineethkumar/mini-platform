// @vitest-environment node
// Piles of made-up files as people have them: loose ones, folders, and the ZIPs that Google, Notion, Obsidian and Loop hand out.
import { describe, expect, it } from "vitest";
import type { BroughtFile } from "./drop";
import { type Look, LOOK_LIMITS, lookAt, type Thing } from "./look";
import { CHATS_TOGETHER } from "./kinds";
import { zipFile } from "./zip";

const file = (path: string, data: BlobPart = ""): BroughtFile => ({ file: new File([data], path.replace(/^.*\//, "")), path });
const zip = async (name: string, files: Record<string, string>): Promise<BroughtFile> => file(name, await zipFile(Object.entries(files)));
const says = (l: Look): string[] => l.things.map((t) => `${t.from}: ${t.kind.what}${t.kind.amount ? `, ${t.kind.amount}` : ""} -> ${t.kind.to.join("/") || "nobody"}`);
const given = async (t: Thing | undefined): Promise<string[]> => (t ? (await t.files(t.kind.to[0] ?? "files")).map((f) => f.path) : []);

const ICS = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n", VCF = "BEGIN:VCARD\r\nFN:Ann\r\nEND:VCARD\r\n";
const KEEP = JSON.stringify({ textContent: "Milk", title: "", isTrashed: false, userEditedTimestampUsec: 1 });
const TASKS = JSON.stringify({ kind: "tasks#taskLists", items: [{ title: "Home", items: [{ title: "a", status: "needsAction" }] }] });

describe("highlights in a ZIP", () => {
  it("are unpacked for Notes, which reads a ZIP as notes", async () => {
    const l = await lookAt([await zip("kindle.zip", { "documents/My Clippings.txt": "Dune (Lee, Ann)\n- Your Highlight on page 1 | Added on x\n\nWords\n==========\n" })]);
    expect(says(l)).toEqual(["kindle.zip: Highlights from Kindle, 1 entry -> notes"]);
    expect(await given(l.things[0])).toEqual(["documents/My Clippings.txt"]);
  });
});
describe("loose files and folders", () => {
  it("gives each file its line, and one line to files that belong together", async () => {
    const l = await lookAt([file("a.md", "# A"), file("b.md", "# B"), file("cal.ics", ICS), file("board.json", '{"cards":[{}],"lists":[]}'), file("paper.pdf", "%PDF-1.7"), file("x.bin", new Uint8Array([0, 1]))]);
    expect(says(l)).toEqual(["2 files: Notes in Markdown, 2 notes -> notes/cookbook", "cal.ics: Calendar, 1 event -> schedule/trips", "board.json: Trello board, 1 card -> board", "paper.pdf: PDF -> reader/files", "x.bin: Other files -> files"]);
    expect(await given(l.things[0])).toEqual(["a.md", "b.md"]);
  });
  it("keeps a folder's name, and takes its pictures along with the notes", async () => {
    const l = await lookAt([file("Vault/a.md"), file("Vault/sub/b.md"), file("Vault/pic.png"), file("Vault/.obsidian/app.json", "{}"), file("Other/c.txt", "words")]);
    expect(says(l)).toEqual(["Vault: Notes in Markdown, 2 notes -> notes/cookbook", "c.txt: Text -> notes/files"]);
    expect(await given(l.things[0])).toEqual(["Vault/a.md", "Vault/sub/b.md", "Vault/pic.png"]);
  });
  it("looks at so many files and says what stayed out", async () => {
    const l = await lookAt(Array.from({ length: LOOK_LIMITS.files + 2 }, (_, i) => file(`n/${i}.md`)));
    expect(l.things).toHaveLength(1);
    expect(l.left[0]?.name).toBe("2 more files");
  });
  it("Loop's two files are one thing", async () => {
    const l = await lookAt([file("Loop/Habits.csv", "Position,Name,Question,Description,NumRepetitions,Interval,Color\n001,Read,,,1,1,#fff\n"), file("Loop/Checkmarks.csv", "Date,Read\n2026-01-01,2\n")]);
    expect(says(l)).toEqual(["Loop: Habits from Loop, 1 habit -> habits"]);
  });
  it("stops when the person chose something else", async () => {
    expect(await lookAt([file("a.md"), file("b.md")], { stopped: () => true })).toEqual({ things: [], left: [] });
  });
});

describe("ZIP files", () => {
  it("lists each kind in a Google Takeout, once", async () => {
    const l = await lookAt([await zip("takeout-1.zip", {
      "Takeout/archive_browser.html": "<html></html>", "Takeout/Keep/a.json": KEEP, "Takeout/Keep/a.html": "<html>Milk</html>", "Takeout/Keep/b.json": KEEP, "Takeout/Keep/b.html": "<html></html>", "Takeout/Keep/Labels.txt": "Home",
      "Takeout/Tasks/Tasks.json": TASKS, "Takeout/Calendar/Home.ics": ICS, "Takeout/Calendar/Work.ics": ICS,
      "Takeout/Contacts/All Contacts/All Contacts.vcf": VCF + VCF, "Takeout/Contacts/Friends/Friends.vcf": VCF, "Takeout/Chrome/Bookmarks.html": "<!DOCTYPE NETSCAPE-Bookmark-file-1><A HREF=\"https://a.example\">a</A>", "Takeout/Mail/All.mbox": "From x\n\u0000",
    })]);
    expect(says(l)).toEqual([
      "takeout-1.zip: Google Keep notes, 2 notes -> notes", "takeout-1.zip: Google Tasks, 1 task -> board", "takeout-1.zip: Google Calendar, 2 calendars -> schedule/trips",
      "takeout-1.zip: Google Contacts, 2 people -> people/contacts", "takeout-1.zip: Chrome bookmarks, 1 bookmark -> browser", "takeout-1.zip: Other files -> files",
    ]);
    // Each app gets its own part, unpacked, and nothing else.
    expect(await given(l.things[1])).toEqual(["Takeout/Tasks/Tasks.json"]);
    const [tasks] = await (l.things[1] as Thing).files("board");
    expect(await tasks?.file.text()).toBe(TASKS);
    expect(await given(l.things[0])).toEqual(["Takeout/Keep/a.json", "Takeout/Keep/b.json"]);
  });
  it("hands a ZIP over as it is where the app opens it itself", async () => {
    const l = await lookAt([await zip("cals.zip", { "a.ics": ICS, "b.ics": ICS })]);
    expect(says(l)).toEqual(["cals.zip: Calendar, 2 calendars -> schedule/trips"]);
    expect(await given(l.things[0])).toEqual(["cals.zip"]);
    // Trips reads calendar files and no ZIP.
    expect((await (l.things[0] as Thing).files("trips")).map((f) => f.path)).toEqual(["a.ics", "b.ics"]);
  });
  it("knows Notion, Obsidian, Loop and Paprika by what lies in the ZIP", async () => {
    const id = "0123456789abcdef0123456789abcdef";
    const l = await lookAt([
      await zip("Export-1.zip", { [`Plan ${id}.md`]: "# Plan", [`Plan ${id}/Tasks ${id}.csv`]: "Name\nA" }), await zip("vault.zip", { "V/.obsidian/app.json": "{}", "V/a.md": "a", "V/b.md": "b" }),
      await zip("Loop.zip", { "Habits.csv": "Position,Name,Question,Description,NumRepetitions,Interval,Color\n001,Read,,,1,1,#fff\n", "Checkmarks.csv": "Date,Read\n", "001 Read/Checkmarks.csv": "" }),
      await zip("My Recipes.paprikarecipes", { "Soup.paprikarecipe": "x", "Stew.paprikarecipe": "y" }), await zip("budget.xlsx", { "xl/workbook.xml": "<x/>" }), await zip("letter.docx", { "word/document.xml": "<x/>" }), await zip("book.epub", { "mimetype": "x", "a.html": "<html>" }),
    ]);
    expect(says(l)).toEqual([
      "Export-1.zip: Notion export, 1 page -> notes", "vault.zip: Obsidian notes, 2 notes -> notes", "Loop.zip: Habits from Loop, 1 habit -> habits", "My Recipes.paprikarecipes: Recipes from Paprika, 2 recipes -> cookbook",
      "budget.xlsx: Spreadsheet -> files", "letter.docx: Word document -> files", "book.epub: Other files -> files",
    ]);
  });
  it("goes by the table in a spreadsheet, and sends it only to an app that reads one", async () => {
    const sheet = (name: string, rows: string[][]) => zip(name, {
      "xl/workbook.xml": '<workbook xmlns:r="r"><sheets><sheet name="A" r:id="a"/></sheets></workbook>', "xl/_rels/workbook.xml.rels": '<R><Relationship Id="a" Target="worksheets/sheet1.xml"/></R>',
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows.map((r) => `<row>${r.map((c) => `<c t="str"><v>${c}</v></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`,
    });
    const l = await lookAt([
      await sheet("bank.xlsx", [["Date", "Description", "Amount"], ["2026-12-03", "Shop", "-1"]]), await sheet("plan.xlsx", [["Alpha", "Beta"], ["1", "2"]]),
      await sheet("logins.xlsx", [["url", "username", "password"], ["a.example", "ann", "hunter2"]]), file("old.xls", "Date\tDescription\tAmount\n2026-12-03\tShop\t-1\n"), file("older.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0])),
    ]);
    expect(says(l)).toEqual([
      "bank.xlsx: Bank or card statement, 1 row -> spending/bills", "plan.xlsx: Spreadsheet, 1 row -> board/belongings/flashcards/files", "logins.xlsx: Saved passwords -> nobody", "old.xls: Bank or card statement, 1 row -> spending/bills", "older.xls: Spreadsheet -> files",
    ]);
    expect(JSON.stringify(l)).not.toContain("hunter2");
    expect(await given(l.things[0])).toEqual(["bank.xlsx"]);
  });
  it("names a damaged ZIP and goes on with the rest", async () => {
    const l = await lookAt([file("bad.zip", "PK not really"), file("a.md", "# A")]);
    expect(says(l)).toEqual(["a.md: Notes in Markdown -> notes/cookbook"]);
    expect(l.left).toEqual([{ name: "bad.zip", why: "This file is damaged, so it could not be opened." }]);
  });
  it("refuses a ZIP that is too large before it reads it", async () => {
    const big = { name: "big.zip", size: LOOK_LIMITS.zip + 1, slice: () => new Blob([]), arrayBuffer: () => { throw new Error("read"); } } as unknown as File;
    const l = await lookAt([{ file: big, path: "big.zip" }]);
    expect(l.left[0]?.why).toContain("larger than 300 MB");
  });
});

describe("chats from ChatGPT, Claude and Mini", () => {
  const GPT = [{ title: "Soup", create_time: 1, mapping: { a: { message: null } }, current_node: "a" }, { title: "Bread", mapping: {}, current_node: "b" }];
  const CLAUDE = [{ uuid: "u", name: "Plan", account: { uuid: "x" }, chat_messages: [{ sender: "human", text: "[{\"mapping\": {}}]" }] }];
  const MINI = [{ mini: 1, uuid: "u", name: "Plan", chat_messages: [] }];
  it("knows each ZIP by the chats in it, and hands it over as it is", async () => {
    const l = await lookAt([
      await zip("chatgpt.zip", { "chat.html": "<html>", "user.json": "{}", "conversations.json": JSON.stringify(GPT), "file-1.png": "x" }),
      await zip("long.zip", { "conversations-000.json": JSON.stringify(GPT), "conversations-001.json": JSON.stringify(GPT) }),
      await zip("claude.zip", { "users.json": "[]", "projects.json": "[]", "conversations.json": JSON.stringify(CLAUDE) }), await zip("Mini chats.zip", { "2026-12-01 Plan.md": "# Plan", "conversations.json": JSON.stringify(MINI, null, 1) }),
      file("conversations.json", JSON.stringify(CLAUDE)),
    ]);
    expect(says(l)).toEqual(["chatgpt.zip: Chats from ChatGPT, 2 chats -> agent", "long.zip: Chats from ChatGPT -> agent", "claude.zip: Chats from Claude, 1 chat -> agent", "Mini chats.zip: Chats from Mini, 1 chat -> agent", "conversations.json: Chats from Claude, 1 chat -> agent"]);
    expect(await given(l.things[0])).toEqual(["chatgpt.zip"]);
  });
  it("a file of that name that holds no chats is what it is, and one far inside a pile of notes does not speak for it", async () => {
    const l = await lookAt([await zip("a.zip", { "conversations.json": JSON.stringify([{ title: "Call", status: "open" }]) }), await zip("b.zip", { "n/a.md": "# A", "n/x/y/conversations.json": JSON.stringify(GPT) })]);
    expect(l.things.map((t) => t.kind.together === CHATS_TOGETHER ? "chats" : t.kind.what)).toEqual(["Task list", "Notes in Markdown", "chats"]);
  });
  it("an unpacked export is its chats: the page and the lists beside them are left out", async () => {
    const l = await lookAt([file("Export/conversations-000.json", JSON.stringify(GPT)), file("Export/conversations-001.json", JSON.stringify(GPT)), file("Export/chat.html", "<html>"), file("Export/user.json", "{}"), file("Export/todo.md", "# T")]);
    expect(says(l)).toEqual(["Export: Chats from ChatGPT, 2 files -> agent", "todo.md: Notes in Markdown -> notes/cookbook"]);
    expect(await given(l.things[0])).toEqual(["Export/conversations-000.json", "Export/conversations-001.json"]);
  });
  // Pictures make such an export gigabytes long. Nothing but its list and the beginning of the chats may be read.
  const huge = (bytes: Uint8Array<ArrayBuffer>, size: number): File => {
    const blob = new Blob([bytes]), pad = size - bytes.length;
    return { name: "chatgpt.zip", size, slice: (a = 0, b = size) => new Blob([new Uint8Array(Math.max(0, Math.min(pad, b) - a)), blob.slice(Math.max(0, a - pad), Math.max(0, b - pad))]), arrayBuffer: () => { throw new Error("read whole"); } } as unknown as File;
  };
  const shifted = (size: number): File => {
    // The directory says where things are counted from the start of the file, so everything moves by what is put before it.
    const bytes = zipFile([["conversations.json", JSON.stringify(GPT)]]), v = new DataView(bytes.buffer), pad = size - bytes.length, end = bytes.length - 22, dir = v.getUint32(end + 16, true);
    v.setUint32(end + 16, dir + pad, true);
    v.setUint32(dir + 42, pad, true);
    return huge(bytes, size);
  };
  it("looks into one over the limit for other ZIPs without reading it whole", async () => {
    const big = shifted(LOOK_LIMITS.zip * 2), l = await lookAt([{ file: big, path: "chatgpt.zip" }]);
    expect(says(l)).toEqual(["chatgpt.zip: Chats from ChatGPT, 2 chats -> agent"]);
    expect((await (l.things[0] as Thing).files("agent"))[0]?.file).toBe(big);
  });
  it("says where to choose one that is too large to hand over", async () => {
    const l = await lookAt([{ file: shifted(LOOK_LIMITS.handed + 1), path: "chatgpt.zip" }]);
    expect(says(l)).toEqual(["chatgpt.zip: Chats from ChatGPT -> nobody"]);
    expect(l.things[0]?.kind.note).toContain("Import or export chats");
  });
  it("tells a long list from its beginning", async () => {
    const long = (one: unknown) => { const text = JSON.stringify([one]); const f = new File([text], "conversations.json"); Object.defineProperty(f, "size", { value: LOOK_LIMITS.whole + 1 }); return { file: f, path: f.name }; };
    for (const [one, what] of [[GPT[0], "ChatGPT"], [CLAUDE[0], "Claude"], [MINI[0], "Mini"]] as const) expect(says(await lookAt([long(one)]))).toEqual([`conversations.json: Chats from ${what} -> agent`]);
  });
});
