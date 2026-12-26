// The list "Choose from People" opens over an app (contactPickFrames.ts). It is Mini's own: People answers the person here
// (`people.pick.v1`), and the app under it gets the pressed name and nothing else.
import { Avatar, Button, Icon, Popover } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { SaidWhenSettled } from "../pages/common/said";
import { api } from "../api/client";
import { appById, openView } from "../state/store";
import { contactPick, type ContactPickAt, handOver, PEOPLE, PICK_WIDTH } from "./contactPickFrames";
import "./contactPick.css";

const UNREAD = "Your contacts could not be read.";
interface Row { id: string; name: string; under?: string }
interface Found { query: string; any: boolean; people: Row[] }

/** Mounted once, in FrameOverlays. */
export function ContactPickMount() {
  const at = contactPick.value;
  return at && <ContactPick key={at.id} at={at} />;
}

function readFound(query: string, out: unknown): Found {
  const o = (out ?? {}) as { any?: unknown; people?: unknown };
  const people = Array.isArray(o.people) ? (o.people as Partial<Row>[]).filter((p): p is Row => typeof p?.id === "string" && typeof p.name === "string" && !!p.name) : [];
  return { query, any: o.any === true, people };
}

function ContactPick({ at }: { at: ContactPickAt }) {
  const [query, setQuery] = useState(""), [found, setFound] = useState<Found | null>(null), [error, setError] = useState<string | null>(null), [sel, setSel] = useState(0);
  const list = useId(), rows = useRef<HTMLDivElement>(null);
  const appName = appById.value.get(at.ctx.appId)?.manifest.name ?? "This app";
  const close = () => { if (contactPick.peek() === at) contactPick.value = null; };
  useEffect(() => {
    let live = true;
    api.invoke({ action: "people.pick.v1", input: { query } }).then(
      (r) => { if (!live) return; if (r.status === "ok") { setFound(readFound(query, r.output)); setError(null); setSel(0); } else { setFound(null); setError(UNREAD); } },
      (e) => { if (live) { setFound(null); setError(e instanceof Error && e.message ? e.message : UNREAD); } },
    );
    return () => { live = false; };
  }, [query]);
  const people = found?.people ?? [], at0 = Math.min(sel, Math.max(0, people.length - 1));
  // What Enter takes is what was found for the words in the box now, never for the ones before them.
  const take = (p: Row | undefined) => { if (p && found?.query === query) handOver(at, p.name); };
  useEffect(() => { rows.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at0, found]);
  // The list keeps the height it opened with, so that it does not move under the pointer while words narrow it.
  const tall = useRef(0);
  useLayoutEffect(() => { if (found && !tall.current && rows.current) { tall.current = rows.current.offsetHeight; rows.current.style.minHeight = `${tall.current}px`; } }, [found]);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && people.length) { e.preventDefault(); setSel((at0 + step + people.length) % people.length); }
    else if (e.key === "Enter") { e.preventDefault(); take(people[at0]); }
  };
  return (
    <Popover x={at.x} y={at.y} width={PICK_WIDTH} onClose={close} label={`Choose someone for ${appName}`} role="dialog">
      {found && !found.any && !query
        ? <div class="cp-none"><p>There is no one in People yet.</p><Button size="sm" onClick={() => { close(); openView({ appId: PEOPLE, params: { add: true } }); }}>Add someone</Button></div>
        : <>
          <div class="cp-find"><Icon name="search" size={14} />
            <input type="text" role="combobox" aria-expanded="true" aria-controls={list} aria-activedescendant={people[at0] ? `${list}-${at0}` : undefined} aria-label="Find someone in People" placeholder="Find someone" autocomplete="off" spellcheck={false}
              value={query} maxLength={200} onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={onKey} />
          </div>
          <SaidWhenSettled text={!query.trim() || found?.query !== query ? "" : people.length ? `${people.length} found` : "No one found."} />
          <div ref={rows} id={list} role="listbox" aria-label="People" class="cp-rows" data-wait={!found && !error ? "" : undefined} aria-busy={!found && !error}>
            {people.map((p, i) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: every key is handled on the field, which keeps the focus
              // biome-ignore lint/a11y/useFocusableInteractive: as above
              <div key={p.id} id={`${list}-${i}`} role="option" aria-selected={i === at0} class="cp-row" onPointerMove={() => { if (i !== at0) setSel(i); }} onPointerDown={(e) => e.preventDefault()} onClick={() => take(p)}>
                <Avatar name={p.name} size={24} /><span class="cp-text"><bdi class="cp-name">{p.name}</bdi>{p.under && <bdi class="cp-under">{p.under}</bdi>}</span>
              </div>
            ))}
            {found && !people.length && <p class="cp-said">No one found.</p>}
          </div>
          {error && <p class="cp-said" role="alert">{error}</p>}
          <p class="cp-foot">{appName} gets only the name you pick.</p>
        </>}
    </Popover>
  );
}
