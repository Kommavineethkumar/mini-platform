// Made-up files that look like what each tool exports (names, folders and fields from memory of those exports), for the import tests.
import { zipFile, type ZipItem } from "@mini/bring/zip";
import type { BroughtFile } from "@mini/bring/drop";

const enc = new TextEncoder();
export const file = (path: string, body: string | Uint8Array<ArrayBuffer>, lastModified = Date.UTC(2025, 2, 4)): BroughtFile =>
  ({ path, file: new File([typeof body === "string" ? enc.encode(body) : body], path.split("/").pop() ?? path, { lastModified }) });
export const zip = (name: string, items: readonly ZipItem[]): BroughtFile => file(name, zipFile(items));

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const OBSIDIAN: ZipItem[] = [
  ["Vault/.obsidian/app.json", "{}"],
  ["Vault/Garden plan.md", "---\ntags: [garden, 2026/spring]\naliases:\n  - Plot\ncreated: 2025-03-01\nstatus: draft\n---\nBeds along the fence. See [[Seeds]] and [[Projects/Kitchen refit#Tiles|the tiles]].\n\n![[bed layout.png]]\n![[Seeds]]\n`[[not a link]]`\n"],
  ["Vault/Seeds.md", "# What to sow\n\n- [ ] Beans\n- [x] Peas #garden\n"],
  ["Vault/Projects/Kitchen refit.md", "Paint first. [Quote](../files/quote.pdf) and [the plan](../Garden%20plan.md), [shop](https://example.com/shop).\n\n## Tiles\n\nGreen."],
  ["Vault/bed layout.png", PNG],
  ["Vault/files/quote.pdf", "%PDF"],
];

const ID = (n: number): string => n.toString(16).padStart(32, "a");
export const NOTION: ZipItem[] = [
  [`Export-1/Home ${ID(1)}.md`, `# Home\n\nWelcome. [Trips](Home%20${ID(1)}/Trips%20${ID(2)}.md) and [Reading list](Home%20${ID(1)}/Reading%20list%20${ID(3)}.csv)\n\n<aside>\n💡 Remember\n\n</aside>\n`],
  [`Export-1/Home ${ID(1)}/Trips ${ID(2)}.md`, `# Trips: the long title that Notion cuts in the name\n\nCreated: August 16, 2025 3:22 PM\nTags: travel\n\n![Untitled](Trips%20${ID(2)}/Untitled.png)\n`],
  [`Export-1/Home ${ID(1)}/Trips ${ID(2)}/Untitled.png`, PNG],
  [`Export-1/Home ${ID(1)}/Reading list ${ID(3)}.csv`, "Name,Status\nDune,Read\n"],
  [`Export-1/Home ${ID(1)}/Reading list ${ID(3)}_all.csv`, "\ufeffName,Status\nDune,Read\n\"Emma | notes\",=1+1\n"],
  [`Export-1/Home ${ID(1)}/Reading list ${ID(3)}/Dune ${ID(4)}.md`, "# Dune\n\nStatus: Read\n\nSand."],
];

export const enex = (notes: string, head = '<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">'): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n${head}\n<en-export export-date="20260110T101010Z" application="Evernote" version="10.100.1">\n${notes}\n</en-export>`;
export const enml = (inner: string): string => `<content><![CDATA[<?xml version="1.0" encoding="UTF-8" standalone="no"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd"><en-note>${inner}</en-note>]]></content>`;
export const EVERNOTE = enex([
  `<note><title>Shopping &amp; errands</title><created>20250102T030405Z</created><updated>20250203T040506Z</updated><tag>home</tag><tag>To Do</tag><note-attributes><author>Sam</author><source-url>https://example.com/list</source-url><reminder-time>20260101T090000Z</reminder-time></note-attributes>${enml('<div><en-todo checked="false"/>Milk&nbsp;and bread</div><div><en-todo checked="true"/>Stamps</div><div><br/></div><h2>Later</h2><ul style="--en-todo:true;"><li style="--en-checked:true;"><div>Call <b>Ada</b></div></li><li style="--en-checked:false;"><div>Post</div></li></ul><en-media type="image/jpeg" hash="abc"/><en-media type="application/pdf" hash="def"/>')}<resource><data encoding="base64">AAAA
</data><mime>image/jpeg</mime><recognition><![CDATA[<?xml version="1.0"?><!DOCTYPE recoIndex><recoIndex></note></recoIndex>]]></recognition></resource></note>`,
  `<note><title>Locked</title><created>20250102T030405Z</created>${enml('<div>Safe: <en-crypt cipher="AES">zzzz</en-crypt></div><script>alert(1)</script><a href="javascript:alert(1)">press</a>')}</note>`,
].join("\n"));

const keep = (v: Record<string, unknown>): string => JSON.stringify({ color: "DEFAULT", isTrashed: false, isPinned: false, isArchived: false, userEditedTimestampUsec: 1740000000000000, createdTimestampUsec: 1730000000000000, ...v });
export const KEEP: ZipItem[] = [
  ["Takeout/archive_browser.html", "<html><body>Archive</body></html>"],
  ["Takeout/Keep/Labels.txt", "home\nIdeas"],
  ["Takeout/Keep/Gift ideas.json", keep({ title: "Gift ideas", textContent: "A kite\nA book", isPinned: true, labels: [{ name: "home" }, { name: "Ideas" }] })],
  ["Takeout/Keep/Gift ideas.html", "<html><body>Gift ideas</body></html>"],
  ["Takeout/Keep/2025-01-01T10_00_00.000Z.json", keep({ title: "", listContent: [{ text: "Milk", isChecked: false }, { text: "Eggs", isChecked: true }], isArchived: true })],
  ["Takeout/Keep/Old.json", keep({ title: "Old", textContent: "x", isTrashed: true })],
  ["Takeout/Keep/Photo.json", keep({ title: "", textContent: "Our door", attachments: [{ filePath: "door.jpg", mimetype: "image/jpeg" }] })],
  ["Takeout/Keep/door.jpg", PNG],
];
