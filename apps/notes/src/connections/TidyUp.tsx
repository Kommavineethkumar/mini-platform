// To tidy (Connections page): links that lead nowhere, notes that share a title, and notes on their own that clearly belong
// with another. Each has a fix that is one press, or "Leave as it is", which is remembered on this device.
import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Empty, ago, useListMotion } from "@mini/kit";
import { Said } from "./AroundNote";
import type { PageProps } from "./ConnectionsPage";
import { canMake, leftKey, type Library, type Missing } from "./model";
import type { Stop } from "./useConnections";
import { useLone } from "./useLibrary";

/** Notes shown under one title no note has, before "and N more". */
const PLACES = 3;

export function TidyUp({ lib, about, missing, twins, left, fixes, busy, more, onShowLeft, openAt, go }: PageProps & { lib: Library; go: (stop: Stop) => void }) {
  const lone = useLone(true, lib, about, left);
  // A pair linked a moment ago goes at once, before the rest are looked at again.
  const pairs = lone.list.filter((l) => !lib.into.has(l.note.id) && !lib.out.has(l.note.id) && lib.byId.has(l.with.id) && !left.has(leftKey.lone(l.note.id)));
  const list = useRef<HTMLDivElement>(null);
  const at = useRef(-1);
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>(".links-item:not([data-exit])") ?? [])];
  // What was dealt with leaves and the rest closes up. Notes on their own are looked for a moment longer: those are simply there.
  const looked = useRef(false);
  if (!lone.looking) looked.current = true;
  useListMotion(list, [...missing.map(leftKey.missing), ...twins.map(leftKey.twins), ...pairs.map((l) => leftKey.lone(l.note.id))], { selector: ".links-item[data-flip-key]", ready: looked.current });
  // A thing that was dealt with takes its buttons with it: the keyboard goes on to the next one.
  useEffect(() => {
    if (at.current < 0 || (document.activeElement && document.activeElement !== document.body)) return;
    const rest = items(), next = rest[Math.min(at.current, rest.length - 1)];
    (next?.querySelector<HTMLElement>("button") ?? list.current)?.focus();
  });
  const noted = (e: FocusEvent) => { at.current = items().indexOf((e.target as HTMLElement).closest<HTMLElement>(".links-item") as HTMLElement); };

  const leave = (key: string, what: string) => fixes && <Button size="sm" kind="ghost" class="links-leave" label={`Leave ${what} as it is`} onClick={() => fixes.leave(key)}>Leave as it is</Button>;
  const gone = (m: Missing) => {
    const inAll = m.places.length > 1 ? ` in ${m.places.length} notes` : "";
    return (
      <li key={m.key} class="links-item" data-flip-key={leftKey.missing(m)} data-item={leftKey.missing(m)}>
        <div class="links-head"><h4>{m.title}</h4>{leave(leftKey.missing(m), `“${m.title}”`)}</div>
        <ul class="links-places">
          {m.places.slice(0, PLACES).map((p) => { const first = p.links[0], land = `gone:${m.key}:${p.note.id}`; return first && (
            <li key={p.note.id}>
              <button type="button" class="links-place" data-land={land} title={`Open “${p.note.title}” at this link`} onClick={() => openAt(p.note.id, land, first)}>
                <Said link={first} /><span class="links-in"><span class="sr-only">, </span>{p.note.title}</span>
              </button>
            </li>
          ); })}
          {m.places.length > PLACES && <li class="links-in">and {m.places.length - PLACES} more {m.places.length - PLACES === 1 ? "note" : "notes"}</li>}
        </ul>
        {m.near && <p class="links-why">{m.near.renamed ? `That note is called “${m.near.title}” now.` : `Perhaps “${m.near.title}” is meant. ${m.near.why}`}</p>}
        {fixes && (
          <div class="links-acts">
            {m.near && <Button size="sm" busy={busy} onClick={() => void fixes.change(m, m.near?.title ?? null)}><span class="links-to">Change to “{m.near.title}”</span></Button>}
            {canMake(m.title) && <Button size="sm" kind={m.near ? "ghost" : ""} busy={busy} label={`Make the note “${m.title}”`} onClick={() => void fixes.make(m)}>Make the note</Button>}
            <Button size="sm" kind="ghost" busy={busy} label={`Keep the words “${m.title}”, drop the link${inAll}`} onClick={() => void fixes.change(m, null)}>Keep the words, drop the link</Button>
          </div>
        )}
      </li>
    );
  };
  const group = (id: string, heading: string, n: number, sub: string, children: ComponentChildren) => n > 0 && (
    <section class="links-group" aria-labelledby={`links-${id}`}>
      <h3 id={`links-${id}`}>{heading}<span class="links-n">{n}</span></h3>
      <p>{sub}</p>
      <ul>{children}</ul>
    </section>
  );
  const nothing = !missing.length && !twins.length && !pairs.length;
  return (
    <div ref={list} class="links-scroll links-tidy" tabIndex={-1} onFocusIn={noted}>
      {nothing && !lone.looking && <Empty icon="check" title="Nothing to tidy" sub="Every link leads to a note, and no two notes share a title." />}
      {nothing && lone.looking && <p class="links-foot" role="status">Looking through your notes…</p>}
      {group("gone", "Links that lead nowhere", missing.length, "No note has these titles.", missing.map(gone))}
      {group("twins", "Notes with the same title", twins.length, "A link to a title like this opens the one edited last. Open one to give it another title.", twins.map((t) => (
        <li key={t.key} class="links-item" data-flip-key={leftKey.twins(t)} data-item={leftKey.twins(t)}>
          <div class="links-head"><h4>{t.title}</h4>{leave(leftKey.twins(t), `“${t.title}”`)}</div>
          <ul class="links-places">
            {t.notes.map((n, i) => { const land = `twin:${n.id}`; return (
              <li key={n.id} class="links-twin">
                <span class="links-in">{n.opening && <span class="links-opens">{n.opening}</span>}Edited {ago(n.updatedAt).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}{i === 0 && t.links > 0 ? `. ${t.links === 1 ? "1 link opens" : `${t.links} links open`} this one` : ""}</span>
                <button type="button" class="btn sm" data-land={land} aria-label={`Open “${n.title}”, number ${i + 1}, at its title`} onClick={() => openAt(n.id, land, "title")}>{fixes ? "Open to rename" : "Open"}</button>
              </li>
            ); })}
          </ul>
        </li>
      )))}
      {group("lone", "Notes on their own", pairs.length, "Nothing links these yet, and each clearly belongs with another note.", pairs.map((l) => { const land = `lone:${l.note.id}`; return (
        <li key={l.note.id} class="links-item" data-flip-key={leftKey.lone(l.note.id)} data-item={leftKey.lone(l.note.id)}>
          <div class="links-head"><h4><button type="button" class="links-name" data-land={land} title={`See what is around “${l.note.title}”`} onClick={() => go({ id: l.note.id })}>{l.note.title}</button></h4>{leave(leftKey.lone(l.note.id), `“${l.note.title}”`)}</div>
          <p class="links-why">{l.with.why}</p>
          {fixes && (
            <div class="links-acts">
              <Button size="sm" busy={busy} label={`Link “${l.note.title}” to “${l.with.title}”`} onClick={() => void fixes.link(l.note, l.with.title)}><span class="links-to">Link to “{l.with.title}”</span></Button>
            </div>
          )}
        </li>
      ); }))}
      <p class="links-foot">
        {!fixes && !nothing && <span>View only: these can be tidied by someone who can edit the notes.</span>}
        {onShowLeft && <Button size="sm" kind="ghost" onClick={onShowLeft}>Show what was left as it is</Button>}
        {more && <span>These are from your 500 most recent notes.</span>}
      </p>
    </div>
  );
}
