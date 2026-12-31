// "@" in a comment: the teammates it can be put to, and the short list to pick one from (docs/design/builder-team-data.md).
// What can be picked is worked out apart from what draws it. Plain DOM, as in teamBar.ts: there is no framework in the page.

export interface AtName { id: string; name: string; /** What stands after the "@": a first name, or the whole name where two people share the first. */ word: string }
/** `from`: where the "@" stands in the text. */
export interface AtFound { from: number; names: AtName[] }

/** The most names shown at once; one more letter leaves fewer. */
const MOST = 6;
const plain = (name: string): string => name.trim().replace(/\s+/g, " ");
const first = (name: string): string => plain(name).split(" ")[0] ?? "";

/** The names that fit what is written before the caret, or null where no name is being written there. */
export function namesAt(text: string, caret: number, people: readonly { id: string; name: string }[], me: string): AtFound | null {
  const m = /(?:^|[^\p{L}\p{N}])@([^\n@]{0,60})$/u.exec(text.slice(0, caret));
  if (!m) return null;
  const said = (m[1] ?? "").toLowerCase(), all = people.filter((p) => plain(p.name));
  const names = all.filter((p) => p.id !== me).map((p) => {
    const same = all.some((o) => o.id !== p.id && first(o.name).toLowerCase() === first(p.name).toLowerCase());
    return { id: p.id, name: plain(p.name), word: same ? plain(p.name) : first(p.name) };
  }).filter((p) => {
    const name = p.name.toLowerCase();
    // Written out, with a space after it: the person has gone on to what they want to say.
    if (said.startsWith(`${p.word.toLowerCase()} `)) return false;
    return name.startsWith(said) || (said !== "" && name.includes(` ${said}`));
  });
  // Written out already, and it can be nobody else: a list of one would only stand over the button that sends it.
  const [only] = names;
  if (names.length === 1 && only && (said === only.word.toLowerCase() || said === only.name.toLowerCase())) return null;
  // Whose first name begins that way comes before whose last name does.
  const begins = (p: AtName) => (p.name.toLowerCase().startsWith(said) ? 0 : 1);
  names.sort((a, b) => begins(a) - begins(b) || a.name.localeCompare(b.name));
  return names.length ? { from: caret - (m[1] ?? "").length - 1, names: names.slice(0, MOST) } : null;
}

/** The text with that name in it, and where the caret goes on. */
export function withName(text: string, caret: number, from: number, word: string): { text: string; caret: number } {
  const after = text.slice(caret).replace(/^ /, ""), before = `${text.slice(0, from)}@${word} `;
  return { text: before + after, caret: before.length };
}

/** `from`, `to`: where "@Kim" or "@Kim Park" stands in the text. */
export interface Named<P> { from: number; to: number; person: P }
/**
 * Whom a comment names with an "@", each time it does. The longest whole name counts first, then a first name that only one of them
 * has. `unclear`: names that stand for more than one of these people, so for nobody.
 */
export function namedIn<P extends { name: string }>(text: string, people: readonly P[]): { named: Named<P>[]; unclear: string[] } {
  const named: Named<P>[] = [], unclear = new Set<string>(), all = people.map((person) => ({ person, name: plain(person.name) })).filter((p) => p.name).sort((a, b) => b.name.length - a.name.length);
  // A vowel written as a mark (राम, रामा) makes it another name, as a letter does.
  const begins = (at: number, name: string) => text.slice(at, at + name.length).toLowerCase() === name.toLowerCase() && !/^[\p{L}\p{M}\p{N}]/u.test(text.slice(at + name.length));
  for (const m of text.matchAll(/(^|[^\p{L}\p{N}@])@(?=[\p{L}\p{N}])/gu)) {
    const from = m.index + (m[1] ?? "").length, whole = all.find((p) => begins(from + 1, p.name))?.name, name = whole ?? all.map((p) => first(p.name)).sort((a, b) => b.length - a.length).find((f) => begins(from + 1, f));
    if (name === undefined) continue;
    const who = all.filter((p) => (whole ? p.name : first(p.name)).toLowerCase() === name.toLowerCase());
    if (who.length === 1 && who[0]) named.push({ from, to: from + 1 + name.length, person: who[0].person }); else unclear.add(name);
  }
  return { named, unclear: [...unclear] };
}

export interface NamePicker {
  /** Looks again at what stands before the caret, and shows, changes or hides the list. */
  look(): void;
  hide(): void;
  /** True when the list took the key. */
  key(e: KeyboardEvent): boolean;
  list: HTMLElement;
}

let made = 0;
/** The list under a box to write in. The keyboard stays in the box all the time; `set` puts in the text with the name. */
export function namePicker(box: HTMLTextAreaElement | HTMLInputElement, people: () => { all: readonly { id: string; name: string }[]; me: string }, set: (text: string) => void, listen: EventTarget["addEventListener"]): NamePicker {
  const doc = box.ownerDocument, id = `mini-at-${++made}`, list = doc.createElement("div");
  let found: AtFound | null = null, on = 0, closed = -1;
  list.id = id;
  list.className = "mt-names";
  list.hidden = true;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Teammates");
  box.setAttribute("aria-autocomplete", "list");
  box.setAttribute("aria-haspopup", "listbox");

  const hide = () => {
    found = null; list.hidden = true; list.replaceChildren();
    box.removeAttribute("aria-controls"); box.removeAttribute("aria-activedescendant");
  };
  const mark = () => {
    [...list.children].forEach((el, i) => { el.setAttribute("aria-selected", String(i === on)); });
    box.setAttribute("aria-activedescendant", `${id}-${on}`);
  };
  const pick = (i: number) => {
    const who = found?.names[i];
    if (!found || !who) return;
    const next = withName(box.value, box.selectionStart ?? box.value.length, found.from, who.word);
    hide();
    set(next.text);
    box.focus();
    box.setSelectionRange(next.caret, next.caret);
  };
  const look = () => {
    const caret = box.selectionStart ?? 0, { all, me } = people();
    const next = caret === (box.selectionEnd ?? caret) ? namesAt(box.value, caret, all, me) : null;
    // Closed with Escape: it stays closed for this "@".
    if (!next || next.from === closed) { if (!next) closed = -1; hide(); return; }
    closed = -1;
    const was = found?.names[on]?.id;
    if (found && found.from === next.from && JSON.stringify(found.names) === JSON.stringify(next.names)) return;
    found = next;
    on = Math.max(0, next.names.findIndex((p) => p.id === was));
    list.replaceChildren(...next.names.map((p, i) => {
      const el = doc.createElement("div");
      el.id = `${id}-${i}`;
      el.className = "mt-name";
      el.setAttribute("role", "option");
      el.textContent = p.name;
      // A press does not take the keyboard out of the box.
      listen.call(el, "mousedown", (e) => e.preventDefault());
      listen.call(el, "click", () => pick(i));
      return el;
    }));
    list.hidden = false;
    box.setAttribute("aria-controls", id);
    mark();
  };
  const key = (e: KeyboardEvent): boolean => {
    if (!found || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { on = (on + (e.key === "ArrowDown" ? 1 : -1) + found.names.length) % found.names.length; mark(); }
    else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) pick(on);
    else if (e.key === "Escape") { closed = found.from; hide(); }
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  return { look, hide, key, list };
}
