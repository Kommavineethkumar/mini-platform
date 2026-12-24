import { mini } from "@mini/sdk";
import { Button, EmptyPanel } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { formatBytes } from "../core";
import type { FindParts } from "../find/useFindInFile";
import { appOf, type Family, type Kind } from "./kind";
import { MediaView } from "./MediaView";
import { openPack } from "./pack";
import { openBytes } from "./read";
import { type Book, openBook } from "./sheet";
import { SheetView } from "./SheetView";
import { type Deck, readDeck, slideText } from "./slides";
import { SlidesView } from "./SlidesView";
import { wordsFor } from "./why";
import { readWord, type WordDoc, wordText } from "./word";
import { WordView } from "./WordView";
import "../previews/previews.css";
import "./kinds.css";

type Doc = { family: "word"; doc: WordDoc } | { family: "sheet"; book: Book } | { family: "slides"; deck: Deck };
type State = { kind: "reading" } | { kind: "failed"; message: string; retry: boolean } | { kind: "ready"; doc: Doc };
export interface KindProps { path: string; size: number; kind: Kind; inSight: boolean; copy: (text: string) => Promise<boolean>; onWords: (on: boolean) => void; onParts: (parts: FindParts | undefined) => void }

const many = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
async function readDoc(family: Family, path: string, size: number, workspace: string | undefined): Promise<Doc> {
  const pack = await openPack(size, openBytes(path, workspace).range);
  if (family === "word") return { family, doc: await readWord(pack) };
  if (family === "slides") return { family, deck: await readDeck(pack) };
  return { family: "sheet", book: await openBook(pack) };
}

const LEFT_OUT = { word: "Only the words are shown. Layout, pictures and comments are not.", sheet: "Only the cells are shown. Charts, pictures and comments are not.", slides: "Only the words are shown. Layout, pictures and comments are not." } as const;

/** A file that is not text: a document as its words, a sound or a video as a player, or one sentence about why not. */
export function KindView(props: KindProps): JSX.Element {
  return props.kind.types ? <MediaView {...props} types={props.kind.types} /> : <OfficeView {...props} />;
}

function OfficeView({ path, size, kind, copy, onWords, onParts }: KindProps) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const [state, setState] = useState<State>({ kind: "reading" });
  const [turn, setTurn] = useState(0);
  /** What Copy text puts on the clipboard, and what is said after. A sheet gives its own. */
  const forCopy = useRef<() => { text: string; said: string } | undefined>(() => undefined);
  useEffect(() => {
    if (kind.closed) return;
    let live = true;
    setState({ kind: "reading" });
    readDoc(kind.family, path, size, mini.context?.workspace).then(
      (doc) => { if (live) setState({ kind: "ready", doc }); },
      (e) => { if (live) setState({ kind: "failed", ...wordsFor(e, kind.family) }); },
    );
    return () => { live = false; };
  }, [path, size, turn]);
  const ready = state.kind === "ready";
  useEffect(() => { if (!ready) return; onWords(true); return () => onWords(false); }, [ready]);

  const facts = [kind.word, formatBytes(size)];
  let page: ComponentChildren = null, can = false;
  const notes: string[] = [];
  if (state.kind === "ready") {
    const { doc } = state;
    if (doc.family === "word") {
      const { words, blocks, notes: foot, cut, hidden, changes } = doc.doc;
      can = blocks.length > 0;
      if (!cut) facts.push(many(words, "word"));
      forCopy.current = () => ({ text: wordText(doc.doc), said: cut ? "Copied the part that is shown." : "Copied the text." });
      if (cut) notes.push("This document is long, so only its first part is shown.");
      if (changes) notes.push("It has tracked changes: added words are shown, removed ones are not.");
      if (hidden) notes.push("Some of its text is hidden, and is not shown here.");
      page = blocks.length || foot.length ? <WordView name={name} doc={doc.doc} /> : <EmptyPanel fill icon="file" title="There are no words in this document" body="It may hold only pictures." />;
    } else if (doc.family === "slides") {
      const { slides, more } = doc.deck, out = slides.filter((s) => s.hidden).length;
      can = slides.length > 0;
      facts.push(many(slides.length + more, "slide"));
      forCopy.current = () => ({ text: slides.map(slideText).join("\n\n"), said: more ? `Copied the text of the first ${many(slides.length, "slide")}.` : "Copied the text." });
      if (more) notes.push(`Showing the first ${many(slides.length, "slide")}.`);
      if (out) notes.push(out === 1 ? "1 slide is left out of the show, and marked Hidden below." : `${many(out, "slide")} are left out of the show, and marked Hidden below.`);
      page = slides.length ? <SlidesView name={name} deck={doc.deck} /> : <EmptyPanel fill icon="file" title="There are no slides in this file" />;
    } else {
      can = true;
      if (doc.book.sheets.length > 1) facts.push(many(doc.book.sheets.length, "sheet"));
      page = <SheetView name={name} book={doc.book} forCopy={forCopy} onParts={onParts} />;
    }
  }
  const copyWords = async () => {
    const got = forCopy.current();
    if (!got) return;
    if (await copy(got.text)) mini.ui.toast(got.said); else mini.ui.toastError("Files could not copy the text.");
  };
  return <div class="pv kd">
    <div class="preview-meta"><span class="pv-line" role="status">{facts.join(" · ")}</span>{can && <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyWords()}>Copy text</Button>}</div>
    {notes.length > 0 && <p class="kd-note">{notes.join(" ")}</p>}
    {kind.closed ? <EmptyPanel fill icon="file" title={`${kind.word} not shown`} body={kind.closed} announce />
      : state.kind === "reading" ? <EmptyPanel fill kind="loading" title={`Reading ${name}`} />
      : state.kind === "failed" ? <EmptyPanel fill icon="file" title={`Files can't show this ${appOf(kind.family)[0]} file`} body={state.message} announce
        action={state.retry ? { label: "Try again", icon: "refresh", onClick: () => setTurn(turn + 1) } : undefined} />
      : page}
    {ready && can && <p class="kd-foot">{LEFT_OUT[state.doc.family]}</p>}
  </div>;
}
