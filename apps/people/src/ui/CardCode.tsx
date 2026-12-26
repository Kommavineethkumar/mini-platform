// A card as a code to scan. The code is drawn here and nowhere else: nothing is sent and there is no link. A phone's camera
// reads it from the screen, and what is in it is what is ticked under it. core/card.ts says what can be.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, encodeQr, Icon, qrPath } from "@mini/kit";
import { cardText, codeText, partsOf, pickCard, startWith, tooMuch } from "../core/card";
import type { Contact } from "../types";
import { copyText } from "@mini/kit/src/copyText";
import { shownName } from "./words";
import "./card.css";

/** Empty squares around the code, as the standard asks: a camera finds the edge by them. */
const QUIET = 4;

/** Dark on light in every theme: many cameras do not read a light code on a dark ground. */
function Code({ text, label }: { text: string; label: string }) {
  const dark = "#000", light = "#fff"; // style-ok: a camera needs black on white in every theme
  const code = useMemo(() => { const c = encodeQr(text); return { side: c.size + 2 * QUIET, path: qrPath(c, QUIET) }; }, [text]);
  return (
    <svg class="pp-code" viewBox={`0 0 ${code.side} ${code.side}`} shape-rendering="crispEdges" role="img" aria-label={label}>
      <rect width={code.side} height={code.side} fill={light} />
      <path d={code.path} fill={dark} />
    </svg>
  );
}

export interface CardCodeProps {
  contact: Contact;
  /** This is the person's own card. */
  mine: boolean;
  /** What was ticked the last time; without it, what `startWith` says. */
  show?: string[];
  onShow: (keys: string[]) => void;
  /** Saves this card, which holds only what is ticked. */
  onSaveFile: (card: Contact) => void;
  onClose: () => void;
}

export function CardCode({ contact, mine, show, onShow, onSaveFile, onClose }: CardCodeProps) {
  const name = shownName(contact);
  const card = useMemo(() => ({ ...contact, name }), [contact]);
  const parts = useMemo(() => partsOf(card), [card]);
  const [ticked, setTicked] = useState(() => show ?? startWith(card));
  // A detail that has changed since is another detail: it goes in once it is ticked, not by itself.
  const on = useMemo(() => new Set(parts.map((p) => p.key).filter((k) => ticked.includes(k))), [parts, ticked]);
  const problem = tooMuch(card, on);
  const [said, setSaid] = useState<"" | "Copied" | "Not copied">("");
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const tick = (key: string, yes: boolean) => {
    const next = parts.map((p) => p.key).filter((k) => (k === key ? yes : on.has(k)));
    setTicked(next);
    onShow(next);
  };
  const copy = async () => {
    setSaid((await copyText(cardText(card, on))) ? "Copied" : "Not copied");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaid(""), 1600);
  };
  return (
    <Dialog title={mine ? "Your card" : <bdi>{name}</bdi>} label={mine ? "Your card" : `Card of ${name}`} sub="Point a phone’s camera at the code to save this card." width={640} onClose={onClose}
      footer={<>
        <Button onClick={() => void copy()}>{said || "Copy as text"}</Button>
        <Button onClick={() => onSaveFile(pickCard(card, on))}>Save as a file</Button>
      </>}>
      <div class="pp-code-both">
        {problem
          ? <div class="pp-code pp-code-none"><Icon name="qr" size={28} /><p>{problem}</p></div>
          : <Code text={codeText(card, on)} label={`Code to scan: the card of ${name}`} />}
        <fieldset class="pp-code-parts">
          <legend class="pp-h2">What is in it</legend>
          <Checkbox checked disabled label={<bdi>{name}</bdi>} sub="Name, always in" />
          {parts.map((p) => <Checkbox key={p.key} checked={on.has(p.key)} onChange={(yes) => tick(p.key, yes)} label={<bdi>{p.value}</bdi>} sub={<bdi>{p.label}</bdi>} />)}
          <p class="pp-quiet">What you wrote under About and your tags never go in.</p>
        </fieldset>
      </div>
      <span class="sr-only" role="status">{problem ?? said}</span>
    </Dialog>
  );
}

/** On a page, after "Show my card" was asked for and no card is marked yet. */
export function IsThisYou({ onYes }: { onYes: () => void }) {
  return (
    <section class="pp-strip" aria-label="Your own card">
      <span class="pp-strip-mark" aria-hidden="true"><Icon name="user" size={16} /></span>
      <p class="pp-strip-text">Is this your own card?</p>
      <Button size="sm" onClick={onYes}>This is me</Button>
    </section>
  );
}
