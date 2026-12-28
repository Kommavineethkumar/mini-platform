// A record of an app the team made, on a card (docs/design/made-app-links.md): the card says which record it is, and Mini reads how that
// record is now for whoever looks at the card. So nobody sees more of it than its app lets them, and the session keeps nothing of it: the
// card's own words are "A record in Leads", which is also what an older Creative, a report and a copied card say. Its name, status and
// dates are only ever drawn (RecordBlock.tsx). Pure.
import { appWords } from "@mini/types/itemDiscussion";
import { parseItemLink } from "@mini/types/itemLink";
import { parseRecordRefs, type RecordCard, type RecordRef } from "@mini/types/recordCard";
import { recordOfKey } from "@mini/types/recordLinks";
import { oneLine } from "@mini/types/oneLine";

/** `name`: what its app is called. */
export interface CardRecord extends RecordRef { name: string }

/** The record a card was given, or null for one that names none: the card then stands with its words. */
export function readCardRecord(raw: unknown): CardRecord | null {
  const [ref] = parseRecordRefs([raw]) ?? [];
  if (!ref) return null;
  const name = (raw as { name?: unknown }).name;
  return { ...ref, name: (typeof name === "string" && oneLine(name, 60)) || appWords(ref.app) };
}
export const recordOn = (card: { record?: unknown }): CardRecord | null => (card.record === undefined ? null : readCardRecord(card.record));
/** For a copy of the card in the same workspace. */
export const withRecord = (card: { record?: unknown }): { record?: CardRecord } => { const record = recordOn(card); return record ? { record } : {}; };

/** What the card itself says, whoever reads it. */
export const recordWords = (r: Pick<CardRecord, "name">): string => `A record in ${r.name}`;
/** Nobody wrote anything else on the card, so the record's own name may stand in its place. */
export const wordsUntouched = (text: string, r: CardRecord): boolean => text.trim() === recordWords(r);
export const recordKey = (r: RecordRef | null | undefined): string => (r ? `record ${r.app} ${r.key}` : "");

/** The records on a board, each once. */
export function recordsOn(entries: Iterable<{ value: { t: string; record?: unknown } }>): CardRecord[] {
  const out = new Map<string, CardRecord>();
  for (const { value } of entries) {
    const r = value.t === "card" && value.record !== undefined ? readCardRecord(value.record) : null;
    if (r) out.set(recordKey(r), r);
  }
  return [...out.values()];
}

/** The card a found record becomes. */
export const recordCard = (r: Pick<RecordCard, "app" | "key" | "appName">): { text: string; record: CardRecord } => {
  const record = { app: r.app, key: r.key, name: r.appName };
  return { text: recordWords(record), record };
};

/** Builder ends an app's id with six characters that tell two of one name apart (`PublishMenu.tsx` `appIdFor`). They are no part of its name. */
const MADE_END = /-[0-9a-f]{6}$/;
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
/** The card for words that are only a link to a record of this workspace, as Mini copies one; null for any other words. */
export function pastedRecord(text: string, workspace: string | undefined): { text: string; record: CardRecord } | null {
  const l = workspace && text.trim().startsWith("mini://") ? parseItemLink(text.trim()) : null;
  return l && workspace && recordOfKey(l.key) && bare(l.workspace ?? "") === bare(workspace) ? recordCard({ app: l.app, key: l.key, appName: appWords(l.app.replace(MADE_END, "")) }) : null;
}
