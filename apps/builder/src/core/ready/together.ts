<<<<<<< HEAD
// What the ready-made apps made for a team (launch, starters, incident, runsheet, access, interviews, support, helpers, purchases, signoffs, campaigns, oncall, legal, frontdesk, notices, rooms, research, clienttrips) share: the look and the script of people, forms,
=======
// What the ready-made apps made for a team (launch, starters, incident, runsheet, access, interviews, support, helpers, purchases, signoffs, campaigns, oncall, legal, frontdesk, notices, rooms, research, roadmap) share: the look and the script of people, forms,
>>>>>>> origin/main
// comments, Undo and the widget. It is written into each page, so the app a person gets is one page like any other.
// Pure: no DOM, no Preact.
import look from "./together-look.txt?raw";
import script from "./together.txt?raw";

/** The form every record is added and changed in, and the window with text to copy. */
const WINDOWS = `<dialog class="dialog" id="editor" aria-labelledby="editor-name"><form id="editor-form" autocomplete="off">
  <div><h2 id="editor-name">New</h2><p class="sub" id="editor-why"></p></div>
  <div id="editor-fields"></div>
  <div class="toolbar"><button class="button primary" id="editor-save">Save</button><button class="button quiet" type="button" id="editor-cancel">Cancel</button><span style="flex:1"></span><button class="button quiet" type="button" id="editor-board" hidden></button><button class="button quiet danger" type="button" id="editor-remove">Remove</button></div>
</form></dialog>
<dialog class="dialog" id="copy" aria-labelledby="copy-name">
  <div><h2 id="copy-name">Copy as text</h2><p class="sub" id="copy-said" role="status"></p></div>
  <textarea class="field" id="copy-text" readonly aria-label="The text"></textarea>
  <div class="toolbar"><button class="button primary" type="button" id="copy-go">Copy</button><button class="button quiet" type="button" id="copy-close">Close</button></div>
</dialog>
<datalist id="people"></datalist>`;

/** Whether a page has text to copy. One without goes without the window for it. */
const copies = (page: string): boolean => page.includes("copyText(");

/** A function or a value of one line in together.txt, with the line that says what it is. */
const PIECE = /^(?:\/\*\*.*\*\/\n)?(?:function (\w+)\((?:.*\}|[\s\S]*?\n\})|const (\w+) = .*;)\n/gm;
/** The script without what this page never uses, so an app has no more in it than it needs. */
function usedBy(page: string): string {
  let all = script.trim();
  if (!copies(page)) all = all.replace(/\/\/ ---- Copying as text ----\n[\s\S]*?(?=\/\/ ---- Drawing)/, "");
  for (let was = ""; was !== all; ) {
    was = all;
    all = all.replace(PIECE, (piece, fn?: string, value?: string) => ((page + was).match(new RegExp(`\\b${fn ?? value}\\b`, "g"))?.length === 1 ? "" : piece));
  }
  // What a piece is for stands in together.txt. The app goes without, so that there is more room for what it does.
  return all.replace(/^\/\*\*.*\*\/\n/gm, "");
}

/** The look without the rules for a class that nothing in this app carries. */
const seenIn = (app: string): string => look.trim().split("\n").filter((rule) => (rule.split("{")[0] ?? "").split(",").some((at) => (at.match(/\.[a-z][\w-]*/g) ?? []).every((name) => new RegExp(`(?<![.\\w-])${name.slice(1)}(?![\\w-])`).test(app)))).join("\n");

export const together = (page: string): string => {
  const app = page.replace("<!--together-->", () => (copies(page) ? WINDOWS : WINDOWS.replace(/<dialog class="dialog" id="copy"[\s\S]*?<\/dialog>\n/, ""))).replace("//together", () => usedBy(page));
  return app.replace("/*together*/", () => seenIn(app));
};
