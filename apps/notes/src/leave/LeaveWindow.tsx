// How a note's sources are written as it leaves Notes, with the page as it will be under the choice (useLeave.tsx opens it).
// What is shown and what leaves are made by the same call, so they cannot differ. The Reader is asked once for what it knows of
// the note's PDFs; the button waits for its answer, which never takes long. The note itself is only read.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { BusyButton, Button, Dialog } from "@mini/kit";
import { titleOf } from "../core";
import { copyWords } from "../noteLink";
import { markdownHtml, type ExportFormat, type WrittenAs } from "../portable";
import { PAPER_CSS, headed, paperOf } from "../print/paper";
import { opened, richCss } from "../rich/html";
import { diagramPictures } from "../rich/raster";
import { printPaper } from "../print/print";
import { NO_WINDOW } from "../print/usePrint";
import { clipboardHtml, clipboardText, copyBoth } from "../ui/copyFormatted";
import { NOTES_CSS, htmlOf, markdownOf, wordsHtml } from "./render";
import { SourcesChoice, useDetails, type Chosen } from "./SourcesChoice";
import { turnSources, type Turned } from "./turn";
import type { Kept } from "./kept";
import type { Way } from "./useLeave";

export interface LeaveWindowProps {
  way: Way;
  kept: Kept;
  /** The note's text as it is now. */
  text: string;
  /** The note's pictures as `data:` addresses, or undefined when it has none to draw. */
  pictures: () => Promise<ReadonlyMap<string, string> | undefined>;
  /** Save the note as a file, written as `as`. `said` is told in place of the usual words. */
  saveAs: (format: ExportFormat, as: WrittenAs, said?: string) => void;
  /** Save the note as a Word document. */
  saveWord: (t: Turned) => void;
  onClose: () => void;
}

const WAYS: Record<Way, { title: string; go: string; plain?: boolean }> = {
  print: { title: "Print or save as PDF", go: "Print" },
  html: { title: "Export as web page", go: "Export" },
  word: { title: "Export as Word document", go: "Export" },
  markdown: { title: "Export as Markdown", go: "Export", plain: true },
  copyFormatted: { title: "Copy with formatting", go: "Copy" },
  copyMarkdown: { title: "Copy as Markdown", go: "Copy", plain: true },
};
const PLAIN_CSS = ":host{white-space:pre-wrap;overflow-wrap:anywhere;font:9.5pt/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace!important}"; // style-ok: ink on paper

/** The page as it will be, on paper of its own: neither the app's styles nor the paper's reach each other. */
function Page({ html, plain, label }: { html: string; plain: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = page.current;
    if (!at) return;
    const root = at.shadowRoot ?? at.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${PAPER_CSS}${richCss(html, "paper")}${NOTES_CSS}${plain ? PLAIN_CSS : ""}</style><article>${html}</article>`;
    // In a long note the first quote may stand far down: it is brought up, so the choice is seen at work.
    const first = root.querySelector<HTMLElement>(".cited"), view = box.current;
    if (first && view) { const by = first.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom; if (by > 0) view.scrollTop += by + view.clientHeight / 2; }
    // A press on a link would leave the window. The words are what is looked at here.
    for (const a of root.querySelectorAll("a")) { a.removeAttribute("href"); }
  }, [html, plain]);
  // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
  return <div ref={box} class="leave-page" role="document" aria-label={label} tabIndex={0}><div ref={page} /></div>;
}

const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function LeaveWindow({ way, kept, text, pictures, saveAs, saveWord, onClose }: LeaveWindowProps) {
  const [how, setHow] = useState<Chosen>({ as: kept.as, style: kept.style });
  const facts = useDetails(text);
  // Null until they are read, or cannot be.
  const [drawn, setDrawn] = useState<ReadonlyMap<string, string> | null>(null);
  const { title, go, plain = false } = WAYS[way];

  useEffect(() => {
    let on = true;
    void (plain || way === "word" ? Promise.resolve(undefined) : pictures().catch(() => undefined)).then((found) => { if (on) setDrawn(found ?? new Map()); });
    return () => { on = false; };
  }, []);

  const turned = useMemo(() => turnSources(text, { ...how, known: facts ?? undefined, wrote: kept.wrote }), [text, how, facts]);
  const page = (linked = false) => htmlOf(turned, (md) => markdownHtml(way === "print" ? headed(md) : md, drawn ?? undefined), linked);
  const shown = useMemo(() => (plain ? escaped(markdownOf(turned)) : opened(page())), [turned, drawn]);

  // Everything here starts within the press itself: a browser lets a page copy or save only then.
  const leave = async () => {
    const web = (said?: string) => saveAs("html", { html: page(true), css: NOTES_CSS }, said);
    if (way === "copyMarkdown" || way === "copyFormatted") {
      const put = way === "copyMarkdown" ? copyWords(markdownOf(turned)) : copyBoth(text.includes("mermaid") ? diagramPictures(text).then((p) => htmlOf(turned, (md) => clipboardHtml(md, p))) : htmlOf(turned, (md) => clipboardHtml(md)), clipboardText(wordsHtml(turned, (md) => clipboardHtml(md))));
      onClose();
      if (await put) void mini.ui.toast(way === "copyMarkdown" ? "Copied" : "Copied with its formatting"); else mini.ui.toastError("Could not copy");
      return;
    }
    if (way === "html") web();
    else if (way === "markdown") saveAs("markdown", { markdown: markdownOf(turned) });
    else if (way === "word") saveWord(turned);
    onClose();
    if (way !== "print") return;
    const paper = paperOf(text, undefined, page());
    // The window is off the page first, so its closing is not on the paper.
    await new Promise((r) => setTimeout(r, 0));
    try { if (await printPaper({ ...paper, html: `<style>${NOTES_CSS}</style>${paper.html}` }) === "unavailable") web(NO_WINDOW); }
    catch { mini.ui.toastError("Could not print this note. Try again."); }
  };

  return (
    <Dialog class="leave" title={title} sub={titleOf(text)} width={660} onClose={onClose} first=".leave .df .btn.primary"
      footer={<><span class="leave-says">Your note does not change.</span><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={!facts || !drawn} onClick={() => void leave()}>{go}</BusyButton></>}>
      <SourcesChoice value={how} onChange={setHow} />
      <Page html={shown} plain={plain} label="How it will look" />
    </Dialog>
  );
}
