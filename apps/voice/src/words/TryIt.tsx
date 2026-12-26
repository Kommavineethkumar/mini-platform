// "Try it": a line as it would be said, and right under it what Voice makes of it with the words, saved texts and style of now. Nothing
// here is kept or sent; speaking into it works as in any box of Voice.
import { useMemo, useState } from "preact/hooks";
import { type Dictated, dictate, PLACES, type Place } from "@mini/sdk/dictation";
import { Button, IconButton, Segmented, TextArea } from "@mini/kit";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { useDictation, type Speech } from "../ui/useDictation";
import { Changes } from "./ChangedLine";
import type { HeardWords } from "./made";
import { PLACE_NAMES } from "./places";

/** Something to look at from the first moment, with the person's own words in it when there are some. */
export function sample(w: HeardWords): string {
  const word = w.fixes[0]?.from ?? w.terms[0]?.toLowerCase() ?? "the bank", phrase = w.snippets[0]?.say.toLowerCase();
  return `um, call ${word} on friday${phrase ? `. ${phrase}` : ""} new line i can't come before noon`;
}
const NO_SPEECH: Speech = { state: emptyVoiceSession(), call: async () => undefined };

export function TryIt({ words, lang, speech, deaf }: { words: HeardWords; lang: string; speech?: Speech; /** Nothing here can listen, so it is typed. */ deaf?: boolean }) {
  const [typed, setTyped] = useState<string | null>(null), [place, setPlace] = useState<Place>("notes");
  const text = typed ?? sample(words);
  const d = useDictation(speech ?? NO_SPEECH, (said, made) => setTyped(made?.heard ?? said));
  const out: Dictated = useMemo(() => dictate(text, words, { style: words.styles[place], lang }), [text, words, place, lang]);
  const listening = d.phase === "listening", same = out.text === text.trim();
  return (
    <section class="vcard wx-try" aria-labelledby="wx-try-h">
      <div class="wx-try-head"><h3 id="wx-try-h">Try it</h3>{typed !== null && typed !== "" && <Button size="sm" kind="ghost" onClick={() => setTyped(null)}>Show the example</Button>}</div>
      <div class="wx-said">
        <TextArea ariaLabel="What you say" rows={2} value={d.interim || text} maxLength={1000} disabled={d.phase !== "off"} placeholder="Type it the way you would say it" onInput={setTyped} />
        {speech && !deaf && <span class="wx-mic"><IconButton icon={listening ? "stop" : "mic"} label={listening ? "Stop and show it" : "Say it instead"} disabled={d.phase === "working"} onClick={() => (listening ? d.done() : d.start())} /></span>}
      </div>
      {d.problem && <p class="sub" role="alert">{d.problem}</p>}
      <div class="wx-arrow"><span class="sub">Goes to</span><Segmented<Place> kind="choice" label="Where it goes" value={place} onChange={setPlace} items={PLACES.map((p) => ({ value: p, label: PLACE_NAMES[p].title }))} /></div>
      <output class={`wx-out${same ? " same" : ""}`} aria-label={`What ${PLACE_NAMES[place].title} gets`} dir="auto">{out.text || "Nothing yet."}</output>
      <Changes list={out.changes} />
    </section>
  );
}
