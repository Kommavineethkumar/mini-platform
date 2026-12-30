// Editor Labs "Go to where a name is defined" (labsNames) against a running host: F12 and the held key over real files, the list
// of uses, finding a name with "@", a new name as one Undo step, going back, a narrow pane, and the switch off.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const put = (name, text) => { const to = join(t.host.workspace, name); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, text); };
put("package.json", '{ "name": "fair", "workspaces": ["packages/*"], "scripts": { "check": "node tools/check.mjs" } }\n');
put("tools/check.mjs", "console.log('ok');\n");
put("packages/rooms/package.json", '{ "name": "@fair/rooms", "exports": { ".": "./src/index.ts" } }\n');
put("packages/rooms/src/index.ts", 'export { bookRoom, roomLabel } from "./book";\nexport type { Room } from "./book";\n');
put("packages/rooms/src/book.ts", `export interface Room { id: string; seats: number; taken: boolean }

/** How many people one room may hold, whatever it says on the door. */
const LIMIT = 80;

/**
 * Books a room for a group, if everyone fits.
 * Gives back the room as it is after, or null when it is full.
 */
export function bookRoom(room: Room, people: number): Room | null {
  const fits = people <= Math.min(room.seats, LIMIT);
  if (!fits || room.taken) return null;
  return { ...room, taken: true };
}

export const roomLabel = (room: Room): string => (room.taken ? "Booked" : "Free"); // bookRoom sets taken
`);
put("src/app.tsx", `import { bookRoom, roomLabel, type Room } from "@fair/rooms";
import { useState } from "preact/hooks";
import { Card } from "./ui/Card";

const hall: Room = { id: "hall", seats: 60, taken: false };

export function App() {
  const [room, setRoom] = useState(hall);
  const book = () => { const next = bookRoom(room, 24); if (next) setRoom(next); };
  return (
    <Card title="Small hall" wide>
      <p class="room-state">{roomLabel(room)}</p>
      <button type="button" onClick={book}>Book for 24</button>
    </Card>
  );
}
`);
put("src/ui/Card.tsx", `import type { ComponentChildren } from "preact";

export function Card({ title, wide, children }: { title: string; wide?: boolean; children: ComponentChildren }) {
  return <section class={wide ? "card wide" : "card"}><h2>{title}</h2>{children}</section>;
}
`);
put("src/ui/card.css", ".list .card { margin: 0; }\n\n.card {\n  padding: 12px;\n}\n.room-state { color: green; }\n");
put("src/late.ts", 'import { bookRoom } from "@fair/rooms";\n\nexport const bookLate = (id: string) => bookRoom({ id, seats: 10, taken: false }, 4);\n');
put("scripts/rota.py", 'from fair.people import volunteers\n\nfor person in volunteers():\n    print(person)\n');
put("scripts/fair/__init__.py", "");
put("scripts/fair/people.py", 'NAMES = ["Priya", "Sam"]\n\ndef volunteers():\n    """Everyone who said yes."""\n    return list(NAMES)\n');
put("notes.md", "# Fair\n\nSee [how to book](docs/booking.md#a-room).\n");
put("docs/booking.md", "# Booking\n\n## A room\n\nAsk at the desk.\n");

const mod = process.platform === "darwin" ? "Meta" : "Control";
const front = (f) => f.locator('.tabs [data-on="true"]').getAttribute("title");
const at = async (f, path, text) => { await f.waitForFunction(([p, s]) => document.querySelector('.tabs [data-on="true"]')?.getAttribute("title") === p && document.querySelector(".cm-host .cm-activeLine")?.textContent.includes(s), [path, text], { timeout: 8000 }); };
/** Put the caret in the word: found by its place on the line. */
const caretIn = async (page, f, lineText, word, nth = 0) => {
  const box = await f.locator(".cm-host .cm-line", { hasText: lineText }).first().evaluate((el, [w, n]) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let seen = 0;
    for (let node = walk.nextNode(); node; node = walk.nextNode()) for (let i = node.data.indexOf(w); i >= 0; i = node.data.indexOf(w, i + 1)) if (seen++ === n) { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + w.length); const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }
    return null;
  }, [word, nth]);
  assert.ok(box, `${word} in ${lineText}`);
  const outer = await (await f.frameElement()).boundingBox();
  return { x: outer.x + box.x, y: outer.y + box.y, click: () => page.mouse.click(outer.x + box.x, outer.y + box.y) };
};
const ON = { labsNames: true };
const open = async (path, more = {}) => {
  const v = await t.open("dev.mini.editor", { settings: ON, w: 1100, h: 620, params: { path, line: 1 }, ...more });
  await v.frame.locator(`.tabs [data-on="true"][title="${path}"]`).waitFor(); // not the file that was in front the last time
  return v;
};
const ready = async (f) => { await f.locator(".cm-host .cm-content").waitFor(); await f.waitForTimeout(500); };
const panel = (f) => f.locator(".qo.names"), card = (f) => f.locator(".ed-name-card");

