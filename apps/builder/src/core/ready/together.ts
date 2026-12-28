// What the ready-made apps made for a team (launch, starters, incident, runsheet) share: the look and the script of people, forms,
// comments, Undo and the widget. It is written into each page, so the app a person gets is one page like any other.
// Pure: no DOM, no Preact.
import look from "./together-look.txt?raw";
import script from "./together.txt?raw";

/** The form every record is added and changed in, and the window with text to copy. */
const WINDOWS = `<dialog class="dialog" id="editor" aria-labelledby="editor-name"><form id="editor-form" autocomplete="off">
  <div><h2 id="editor-name">New</h2><p class="sub" id="editor-why"></p></div>
  <div id="editor-fields"></div>
  <div class="toolbar"><button class="button primary" id="editor-save">Save</button><button class="button quiet" type="button" id="editor-cancel">Cancel</button><span class="grow"></span><button class="button quiet" type="button" id="editor-board" hidden></button><button class="button quiet danger" type="button" id="editor-remove">Remove</button></div>
</form></dialog>
<dialog class="dialog" id="copy" aria-labelledby="copy-name">
  <div><h2 id="copy-name">Copy as text</h2><p class="sub" id="copy-said" role="status"></p></div>
  <textarea class="field" id="copy-text" readonly aria-label="The text"></textarea>
  <div class="toolbar"><button class="button primary" type="button" id="copy-go">Copy</button><button class="button quiet" type="button" id="copy-close">Close</button></div>
</dialog>
<datalist id="people"></datalist>`;

export const together = (page: string): string =>
  page.replace("/*together*/", () => look.trim()).replace("<!--together-->", () => WINDOWS).replace("//together", () => script.trim());
