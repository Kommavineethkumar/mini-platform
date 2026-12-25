// "Make an app from this" (Labs; core/seed.ts): what another app handed over, on Start, just above the box whose words will use it.
//
//   ▦ Suppliers                                Open in Tables  ×
//     From Tables · 48 rows, 4 columns
//     Name            Status     Due
//     Harbor Paper    Active     Jan 4
//     Lakeside Ink    New        Jan 9
//   ┌ Make an app that keeps what is in my table “Suppliers” … ┐   the box
//   (A list to search and add to) (A board by Status) (A calendar by Due)
//
// It is a look at the thing in the thing's own shape: a table is a table, a list is a list, words are words. That is also exactly what
// the model is shown, so the card says so. It can be read and scrolled, never changed. The card comes to rest against the box, as a
// page put down beside it; with reduced motion, or in a hidden frame, it is simply there.
import { useState } from "preact/hooks";
import { Chip, ChipGroup, frameHidden, Icon, IconButton, Button, linkButtonClass, motionLevel } from "@mini/kit";
import type { SeedColumn, SeedItem, SeedTable } from "@mini/sdk";
import { type AppSeed, KIND_WORD, type SeedOffer, seedSize, senderOf } from "../core/seed";
import "./SeedCard.css";

/** How many lines of a list show before "Show all". */
export const SEED_LINES = 4;
/** What the card says about where it goes. */
export const SEED_NOTE = "Your AI model is shown this when you press Make it.";

const COLUMN_ICON: Partial<Record<NonNullable<SeedColumn["type"]>, string>> = { date: "cal", choice: "tag", yesno: "check", link: "link", email: "mail" };

function TableLook({ table, name }: { table: SeedTable; name: string }) {
  return (
    // The first rows are a look, so a wide table scrolls here and the page never does.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region has to take the keyboard to be read by it
    <section class="bd-seed-scroll" aria-label={`The first rows of ${name}`} tabIndex={0}>
      <table class="bd-seed-table">
        <thead><tr>{table.columns.map((c, i) => <th key={`${i}-${c.name}`} scope="col">{c.type && COLUMN_ICON[c.type] && <Icon name={COLUMN_ICON[c.type] as string} size={11} />}<span>{c.name}</span></th>)}</tr></thead>
        <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} class={table.columns[j]?.type === "number" ? "num" : undefined} title={v}>{v}</td>)}</tr>)}</tbody>
      </table>
    </section>
  );
}

function ListLook({ list }: { list: readonly SeedItem[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, SEED_LINES);
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      <ul class="bd-seed-list" tabIndex={all ? 0 : undefined}>
        {shown.map((i, at) => (
          <li key={at} class={i.done ? "done" : undefined}>
            <span class={i.done === undefined ? "bd-seed-dot" : "bd-seed-tick"} aria-hidden="true">{i.done && <Icon name="check" size={10} />}</span>
            <span>{i.text}{i.done && <span class="sr-only"> (done)</span>}</span>
          </li>
        ))}
      </ul>
      {list.length > SEED_LINES && <button type="button" class={linkButtonClass("muted", "inline", "hover", "bd-seed-more")} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</button>}
    </>
  );
}

/** The text that came with a table or a list: closed, since the shape above says most of it, and a press away, since it is sent too. */
function TextBeside({ text, word }: { text: string; word: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      {open && <p class="bd-seed-text all" tabIndex={0}>{text}</p>}
      <button type="button" class={linkButtonClass("muted", "inline", "hover", "bd-seed-more")} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the text" : word}</button>
    </>
  );
}

/** The first words of a text: enough to know it again. A press shows the rest of what was sent. */
function TextLook({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > 280 || text.split("\n").length > 4;
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      <p class={all ? "bd-seed-text all" : "bd-seed-text"} tabIndex={all ? 0 : undefined}>{all ? text : text.replace(/\n{2,}/g, "\n")}</p>
      {long && <button type="button" class={linkButtonClass("muted", "inline", "hover", "bd-seed-more")} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all of it"}</button>}
    </>
  );
}

export function SeedCard({ seed, app, appName, onOpen, onDismiss }: { seed: AppSeed; app: string; appName?: string; onOpen?: () => void; onDismiss: () => void }) {
  const from = senderOf(app, appName);
  const size = seedSize(seed);
  // Nobody sees a hidden frame move.
  const [still] = useState(() => motionLevel() !== "full" || frameHidden());
  const shaped = Boolean(seed.table || seed.list?.length);
  return (
    <section class="bd-seed" aria-label={`From ${from.name}: ${seed.title}`} data-still={still ? "" : undefined}>
      <div class="bd-seed-head">
        <span class="bd-seed-icon" aria-hidden="true"><Icon name={from.icon} size={14} /></span>
        <span class="bd-seed-id">
          <b class="ell" title={seed.title}>{seed.title}</b>
          <span class="muted small">From {from.name}{size && <> · <span class="num">{size}</span></>}</span>
        </span>
        {onOpen && <Button kind="ghost" size="sm" onClick={onOpen}>Open in {from.name}</Button>}
        <IconButton icon="x" size={14} label={`Don't use ${seed.title}`} title="Leave it out. Your words stay." onClick={onDismiss} />
      </div>
      {(shaped || seed.text) && (
        <div class="bd-seed-look">
          {seed.table && <TableLook table={seed.table} name={seed.title} />}
          {seed.list?.length ? <ListLook list={seed.list} /> : null}
          {seed.text && (shaped ? <TextBeside text={seed.text} word={seed.table ? "Show the text around it" : `Show the whole ${KIND_WORD[seed.kind]}`} /> : <TextLook text={seed.text} />)}
          <p class="bd-seed-note muted">{SEED_NOTE}</p>
        </div>
      )}
    </section>
  );
}

/** The apps that suit it, under the box. A press puts that one's words in the box; the one whose words are there is marked. */
export function SeedOffers({ offers, words, onPick }: { offers: readonly SeedOffer[]; words: string; onPick: (words: string) => void }) {
  return (
    <ChipGroup class="bd-seed-offers" label="Apps that suit it">
      {offers.map((o) => <Chip key={o.id} pressed={words.trim() === o.words} title={o.words} onClick={() => onPick(o.words)}>{o.label}</Chip>)}
    </ChipGroup>
  );
}
