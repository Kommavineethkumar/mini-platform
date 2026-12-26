// Collections (Labs): the page of all of them. Each stands as a pocket with its own files looking out of it; below, ways to begin that are
// worked out from what is in the workspace.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, Field, Icon, IconButton } from "@mini/kit";
import type { Clock } from "../finder/dates";
import { starters, type FileFact } from "../finder/model";
import { fold } from "../finder/words";
import type { Names } from "../flags/model";
import { useRowMenu } from "../handoff/useRowMenu";
import { Cover, coverOf, type Shown } from "./Cover";
import { plural, type ColourId, type Collection, type IconId } from "./model";
import { matching, NO_RULES, rulesWords, type Rules } from "./rules";
import type { Acts } from "./useCollections";

export interface HomeHost {
  list: readonly Collection[];
  faceOf: (c: Collection) => { count: number; shown: Shown[] };
  clock: Clock;
  names: Names;
  /** What is in the workspace, once it was looked through. */
  files?: readonly FileFact[];
  looking: boolean;
  /** The ones that are kept could not be read. */
  failed: boolean;
  covered: boolean;
  acts: Acts;
  open: (c: Collection) => void;
  again: () => void;
  close: () => void;
}
const SEARCH_FROM = 9;
const LOOKS: { colour: ColourId; icon: IconId }[] = [{ colour: "teal", icon: "cal" }, { colour: "orange", icon: "doc" }, { colour: "violet", icon: "box" }];
/** The icons finder/ gives its ways to begin, as a collection has them. */
const ICON: Record<string, IconId> = { clock: "cal", doc: "doc", image: "image", grid: "chart", box: "box", present: "chart", play: "play" };

