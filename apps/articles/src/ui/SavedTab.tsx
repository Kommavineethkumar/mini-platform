// Saved: pages kept on this device, with the ones the person stopped in first.
import { IconButton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { keptPicture } from "../api";
import type { SavedPage } from "../core/types";
import { Sun } from "./marks";
import { keyOf, type Reading } from "./params";
import { Heading, HeadButton, Row } from "./Row";
import { Rows } from "./Rows";
import { SavedMenu } from "./SavedMenu";
import type { State, Store } from "./store";
import { topicsOfPage } from "./topics/model";
import { TopicNames } from "./topics/TopicBar";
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
  const now = reading && keyOf(reading), saved = mine(state.saved);
  if (!saved.length) return (
    <div class="end blank">
      <Sun done={0.5} size={56} />
      <h2 class="end-title">No saved pages yet</h2>
      <p class="end-sub">Press Save while you read a post, or use Add with the address of any page. Its text and pictures stay on this device, so it opens without a connection.</p>
    </div>
  );
  return (
      <Rows keys={GROUPS.flatMap(([id]) => saved.filter((p) => savedGroup(p) === id)).map((p) => keyOf({ kind: "page", id: p.id }))}>
        {GROUPS.map(([id, title]) => {
          const pages = saved.filter((p) => savedGroup(p) === id);
          return pages.length > 0 && (
            <section key={id} class="group" aria-labelledby={`saved-${id}`}>
              <Heading id={`saved-${id}`} title={title} end={id === "done" && pages.length > 1 && <HeadButton label={`Remove all ${pages.length} finished pages`} onClick={() => void store.removeAll(pages)}>Remove all</HeadButton>} />
              {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
              <ul role="list">
                {pages.map((p) => {
                  const key = keyOf({ kind: "page", id: p.id });
                  return (
                    <Row key={p.id} id={key} title={p.title} current={now === key} dim={id === "done"} side={<Cover page={p} />} onOpen={() => onOpen(p)}
                      end={<div class="row-end"><IconButton icon="trash" label={`Remove ${p.title}`} title="Remove" size={14} onClick={() => void store.remove(p)} /><SavedMenu store={store} page={p} /></div>}>
                      <p class="row-facts"><span>{p.site}</span><span>{savedTime(p)}</span><TopicNames topics={state.topics} ids={topicsOfPage(state.topics, p, state.sites)} /></p>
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
  );
}
