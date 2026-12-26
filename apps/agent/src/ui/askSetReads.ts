// "Ask about these" (core/askSet.ts): the sources arrive with the words the person kept. A PDF or a file of the workspace, or a note, is then
// read whole on this device, through the action the Agent reads it with anyway, and its chip takes the text after those words. A page
// stays the quote it is: it is not open in an agent's tab, and the pages a person saved are for them alone. Nothing goes to a
// model: the text waits on the message until the person sends it.
import type { ContextAttachment } from "../core/types";
import type { Controller } from "./controller";
import { pdfAttachText } from "./composerAdd";
import { messageBox } from "./keyFocus";

/** What the model is given of one attachment (launch.ts), with room for the lines that say where a long text stops. */
const MOST = 40_000, SPARE = 1_000;
const WAIT_MS = 20_000;

/** The chip's text once it is read: the kept words, then all there is. Null when nothing came back. */
export function withWhole(a: ContextAttachment, output: unknown): ContextAttachment | null {
  const kept = a.part === "bare" ? "" : `The words the person kept from it:\n\n${a.text}\n\nThe text itself:\n\n`;
  const room = MOST - SPARE - kept.length;
  if (a.from?.kind === "document") {
    const text = pdfAttachText(output, room);
    return text ? { ...a, text: kept + text, part: /\nThe PDF goes on: the text stops on page \d+ of \d+[^\n]*$/.test(text) ? "start" : "whole" } : null;
  }
  const raw = a.from?.kind === "file" ? fileText(output) : (output as { text?: unknown } | null)?.text, text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return null;
  return text.length > room ? { ...a, text: `${kept}${text.slice(0, room).trimEnd()}\n\nThe text goes on: only its start is here.`, part: "start" } : { ...a, text: kept + text, part: "whole" };
}

/** The text of a file as Files reads it; a picture has none. */
function fileText(output: unknown): string {
  const p = (output as { preview?: { content?: unknown; source?: unknown; rows?: unknown } } | null)?.preview;
  if (Array.isArray(p?.rows)) return p.rows.map((r) => (Array.isArray(r) ? r.map(String).join("\t") : "")).join("\n");
  return typeof p?.source === "string" ? p.source : typeof p?.content === "string" ? p.content : "";
}

/** The action that reads it, or nothing for a source the Agent has no reader for. */
const readerOf = (a: ContextAttachment): { action: string; input: Record<string, unknown> } | null =>
  a.from?.kind === "document" ? { action: "reader.text.v1", input: { path: a.from.path, maxChars: MOST - 4 * SPARE } }
    : a.from?.kind === "note" ? { action: "notes.get.v1", input: { id: a.from.id } }
      : a.from?.kind === "file" ? { action: "files.read.v1", input: { path: a.from.path, trackRecent: false } } : null;

/** `p`, or a refusal when it takes too long: the question is not held up by an app that never answers. */
const inTime = <T>(p: Promise<T>): Promise<T> => new Promise((ok, no) => { const t = setTimeout(() => no(new Error("late")), WAIT_MS); p.then(ok, no).finally(() => clearTimeout(t)); });

/** Hand the keyboard to the question box, which a view that just opened draws a moment later. Someone who went elsewhere in it meanwhile stays there. */
function toQuestion(tries = 40): void {
  setTimeout(() => {
    if (typeof document === "undefined" || (document.activeElement && document.activeElement !== document.body)) return;
    const box = messageBox();
    if (box) box.focus({ preventScroll: true });
    else if (tries > 0) toQuestion(tries - 1);
  }, 50);
}

/** Read what can be read, one after another. A source that cannot be keeps its quotes; one that is only a name is taken off, and that is said. */
export function readGathered(c: Pick<Controller, "state" | "mini" | "replaceRead">): Promise<unknown> {
  // The person came to ask: the question box has the keyboard, once the new chat is drawn.
  toQuestion();
  let last: Promise<unknown> = Promise.resolve();
  return Promise.all(c.state.attachments.map((a) => {
    const by = a.askedIn && a.part && a.part !== "whole" && a.part !== "start" ? readerOf(a) : null;
    if (!by) return undefined;
    const before = last;
    const done = c.replaceRead(a, async () => {
      await before;
      try {
        const res = await inTime(c.mini.invoke(by.action, by.input) as Promise<{ status: string; output?: unknown }>);
        const read = res.status === "ok" ? withWhole(a, by.action === "notes.get.v1" ? (res.output as { note?: unknown })?.note ?? res.output : res.output) : null;
        if (read) return read;
      } catch { /* the kept words stand */ }
      if (a.part !== "bare") return a;
      throw new Error(`“${a.label}” could not be read, and no words were kept from it, so it was left out.`);
    });
    last = done;
    return done;
  }));
}
