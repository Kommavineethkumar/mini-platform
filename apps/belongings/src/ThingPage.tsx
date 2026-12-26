// One thing: what matters about it now, its photos, everything written down, and who had it before. Beside the list where there is
// room (App.tsx), else in a sheet over it.
import { Button, IconButton, Popover, MenuItem, MenuSep, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { copyText } from "@mini/kit/src/copyText";
import { belongings } from "./api";
import { aheadText, dateText, daysBetween, fullDate } from "./days";
import { toKept } from "./money";
import { PhotoDialog, PhotoRow, PictureAdder } from "./Pictures";
import { RETURN_DAYS, WARRANTY_DAYS, type ThingRow } from "./rows";
import type { PastLoan } from "./thing";
import { usePhotos } from "./useThings";
import { sayMoney } from "./viewMoney";

const COPIED_MS = 2000;
const MENU = 230;

export interface ThingPageProps {
  row: ThingRow; today: string; version: number; currency: string; adding: boolean;
  /** The team in front, and what it sees of this thing when it is shared: "Ben has it since 3 Dec". Left out in a personal workspace. */
  team?: { name: string; can: boolean; sees?: string; onShare: () => void; onOpen: () => void };
  onEdit: (row: ThingRow) => void; /** Writes down another one of the same. */ onLike: (row: ThingRow) => void; /** "Remind me": one reminder of Mini's own that opens this thing again. */ onRemind: (row: ThingRow) => void; onLend: (row: ThingRow) => void; onBack: (row: ThingRow) => void; onGone: (row: ThingRow, gone: boolean) => void; onDelete: (row: ThingRow) => void;
  onPictures: (row: ThingRow, files: File[]) => void; onFirst: (row: ThingRow, photo: string) => void; onRemovePhoto: (row: ThingRow, photo: string) => void; onSaved: (words: string) => void; onFail: (message: string) => void;
}

function CopySerial({ serial, onFail }: { serial: string; onFail: (message: string) => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), COPIED_MS); return () => clearTimeout(t); }, [copied]);
  return <>
    <Button size="sm" icon={copied ? "check" : "copy"} label="Copy serial number" onClick={() => void copyText(serial).then((ok) => { if (ok) setCopied(true); else onFail("This window cannot copy. Select the number and copy it yourself."); })}>{copied ? "Copied" : "Copy"}</Button>
    <span class="sr-only" role="status">{copied ? "Serial number copied" : ""}</span>
  </>;
}

/** Loans are listed latest first and have no name of their own: each is counted from the first one. */
const loanKey = (n: number): string => `loan ${n}`;

/** The one or two things worth knowing before the rest. */
function notes(r: ThingRow, today: string): string[] {
  const near = (day: string | undefined, within: number): day is string => !!day && day >= today && daysBetween(today, day) <= within;
  const when = (day: string) => `${fullDate(day)}, ${aheadText(day, today)}`;
  if (r.gone) return [`Sold or gone since ${fullDate(r.gone)}`];
  return [
    r.lent && `Lent to ${r.lent.to} since ${dateText(r.lent.since, today)}${!r.lent.back ? "" : r.lent.back < today ? `, was due back ${dateText(r.lent.back, today)}` : r.lent.back === today ? ", due back today" : `, back by ${dateText(r.lent.back, today)}`}`,
    near(r.returnUntil, RETURN_DAYS) && `Return by ${when(r.returnUntil)}`,
    near(r.warrantyUntil, WARRANTY_DAYS) && `Warranty ends ${when(r.warrantyUntil)}`,
  ].filter((s): s is string => !!s);
}