export function Home({ host }: { host: HomeHost }) {
  const { list, files, acts, clock } = host, box = useRef<HTMLElement>(null), [query, setQuery] = useState(""), wanted = fold(query.trim());
  const shown = useMemo(() => list.filter((c) => !wanted || fold(`${c.name} ${c.words ?? ""}`).includes(wanted)), [list, wanted]);
  const begin = useMemo(() => files && list.length < 4 ? starters(files, clock).flatMap((s, n) => {
    const rules: Rules = { ...NO_RULES, kinds: s.kinds, ...(s.when ? { when: s.when } : {}), ...(s.size ? { size: s.size } : {}) }, same = JSON.stringify(rules);
    if (list.some((c) => c.rules && JSON.stringify({ ...NO_RULES, ...c.rules }) === same)) return [];
    const look = LOOKS[n % LOOKS.length] ?? LOOKS[0];
    return [{ ...s, rules, colour: look?.colour ?? "blue" as const, icon: ICON[s.icon] ?? look?.icon ?? "layers" as const, face: coverOf(matching(files, rules, clock, new Map()).sort((a, b) => b.mtime - a.mtime).slice(0, 40).map((f) => ({ ...f, kind: "file" }))) }];
  }) : [], [files, list, clock]);
  const menu = useRowMenu<Collection & { path: string }>({
    workspace: "", shown: useMemo(() => shown.map((c) => ({ ...c, path: c.id })), [shown]), point: () => {},
    rows: (c) => [[{ key: "open", label: "Open", icon: "layers", onSelect: () => host.open(c) }, { key: "edit", label: "Edit…", icon: "edit", onSelect: () => acts.edit(c) }], [{ key: "delete", label: "Delete collection", sub: "Its files stay", icon: "trash", onSelect: () => acts.remove(c) }]],
  });
  useEffect(() => { (box.current?.querySelector<HTMLElement>(".coll-card-open") ?? box.current?.querySelector<HTMLElement>(".btn.primary"))?.focus({ preventScroll: true }); }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const card = e.target instanceof Element ? e.target.closest<HTMLElement>(".coll-card") : null;
    if (menu.onKey(e, card?.dataset.flipKey)) return;
    if (e.key === "Escape") { e.preventDefault(); host.close(); return; }
    if (!card || !/^(Arrow(Down|Up|Left|Right)|Home|End|Delete)$/.test(e.key)) return;
    e.preventDefault();
    if (e.key === "Delete") { const c = list.find((x) => x.id === card.dataset.flipKey); if (c) { acts.remove(c); setTimeout(() => (box.current?.querySelector<HTMLElement>(".coll-card-open") ?? box.current?.querySelector<HTMLElement>(".btn.primary"))?.focus(), 60); } return; }
    const cards = [...(box.current?.querySelectorAll<HTMLElement>(".coll-card") ?? [])], at = cards.indexOf(card), top = cards[0]?.offsetTop, across = Math.max(1, cards.filter((x) => x.offsetTop === top).length);
    const to = e.key === "Home" ? 0 : e.key === "End" ? cards.length - 1 : at + (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" ? across : -across);
    cards[to]?.querySelector<HTMLElement>("button")?.focus();
  };
  return <section ref={box} class={`coll-home${host.covered ? " hidden-narrow" : ""}`} aria-label="Collections" data-mini-region="collections" data-mini-region-label="Collections" onKeyDown={onKey} onContextMenu={menu.onMenu}>
    <header class="coll-top"><h2>Collections</h2>{list.length > 0 && <span class="coll-count">{list.length.toLocaleString("en-US")}</span>}<span class="toolbar-grow" />
      {list.length >= SEARCH_FROM && <Field icon="search" ariaLabel="Find a collection" placeholder="Find a collection" value={query} onInput={setQuery} width={200} />}
      {list.length > 0 && <Button kind="primary" size="sm" icon="plus" haspopup="dialog" onClick={() => acts.newOne()}>New collection</Button>}
      <IconButton icon="x" label="Close collections" onClick={host.close} /></header>
    <div class="coll-body mini-scroll-fade">
      {host.failed ? <EmptyPanel kind="error" title="Files could not read your collections" body="They are still kept. Try again in a moment." action={{ label: "Try again", icon: "refresh", onClick: host.again }} />
        : !list.length ? <EmptyPanel class="coll-hero" level={3} art={<span class="coll-hero-art"><Cover colour="violet" icon="star" shown={[]} art /><Cover colour="blue" icon="layers" shown={[]} art /><Cover colour="orange" icon="book" shown={[]} art /></span>} title="Keep files together, wherever they are"
          body="A collection holds files and folders from anywhere. They stay in their folders, and one file can be in several." action={{ label: "New collection", icon: "plus", onClick: () => acts.newOne() }} />
        : <ul class="coll-grid">{shown.map((c) => {
          const face = host.faceOf(c);
          return <li key={c.id} class="coll-card" data-flip-key={c.id} data-colour={c.colour}>
            <button type="button" class="coll-card-open" onClick={() => host.open(c)}><Cover colour={c.colour} icon={c.icon} shown={face.shown} />
              <span class="coll-card-name"><bdi>{c.name}</bdi></span>
              <span class="coll-card-sub"><span>{face.count ? plural(face.count, "item") : "Empty"}</span>{c.rules && <span class="coll-self" title={rulesWords(c.rules, clock, host.names)}><Icon name="wand" size={11} />Fills itself</span>}</span>
              {c.words && <span class="coll-card-words"><bdi>{c.words}</bdi></span>}</button>
            <span class="coll-card-more"><IconButton icon="more" size={15} label={`More for ${c.name}`} haspopup="menu" onClick={menu.onMenu} /></span>
          </li>;
        })}</ul>}
      {wanted && !shown.length && <p class="coll-quiet" role="status">No collection is called that.</p>}
      {!wanted && !host.failed && begin.length > 0 && <section class="coll-begin" aria-label="Ways to begin"><h3>{list.length ? "More ways to begin" : "Or begin with one that fills itself"}</h3>
        <div>{begin.map((s) => <button type="button" key={s.label} class="coll-start" onClick={() => acts.newOne([], { name: s.label, colour: s.colour, icon: s.icon, rules: s.rules })}>
          <Cover colour={s.colour} icon={s.icon} shown={s.face} size="tile" /><span><b>{s.label}</b><small>{plural(s.count, "file")}</small></span></button>)}</div></section>}
    </div>
    {menu.layer}
  </section>;
}
