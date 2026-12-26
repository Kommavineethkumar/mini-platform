// Sites: who the person follows. Pressing one shows all of its posts and what can be changed about it.
import { Button, Dialog, Field, Icon, MenuItem, MenuSep, Toggle } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { PAGE_CHANGED } from "../core/net";
import { KINDS, kindOfAll } from "../core/plays";
import type { Post, Site } from "../core/types";
import { openAddress } from "../api";
import { Filter, focusFilter, has, LONG } from "./Filter";
import { Rhythm } from "./marks";
import { MoreMenu } from "./Menu";
import { keyOf, type Reading } from "./params";
import { PostRow } from "./PostRow";
import { Row } from "./Row";
import { Rows } from "./Rows";
import { RowSkeletons } from "./Skeletons";
import type { State, Store } from "./store";
import { topicsOfSite } from "./topics/model";
import { TopicNames } from "./topics/TopicBar";
import { siteSays } from "./wordWords";
import { FROM_PAGE, hostOf, longAgo, rhythmWords } from "./words";

/** Why nothing comes from a site at the moment, in one line. */
export function problemWords(site: Site): string | null {
  if (!site.problem) return null;
  return `${site.problem.replace(/[.\s]+$/, "")}.${site.okAt ? ` It last ${site.problem === PAGE_CHANGED ? "found them" : "answered"} ${longAgo(site.okAt)}.` : ""}`;
}
const Problem = ({ site }: { site: Site }) => { const why = problemWords(site); return why ? <p class="problem"><Icon name="warn" size={13} /><span>{why}</span></p> : null; };

const KindOf = ({ posts }: { posts: Post[] | undefined }) => { const kind = kindOfAll(posts); return kind ? <span>{KINDS[kind]}</span> : null; };
const OFFLINE = {
  read: "Their text and pictures stay on this device.",
  watch: "Their descriptions and pictures stay on this device. Watching needs a connection.",
  hear: "Their notes and pictures stay on this device. Listening needs a connection.",
} as const;

export function SitesTab({ store, state, onSite }: { store: Store; state: State; onSite: (s: Site) => void }) {
  const [query, setQuery] = useState("");
  const sites = [...state.sites].sort((a, b) => a.title.localeCompare(b.title)).filter((s) => !query.trim() || has(query, s.title, hostOf(s.home)));
  const ids = state.sites.map((s) => s.id).join();
  useEffect(() => { for (const s of sites.slice(0, 40)) store.want(s.id); }, [ids]);
  return (
    <>
      {state.sites.length > LONG && <Filter value={query} onChange={setQuery} label="Search sites" />}
      <Rows keys={sites.map((s) => `site:${s.id}`)}>
        {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
        <ul role="list" class="group sites">
          {sites.map((s) => (
            <Row key={s.id} id={`site:${s.id}`} title={s.title} side={<Rhythm posts={state.bySite[s.id]} />} onOpen={() => onSite(s)}>
              <p class="row-facts"><KindOf posts={state.bySite[s.id]} /><span>{rhythmWords(s, state.bySite[s.id])}</span>{s.offline && <span>Ready offline</span>}<TopicNames topics={state.topics} ids={topicsOfSite(state.topics, s.id)} /></p>
              <Problem site={s} />
            </Row>
          ))}
        </ul>
      </Rows>
      {!sites.length && <div class="end blank" role="status"><p class="end-title">No site matches</p><Button onClick={() => { focusFilter(); setQuery(""); }}>Clear search</Button></div>}
    </>
  );
}

function Rename({ site, onClose, onSave }: { site: Site; onClose: () => void; onSave: (title: string) => void }) {
  const [title, setTitle] = useState(site.title);
  const save = () => { const t = title.trim(); if (t) onSave(t); };
  return (
    <Dialog title="Rename site" width={380} typed={[title]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!title.trim()} onClick={save}>Save name</Button></>}>
      <Field label="Name" value={title} onInput={setTitle} onEnter={save} autoFocus />
    </Dialog>
  );
}

export function SitePage({ store, state, site, reading, onOpen, onBack }: { store: Store; state: State; site: Site; reading: Reading | null; onOpen: (p: Post) => void; onBack: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const posts = state.bySite[site.id];
  const now = reading && keyOf(reading), says = siteSays(state.words, site.id);
  useEffect(() => { store.want(site.id); }, [site.id, posts === undefined]);
  return (
    <div class="site mini-settle-sm" key={site.id}>
      <div class="site-bar">
        <Button kind="ghost" size="sm" icon="left" onClick={onBack}>Back to sites</Button>
        <span class="grow" />
        <MoreMenu label="Site options" text="Site options">{(close) => <>
          <MenuItem icon="refresh" onClick={() => { close(); void store.checkSite(site); }}>Look for new posts</MenuItem>
          <MenuItem icon="check" disabled={!posts?.some((p) => !p.readAt)} onClick={() => { close(); void store.markAll(posts); }}>Mark all as read</MenuItem>
          <MenuItem icon="globe" onClick={() => { close(); void openAddress(site.home); }}>Open the site</MenuItem>
          <MenuItem icon="edit" onClick={() => { close(); setRenaming(true); }}>Rename</MenuItem>
          <MenuItem icon="tag" onClick={() => { close(); store.set({ filing: { kind: "sites", id: site.id, title: site.title } }); }}>Put in a topic</MenuItem>
          <MenuItem icon="filter" onClick={() => { close(); store.go({ at: "words", siteId: site.id }); }}>Choose posts by words</MenuItem>
          <MenuSep />
          <MenuItem icon="x" onClick={() => { close(); onBack(); void store.unfollow(site); }}>Unfollow</MenuItem>
        </>}</MoreMenu>
      </div>
      <div class="site-head">
        <div class="head-side"><Rhythm posts={posts} /></div>
        <div>
          <h2 class="site-title" dir="auto">{site.title}</h2>
          <p class="row-facts"><KindOf posts={posts} /><span>{hostOf(site.home)}</span><span>{rhythmWords(site, posts)}</span><TopicNames topics={state.topics} ids={topicsOfSite(state.topics, site.id)} /></p>
          <Problem site={site} />
          {site.via === "page" && !site.problem && <p class="muted">{FROM_PAGE}</p>}
          {says && <p class="site-words">{says} <Button kind="ghost" size="sm" class="to-words words-link" onClick={() => store.go({ at: "words", siteId: site.id })}>Change the words</Button></p>}
          <div class="site-set">
            <div><div>Keep new posts ready offline</div><div class="muted">{OFFLINE[kindOfAll(posts) ?? "read"]}</div></div>
            <Toggle on={!!site.offline} label="Keep new posts ready offline" onChange={(offline) => void store.updateSite(site.id, { offline })} />
          </div>
        </div>
      </div>
      {posts === undefined ? <RowSkeletons n={4} /> : posts.length === 0
        ? <div class="end blank"><p class="end-title">No posts yet</p><p class="end-sub">New ones show here when the site publishes them.</p></div>
        : (
          <Rows keys={posts.map((p) => keyOf({ kind: "post", siteId: p.siteId, id: p.id }))}>
            {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
            <ul role="list" class="group">{posts.map((p) => <PostRow key={p.id} post={p} store={store} current={now === keyOf({ kind: "post", siteId: p.siteId, id: p.id })} onOpen={onOpen} />)}</ul>
          </Rows>
        )}
      {renaming && <Rename site={site} onClose={() => setRenaming(false)} onSave={(title) => { setRenaming(false); void store.updateSite(site.id, { title }); }} />}
    </div>
  );
}
