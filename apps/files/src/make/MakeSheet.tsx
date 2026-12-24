// "Make from this": the file as its first page, and the things that can be made from it coming out of that page, one press each. The
// page is a picture of what is on screen already and says nothing new, so it is not read out; the three sheets are plain buttons.
import { Dialog, ErrorNote, Icon } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { fileIcon } from "../core";
import { dayFor, type MakeKind, MAKINGS, nameOf } from "./plan";

const LINES = 7;
/** The first lines with words in them, without the marks of a Markdown heading or list. */
export const firstLines = (words: string | undefined): string[] =>
  (words ?? "").slice(0, 2000).split("\n").map((l) => l.replace(/^[\s#>*-]+/, "").replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean).slice(0, LINES);

export function MakeSheet({ path, kind, words, pick, explain, onClose }: {
  path: string; kind: string; words: string | undefined;
  /** Hands it over. Throws in words when it could not. */
  pick: (making: MakeKind) => Promise<void>;
  explain: (error: unknown) => string;
  onClose: () => void;
}) {
  const [going, setGoing] = useState<MakeKind>(), [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const name = nameOf(path), day = dayFor(path, kind), lines = firstLines(words);
  const go = async (making: MakeKind) => {
    if (going) return;
    setGoing(making); setError("");
    try { await pick(making); } catch (e) { if (live.current) setError(explain(e)); }
    if (live.current) setGoing(undefined);
  };
  return <Dialog title="Make from this" width={460} first=".make-out" onClose={onClose}>
    <div class="make-stage">
      <ul class="make-fan" aria-label={`What to make from ${name}`}>{MAKINGS.map((m) => <li key={m.kind}>
        <button type="button" class={`make-out make-${m.kind}`} aria-disabled={!!going || undefined} aria-busy={going === m.kind || undefined} onClick={() => void go(m.kind)}>
          <span class="make-mark" aria-hidden="true">{m.kind === "event" && day ? <b>{day.d}</b> : <Icon name={m.icon} size={18} />}</span>
          <b>{m.label}</b>
          <span class="make-says">{going === m.kind ? "Opening…" : m.kind === "event" && day ? `On ${new Date(day.y, day.m - 1, day.d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : m.says}</span>
        </button>
      </li>)}</ul>
      <div class="make-page" aria-hidden="true">
        <span class="make-kind"><Icon name={fileIcon({ kind, name })} size={16} /></span>
        <b>{name}</b>
        {lines.length ? lines.map((l, i) => <i key={i} class="make-said">{l}</i>) : Array.from({ length: LINES }, (_, i) => <i key={i} class="make-rule" />)}
      </div>
    </div>
    <p class="make-note">It takes the {kind === "dir" ? "folder" : "file"}’s name and a link back here, not where it is kept.</p>
    <ErrorNote error={error || null} />
  </Dialog>;
}
