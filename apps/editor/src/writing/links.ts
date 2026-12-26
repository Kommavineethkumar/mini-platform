// Links to files of the workspace by typing part of a name: after `[[`, and inside the brackets of a link or a picture, where a
// `#` goes on to the headings. What goes in is an ordinary Markdown link, written from where this file is.
import { type Completion, type CompletionContext, type CompletionResult, pickedCompletion, startCompletion } from "@codemirror/autocomplete";
import { EditorSelection, type StateCommand, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { fuzzy, rankFiles } from "../fuzzy";
import { basename, dirname } from "../paths";
import { resolveLink } from "../previewLinks";
import { inCode } from "./codeLines";
import { headings } from "./contents";
import { writingHost } from "./host";
import { isPage, isPicture, linkTo, wordsFor } from "./names";

const SHOWN = 40;
/** Put `insert` in, take what closes the brackets along, and stand after it. */
const put = (view: EditorView, done: Completion, from: number, to: number, insert: string) => view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length), scrollIntoView: true, userEvent: "input.complete", annotations: pickedCompletion.of(done) });

/** Where in a file's name, and not its folder, the typed letters are. */
const inName = (query: string) => (o: Completion): readonly number[] => {
  const m = fuzzy(query.trim(), o.label), cut = o.label.lastIndexOf("/") + 1;
  return m ? m.positions.filter((p) => p >= cut).flatMap((p) => [p - cut, p - cut + 1]) : [];
};

/** The files that fit what was typed; with nothing typed, the ones nearest this file first. */
function filesFor(all: readonly string[], here: string, query: string, only: (p: string) => boolean): string[] {
  const list = all.filter((p) => p !== here && only(p)), own = dirname(here);
  if (query.trim()) return rankFiles(list, query, SHOWN, isPage).map((m) => m.path);
  const far = (p: string) => (dirname(p) === own ? 0 : p.startsWith(own ? `${own}/` : "") ? 1 : 2) * 2 + (isPage(p) || isPicture(p) ? 0 : 1);
  return list.map((p) => [far(p), p] as const).sort((a, b) => a[0] - b[0]).slice(0, SHOWN).map(([, p]) => p);
}

export async function linkSource(ctx: CompletionContext): Promise<CompletionResult | null> {
  const { state, pos } = ctx, host = state.facet(writingHost), line = state.doc.lineAt(pos);
  if (!host || inCode(state.doc, line.number)) return null;
  const before = line.text.slice(0, pos - line.from), here = host.path();
  const wiki = /\[\[([^[\]\n]*)$/.exec(before), inside = wiki ? null : /(!?)\[(?:[^[\]\\]|\\.)*\]\(\s*<?([^()<>\n]*)$/.exec(before);
  if (!wiki && !inside) return null;
  const typed = (wiki ? wiki[1] : inside?.[2]) ?? "", from = pos - typed.length;
  if (/^[a-z][a-z0-9+.-]*:/i.test(typed)) return null;
  const hash = typed.indexOf("#");
  if (hash >= 0) {
    const file = typed.slice(0, hash), query = typed.slice(hash + 1);
    if (wiki && file) return null;
    const to = file ? resolveLink(here, file) : { path: "" };
    if (!to) return null;
    const doc = to.path && to.path !== here ? await host.read(to.path).then((t) => Text.of(t.split(/\r\n?|\n/)), () => null) : state.doc;
    if (!doc || ctx.aborted) return null;
    const found = headings(doc).map((h) => ({ h, m: fuzzy(query, h.words) })).filter((x) => x.m).slice(0, SHOWN);
    if (!found.length) return null;
    const start = wiki ? from - 2 : from + hash + 1;
    return {
      from: start, filter: false, getMatch: (o) => (fuzzy(query, o.label)?.positions ?? []).flatMap((p) => [p, p + 1]),
      options: found.map(({ h }): Completion => ({
        label: h.words, detail: `Heading ${h.level}`, type: "md-heading",
        apply: (view, done, a, b) => wiki ? put(view, done, a, closed(view, b, "]]"), `[${h.words.replace(/([\\[\]])/g, "\\$1")}](#${h.slug})`) : put(view, done, a, closed(view, b, ")"), `${h.slug})`),
      })),
    };
  }
  const all = await host.files().catch(() => [] as readonly string[]);
  if (ctx.aborted) return null;
  const picture = inside?.[1] === "!", files = filesFor(all, here, typed.replace(/^(?:\.\.?\/)+/, ""), picture ? isPicture : () => true);
  if (!files.length) return null;
  return {
    from: wiki ? from - 2 : from, filter: false, getMatch: inName(typed),
    options: files.map((path): Completion => ({
      label: path, displayLabel: basename(path), detail: dirname(path) || "Workspace folder", type: isPicture(path) ? "md-picture" : isPage(path) ? "md-page" : "md-file",
      apply: (view, done, a, b) => {
        const to = linkTo(here, path);
        if (wiki) put(view, done, a, closed(view, b, "]]"), `${isPicture(path) ? "!" : ""}[${wordsFor(path)}](${to})`);
        else put(view, done, a, closed(view, b, ")"), `${to})`);
      },
    })),
  };
}
/** Past the brackets that were put in as the first ones were typed. */
const closed = (view: EditorView, at: number, end: string): number => { let to = at; for (const c of end) if (view.state.sliceDoc(to, to + 1) === c) to++; return to; };

/** "Link to a file": the words selected become the link's, and the list of files is there to type in. */
export const linkFile = (view: EditorView): boolean => {
  const { state } = view, { main } = state.selection;
  if (state.readOnly) return false;
  const words = state.sliceDoc(main.from, main.to), named = words && !words.includes("\n");
  const insert = named ? `[${words}]()` : "[[]]", at = named ? main.to : main.head;
  view.dispatch({ changes: { from: named ? main.from : at, to: at, insert }, selection: { anchor: named ? main.from + insert.length - 1 : at + 2 }, scrollIntoView: true, userEvent: "input" });
  view.focus();
  startCompletion(view);
  return true;
};

const ADDRESS = /^(?:https?:\/\/|mailto:)[^\s<>]+$/i;
/** An address pasted over words makes a link of them. */
export const pasteAddress = (text: string): StateCommand => ({ state, dispatch }) => {
  const { main, ranges } = state.selection, words = state.sliceDoc(main.from, main.to), to = text.trim();
  if (state.readOnly || ranges.length !== 1 || main.empty || !ADDRESS.test(to) || !words.trim() || /[\n[\]]/.test(words) || ADDRESS.test(words.trim()) || inCode(state.doc, state.doc.lineAt(main.from).number) || state.sliceDoc(main.from - 2, main.from) === "](") return false;
  const insert = `[${words}](${to.replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})`;
  dispatch(state.update({ changes: { from: main.from, to: main.to, insert }, selection: { anchor: main.from + insert.length }, userEvent: "input.paste", scrollIntoView: true }));
  return true;
};