await check("switch off: the keys, the menu and a press with the key held are as they were, and nothing is read", async () => {
  const asked = [];
  const { page, frame } = await t.open("dev.mini.editor", { params: { path: "src/app.tsx", line: 1 }, w: 1100, onPage: (p) => p.on("request", (r) => { if (/host\.fs\/read/.test(r.url())) asked.push(r.postData()); }) });
  await ready(frame);
  await (await caretIn(page, frame, "const next", "bookRoom")).click();
  await page.keyboard.press("F12"); await page.keyboard.press("Shift+F12");
  await page.waitForTimeout(400);
  assert.equal(await front(frame), "src/app.tsx");
  assert.equal(await frame.locator(".ed-name-card, .qo").count(), 0);
  await frame.getByRole("button", { name: "More", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Find in files" }).waitFor();
  assert.equal(await frame.getByRole("menuitem", { name: /Find a name/ }).count(), 0);
  assert.equal(asked.length, 1, asked.join());
  await page.close();
});

const { page, frame } = await open("src/app.tsx");
await ready(frame);
await check("F12 goes through the package's index to the definition, and back again", async () => {
  await (await caretIn(page, frame, "const next", "bookRoom")).click();
  await page.keyboard.press("F12");
  await at(frame, "packages/rooms/src/book.ts", "export function bookRoom");
  await page.waitForTimeout(200);
  await snap(page, "went-light");
  assert.match(await frame.locator(".ed-names-back").textContent(), /Back to app\.tsx/);
  await page.keyboard.press("Alt+ArrowLeft");
  await at(frame, "src/app.tsx", "const next");
  await page.keyboard.press("Alt+ArrowRight");
  await at(frame, "packages/rooms/src/book.ts", "export function bookRoom");
  await frame.locator(".ed-names-back").click();
  await at(frame, "src/app.tsx", "const next");
});
await check("the held key underlines a name, shows what it is, and a press goes there", async () => {
  const p = await caretIn(page, frame, "const next", "bookRoom");
  await page.mouse.move(p.x, p.y);
  await page.keyboard.down(mod);
  await page.mouse.move(p.x + 2, p.y);
  await frame.locator(".cm-name-link").waitFor();
  await card(frame).waitFor();
  assert.match(await card(frame).textContent(), /book\.ts.*Books a room for a group.*export function bookRoom/s);
  await snap(page, "peek-light");
  await page.mouse.click(p.x + 2, p.y);
  await page.keyboard.up(mod);
  await at(frame, "packages/rooms/src/book.ts", "export function bookRoom");
  assert.equal(await frame.locator(".cm-name-link").count(), 0);
  await page.keyboard.press("Alt+ArrowLeft");
  await at(frame, "src/app.tsx", "const next");
});
await check("an import's path, a component's part, a style, a type", async () => {
  await (await caretIn(page, frame, "./ui/Card", "ui/Card")).click();
  await page.keyboard.press("F12");
  await at(frame, "src/ui/Card.tsx", "import type");
  await page.keyboard.press("Alt+ArrowLeft");
  await at(frame, "src/app.tsx", "./ui/Card");
  await (await caretIn(page, frame, "Small hall", "wide")).click();
  await page.keyboard.press("F12");
  await at(frame, "src/ui/Card.tsx", "wide?: boolean");
  await (await caretIn(page, frame, "return <section", "card")).click();
  await page.keyboard.press("F12");
  await at(frame, "src/ui/card.css", ".card {");
  await page.keyboard.press("Alt+ArrowLeft"); await page.keyboard.press("Alt+ArrowLeft");
  await at(frame, "src/app.tsx", "Small hall");
});
await check("what comes from a package says so, and offers Find in files; Escape puts it away", async () => {
  await (await caretIn(page, frame, "= useState(hall)", "useState")).click();
  await page.keyboard.press("F12");
  await card(frame).waitFor();
  assert.match(await card(frame).textContent(), /“useState” comes from preact\/hooks, which is not in this folder\./);
  await snap(page, "none-light");
  await page.keyboard.press("Escape");
  await card(frame).waitFor({ state: "detached" });
});
await check("Shift+F12 lists every use, shows each place, and Escape leaves everything as it was", async () => {
  await (await caretIn(page, frame, "const next", "bookRoom")).click();
  const before = await frame.locator(".status").textContent();
  await page.keyboard.press("Shift+F12");
  await panel(frame).waitFor();
  await frame.waitForFunction(() => /lines? use/.test(document.querySelector(".names-count")?.textContent ?? ""));
  assert.match(await panel(frame).locator(".names-count").textContent(), /5 lines use it in 3 files/);
  const rows = await panel(frame).locator(".fif-hit").allTextContents();
  assert.match(rows[0], /export function bookRoom/);
  await frame.waitForFunction(() => document.querySelector(".names-look .cm-content")?.textContent.includes("Books a room for a group"));
  await snap(page, "uses-light");
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(400);
  await snap(page, "uses-walked");
  await panel(frame).locator(".names-quiet label").click();
  assert.equal(await panel(frame).locator(".fif-hit").count(), rows.length + 1);
  await panel(frame).locator(".names-quiet label").click();
  await page.keyboard.press("Escape");
  await panel(frame).waitFor({ state: "detached" });
  assert.equal(await front(frame), "src/app.tsx");
  assert.equal(await frame.locator(".status").textContent(), before);
  await page.keyboard.press("Shift+F12");
  await panel(frame).waitFor();
  await frame.waitForFunction(() => document.querySelectorAll(".names .fif-hit").length > 4);
  await page.keyboard.press("End"); await page.keyboard.press("Enter");
  await panel(frame).waitFor({ state: "detached" });
  await at(frame, "packages/rooms/src/index.ts", "bookRoom");
  await page.keyboard.press("Alt+ArrowLeft");
  await at(frame, "src/app.tsx", "const next");
});
await check("@ in Quick open finds a name of the folder; without it, files again", async () => {
  await page.keyboard.press("ControlOrMeta+p");
  await frame.locator('[aria-label="Go to file"]').waitFor();
  await page.keyboard.type("@bkroom"); // on through the change from one list to the other
  await frame.locator(".name-find .res").first().waitFor();
  assert.match(await frame.locator(".name-find .res").first().textContent(), /bookRoom\s*function\s*packages\/rooms\/src\/book\.ts\s*(line )?10/);
  await snap(page, "find-light");
  await page.keyboard.press("Enter");
  await at(frame, "packages/rooms/src/book.ts", "export function bookRoom");
  await page.keyboard.press("ControlOrMeta+t");
  await frame.locator(".name-find:not([data-exit]) input").waitFor();
  await page.keyboard.press("Backspace");
  await frame.locator('[aria-label="Go to file"]').waitFor();
  await frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Go to file");
  await page.keyboard.press("Escape");
  await frame.waitForFunction(() => !document.querySelector(".qo"), null, { timeout: 8000 }); // gone, its picture too
});
await check("F2 changes a name everywhere it means the same in the file, as one Undo step", async () => {
  await (await caretIn(page, frame, "if (!fits", "fits")).click();
  await page.keyboard.press("F2");
  await card(frame).locator("input").waitFor();
  await page.waitForTimeout(150);
  await snap(page, "rename-light");
  await page.keyboard.type("hasRoom"); await page.keyboard.press("Enter");
  await card(frame).waitFor({ state: "detached" });
  const text = () => frame.locator(".cm-host .cm-content").textContent();
  assert.match(await text(), /const hasRoom = people.*if \(!hasRoom \|\|/s);
  await page.keyboard.press("ControlOrMeta+z");
  assert.match(await text(), /const fits = people.*if \(!fits \|\|/s);
  await frame.locator(".sb.saved").waitFor();
  // Shared with other files: said, with the way to them.
  await (await caretIn(page, frame, "export function bookRoom", "bookRoom")).click();
  await page.keyboard.press("F2");
  await card(frame).locator("input").waitFor();
  assert.match(await card(frame).textContent(), /Other files that use this name keep the old one\./);
  await page.keyboard.press("Escape");
});
await check("a selected name can be looked up from the bar over it", async () => {
  const p = await caretIn(page, frame, "if (!fits", "taken");
  await page.mouse.dblclick(p.x, p.y);
  await frame.getByRole("button", { name: "Definition", exact: true }).waitFor();
  await snap(page, "bar-light");
  await frame.getByRole("button", { name: "Definition", exact: true }).click();
  await at(frame, "packages/rooms/src/book.ts", "export interface Room");
});
await check("a file changed on disk since it was read: the name is found where it is now", async () => {
  writeFileSync(join(t.host.workspace, "scripts/fair/people.py"), 'import os\n\nNAMES = ["Priya", "Sam"]\n\n\ndef volunteers():\n    return list(NAMES)\n');
  await frame.locator('.trow[title="scripts"]').click();
  await frame.locator('.trow[title="scripts/rota.py"]').click();
  await frame.locator('.tabs [data-on="true"][title="scripts/rota.py"]').waitFor();
  await frame.waitForTimeout(300);
  await (await caretIn(page, frame, "for person", "volunteers")).click();
  await page.keyboard.press("F12");
  await at(frame, "scripts/fair/people.py", "def volunteers():");
  assert.match(await frame.locator(".sb.num").first().textContent(), /Ln 6/);
  assert.match(readFileSync(join(t.host.workspace, "packages/rooms/src/book.ts"), "utf8"), /const fits/); // nothing was saved
});
await page.close();

await check("dark: a peek from the keyboard, the uses, and a name found", async () => {
  const d = await open("src/app.tsx", { theme: "dark" });
  await ready(d.frame);
  await (await caretIn(d.page, d.frame, "const next", "bookRoom")).click();
  await d.page.keyboard.press("Alt+F12");
  await card(d.frame).waitFor();
  await snap(d.page, "peek-dark");
  await d.page.keyboard.press("Shift+F12");
  await d.frame.waitForFunction(() => /lines? use/.test(document.querySelector(".names-count")?.textContent ?? ""));
  await d.page.keyboard.press("ArrowDown"); await d.page.keyboard.press("ArrowDown");
  await d.page.waitForTimeout(300);
  await snap(d.page, "uses-dark");
  await d.page.keyboard.press("Escape");
  await d.page.keyboard.press("ControlOrMeta+t");
  await d.frame.locator(".name-find input").pressSequentially("r");
  await d.frame.locator(".name-find .res").first().waitFor();
  await d.page.waitForTimeout(200);
  await snap(d.page, "find-dark");
  await d.page.close();
});
for (const theme of ["light", "dark"]) await check(`narrow, ${theme}`, async () => {
  const d = await open("src/late.ts", { theme, w: 420 });
  await ready(d.frame);
  await (await caretIn(d.page, d.frame, "bookLate", "bookRoom")).click();
  await d.page.keyboard.press("Shift+F12");
  await d.frame.waitForFunction(() => /lines? use/.test(document.querySelector(".names-count")?.textContent ?? "") || document.querySelectorAll(".names .fif-hit").length > 3);
  await d.page.keyboard.press("ArrowDown"); await d.page.waitForTimeout(300);
  await snap(d.page, `narrow-uses-${theme}`);
  await d.page.keyboard.press("Enter");
  await panel(d.frame).waitFor({ state: "detached" });
  await d.page.waitForTimeout(200);
  await snap(d.page, `narrow-went-${theme}`);
  await d.page.keyboard.press("ControlOrMeta+t");
  await d.frame.locator(".name-find input").pressSequentially("room");
  await d.frame.locator(".name-find .res").first().waitFor();
  await snap(d.page, `narrow-find-${theme}`);
  await d.page.close();
});
await check("Markdown: a link goes to the part of the other file it names", async () => {
  const d = await open("notes.md");
  await ready(d.frame);
  await (await caretIn(d.page, d.frame, "how to book", "how")).click();
  await d.page.keyboard.press("F12");
  await at(d.frame, "docs/booking.md", "## A room");
  await d.page.close();
});

await t.close();
// The host lets one app watch 16 folders; the pages closed above still hold some of theirs, so a later page is refused a few.
done(t.errors.filter((e) => !/409 \(Conflict\)/.test(e)));
