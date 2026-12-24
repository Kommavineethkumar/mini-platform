// Saved: pages kept on this device, with the ones the person stopped in first.
import { Button, IconButton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { keptPicture } from "../api";
import type { SavedPage } from "../core/types";
import { Sun } from "./marks";
import { Filter, has, LONG } from "./Filter";
import { keyOf, type Reading } from "./params";
import { Heading, Row } from "./Row";
import { Rows } from "./Rows";
import type { State, Store } from "./store";
import { mine, savedGroup, savedTime, savedWhere, type SavedGroup } from "./words";

const covers = new Map<string, string | null>();
/** The page's own picture, or the first letter of its site in the reading face. */
function Cover({ page }: { page: SavedPage }) {
  const key = page.cover === undefined ? null : `${page.id}:${page.cover}:${page.savedAt}`;
  const [src, setSrc] = useState<string | null>(key ? covers.get(key) ?? null : null);
  useEffect(() => {
    if (!key || page.cover === undefined || covers.has(key)) { setSrc(key ? covers.get(key) ?? null : null); return; }
    let live = true;
    void keptPicture(page.id, page.cover).then((p) => { if (covers.size > 200) covers.clear(); covers.set(key, p); if (live) setSrc(p); });
    return () => { live = false; };
  }, [key]);
  return src ? <img class="cover" src={src} alt="" /> : <span class="cover letter" aria-hidden="true">{[...page.site.trim()][0]?.toLocaleUpperCase() ?? ""}</span>;
}

const GROUPS: [SavedGroup, string][] = [["left", "Left off"], ["unread", "Not started"], ["done", "Finished"]];

export function SavedTab({ store, state, reading, onOpen }: { store: Store; state: State; reading: Reading | null; onOpen: (p: SavedPage) => void }) {
  const [query, setQuery] = useState("");
  const now = reading && keyOf(reading), saved = mine(state.saved);
  if (!saved.length) return (
    <div class="end blank">
      <Sun done={0.5} size={56} />
      <h2 class="end-title">No saved pages yet</h2>
      <p class="end-sub">Press Save while you read a post, or use Add with the address of any page. Its text and pictures stay on this device, so it opens without a connection.</p>
    </div>
  );
  const found = query.trim() ? saved.filter((p) => has(query, p.title, p.site, p.byline, p.excerpt)) : saved;
  return (
    <>
      {saved.length > LONG && <Filter value={query} onChange={setQuery} label="Search saved pages" />}
      <Rows>
        {GROUPS.map(([id, title]) => {
          const pages = found.filter((p) => savedGroup(p) === id);
          return pages.length > 0 && (
            <section key={id} class="group" aria-labelledby={`saved-${id}`}>
              <Heading id={`saved-${id}`} title={title} />
              {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
              <ul role="list">
                {pages.map((p) => {
                  const key = keyOf({ kind: "page", id: p.id });
                  return (
                    <Row key={p.id} id={key} title={p.title} current={now === key} dim={id === "done"} side={<Cover page={p} />} onOpen={() => onOpen(p)}
                      end={<div class="row-end"><IconButton icon="trash" label={`Remove ${p.title}`} title="Remove" size={14} onClick={() => void store.remove(p)} /></div>}>
                      <p class="row-facts"><span>{p.site}</span><span>{savedTime(p)}</span></p>
                      <p class="row-where">{savedWhere(p)}</p>
                      {id === "left" && <span class="reached" aria-hidden="true"><i style={{ transform: `scaleX(${p.progress ?? 0})` }} /></span>}
                    </Row>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </Rows>
      {!found.length && <div class="end blank" role="status"><p class="end-title">No saved page matches</p><p class="end-sub">{`Nothing has “${query.trim()}” in its title or site.`}</p><Button onClick={() => setQuery("")}>Clear search</Button></div>}
    </>
  );
}