export function ThingPage({ row, today, version, currency, adding, team, onEdit, onLike, onRemind, onLend, onBack, onGone, onDelete, onPictures, onFirst, onRemovePhoto, onSaved, onFail }: ThingPageProps) {
  const { photos, lost } = usePhotos(row.id, row.photos, version);
  const [past, setPast] = useState<PastLoan[] | null>(null);
  const [large, setLarge] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  useEffect(() => {
    let live = true;
    belongings.call("belongings.get.v1", { id: row.id }).then((r) => { if (live) setPast(r.pastLoans); }, () => { if (live) setPast((p) => p ?? []); /* it was just deleted: the list says so */ });
    return () => { live = false; };
  }, [row.id, version]);

  const until = (day: string | undefined) => (!day ? "" : `${day >= today ? "Until" : "Ended"} ${fullDate(day)}`);
  const facts = [
    ["Place", row.place], ["Warranty", until(row.warrantyUntil)], ["Can be returned", until(row.returnUntil)],
    ["Serial number", row.serial && <span class="bl-serial"><span class="bl-code">{row.serial}</span><CopySerial key={row.serial} serial={row.serial} onFail={onFail} /></span>],
    ["Maker and model", [row.maker, row.model].filter(Boolean).join(" ")],
    ["Bought", [row.bought && fullDate(row.bought), row.from].filter(Boolean).join(", ")],
    ["Price", row.price ? sayMoney(toKept(row.price), currency) : ""],
  ].filter(([, v]) => v);
  const states = notes(row, today), loans = past ?? [];
  // A press here can add a line, a fact, a photo or a loan, or take one away; the first read is simply there.
  useListMotion(page, [...states, ...facts.map(([k]) => k as string), ...(photos ?? []).map((p) => p.id), ...loans.map((_, i) => loanKey(loans.length - i))], { ready: !!past && !!photos });
  const pick = (what: () => void) => () => { setMenu(null); what(); };

  return (
    <div ref={page} class="bl-page">
      {states.map((s, i) => <p key={s} data-flip-key={s} class="bl-state" data-first={i === 0 || undefined}>{s}</p>)}
      {team?.sees && <p class="bl-state bl-team"><span>{`${team.name} sees it. ${team.sees}.`}</span><Button size="sm" onClick={team.onOpen}>Open what they see</Button></p>}
      <div class="bl-acts">
        {row.gone ? <Button onClick={() => onGone(row, false)}>I still have it</Button>
          : row.lent ? <Button icon="check" onClick={() => onBack(row)}>It's back</Button>
          : <Button haspopup="dialog" onClick={() => onLend(row)}>Lend it</Button>}
        <Button haspopup="dialog" onClick={() => onEdit(row)}>Edit</Button>
        <IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - MENU, y: r.bottom + 4 }); }} />
      </div>
      {facts.length > 0
        ? <dl class="bl-facts">{facts.map(([k, v]) => <div key={k as string} data-flip-key={k as string}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        : <p class="muted">Only the name so far. Press Edit to add the place, warranty or serial number.</p>}
      {row.notes && <section><h3 class="bl-group mini-home-label">Notes</h3><p class="bl-notes">{row.notes}</p></section>}
      <section>
        <h3 class="bl-group mini-home-label">Photos</h3>
        <PhotoRow name={row.name} count={row.photos} photos={photos} onOpen={setLarge} />
        {lost && <p class="hint">Some photos could not be read just now. Close this and open it again.</p>}
        <PictureAdder have={row.photos} busy={adding} onFiles={(files) => onPictures(row, files)} />
      </section>
      {loans.length > 0 && <section>
        <h3 class="bl-group mini-home-label">Lent before</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="bl-past">{loans.map((l, i) => <li key={loanKey(loans.length - i)} data-flip-key={loanKey(loans.length - i)} class="bl-loan"><span>{l.to}</span><span class="muted">{l.since === l.returned ? fullDate(l.since) : `${dateText(l.since, l.returned)} to ${fullDate(l.returned)}`}</span></li>)}</ul>
      </section>}
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${row.name}`} onClose={() => setMenu(null)}>
        {row.lent && !row.gone && <><MenuItem icon="edit" onClick={pick(() => onLend(row))}>Change the loan…</MenuItem><MenuSep /></>}
        {team?.can && !team.sees && !row.gone && <><MenuItem icon="share" onClick={pick(team.onShare)}>{`Share with ${team.name}…`}</MenuItem><MenuSep /></>}
        <MenuItem icon="plus" onClick={pick(() => onLike(row))}>Add another like this…</MenuItem>
        {!row.gone && <MenuItem icon="bell" onClick={pick(() => onRemind(row))}>Remind me about it…</MenuItem>}
        {!row.gone && <MenuItem icon="box" onClick={pick(() => onGone(row, true))}>Sold or gone</MenuItem>}
        <MenuItem icon="trash" danger onClick={pick(() => onDelete(row))}>Delete</MenuItem>
      </Popover>}
      {large !== null && photos && photos.length > 0 && <PhotoDialog name={row.name} photos={photos} start={large} onClose={() => setLarge(null)}
        onFirst={(p) => onFirst(row, p)} onRemove={(p) => { setLarge(null); onRemovePhoto(row, p); }} onSaved={onSaved} />}
    </div>
  );
}
