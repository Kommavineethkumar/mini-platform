// Cards that are missing something. The page is only there when the person asks for it, and says what is missing and how often;
// each line narrows the list to those cards. Above the list one chip says what is shown, and its x ends it.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { Chip, ChipGroup, EmptyPanel, Icon } from "@mini/kit";
import { type Lack, lacksOf, type Only } from "../core/lacks";
import type { Contact } from "../types";
import { cardsSaid, peopleSaid } from "./words";
import "./views.css";

/** `line`: after the count. `chip`: above the list. `done`: when no card is missing it any more. */
const WORDS: Record<Lack, { line: (n: number) => string; chip: string; done: string }> = {
  reach: { line: () => "without a phone or email", chip: "Without a phone or email", done: "Every card has a phone or an email now." },
  birthday: { line: () => "without a birthday", chip: "Without a birthday", done: "Every card has a birthday now." },
  last: { line: () => "with only a first name", chip: "With only a first name", done: "Every card has more than a first name now." },
  code: { line: (n) => `phone ${n === 1 ? "number" : "numbers"} without a country code`, chip: "Phone numbers without a country code", done: "Every phone number has a country code now." },
};

export function ToComplete({ people, onPick, back }: { people: Contact[]; onPick: (what: Lack) => void; back?: ComponentChildren }) {
  const list = useMemo(() => lacksOf(people), [people]);
  const page = useRef<HTMLDivElement>(null);
  // The menu it was opened from gives focus back to its button first.
  useEffect(() => { const f = requestAnimationFrame(() => { if (!page.current?.contains(document.activeElement)) page.current?.querySelector<HTMLElement>(".pp-lack")?.focus(); }); return () => cancelAnimationFrame(f); }, []);
  return (
    <div class="pp-page pp-coming" ref={page}>
      <header class="pp-page-head">{back}<h1>Cards to complete</h1></header>
      {list.length === 0
        ? <p class="pp-quiet">Every card has a phone or an email, a birthday and more than a first name, and every phone number has a country code.</p>
        : (
          <>
            <p class="pp-quiet">Choose one to see those cards in the list. Fill in what you know, and leave the rest.</p>
            <ul class="pp-soon-list">
              {list.map(({ what, count }) => (
                <li key={what}><button type="button" class="pp-soon-row pp-lack" onClick={() => onPick(what)}><span class="pp-lack-text"><b class="num">{count}</b> {WORDS[what].line(count)}</span><Icon name="right" size={14} /></button></li>
              ))}
            </ul>
          </>
        )}
    </div>
  );
}

/** What the list shows, with the way out of it. `company`: its name, when it is one. */
export function OnlyChip({ only, company, count, onEnd }: { only: Only; company?: string; count: number; onEnd: () => void }) {
  return (
    <div class="pp-filter pp-only">
      <ChipGroup label="Shown in the list"><Chip size="sm" removeLabel="Show everyone again" onRemove={onEnd}>{only.kind === "lacks" ? WORDS[only.what].chip : <>From <bdi>{company}</bdi></>}</Chip></ChipGroup>
      <span class="pp-quiet num" role="status">{only.kind === "lacks" ? leftSaid(only.what, count) : peopleSaid(count)}</span>
    </div>
  );
}
/** One card can have several such numbers, and the page counted those: here it says that it counts cards. */
export const leftSaid = (what: Lack, n: number): string => (n ? `${what === "code" ? cardsSaid(n) : n} left` : "None left");

/** The end of going through them, or a tag that no one of them has. */
export function OnlyEmpty({ only, tag, others, focus, onEnd, onOthers, onAllTags }: { only: Only; tag: string | null; others: boolean; focus: boolean; onEnd: () => void; onOthers: () => void; onAllTags: () => void }) {
  if (tag) return <EmptyPanel size="compact" announce title={<>No one here has the tag “<bdi>{tag}</bdi>”</>} action={{ label: "Show all tags", onClick: onAllTags }} />;
  return <EmptyPanel size="compact" announce focusAction={focus} icon="check" title="That was the last one" body={only.kind === "lacks" ? WORDS[only.what].done : undefined}
    action={{ label: "Show everyone", onClick: onEnd }} secondary={others ? { label: "Other cards to complete", onClick: onOthers } : undefined} />;
}
