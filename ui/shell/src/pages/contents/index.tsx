// The contents of a project (labs.projects; docs/design/projects.md, "Contents"): everything in it on one page, like the contents page
// of a book. Chapters by kind, a line for each thing, dots, and one plain fact at the end. The dots of a PDF are filled in as far as it
// was read. The pure part is state/projectContents.ts; a press and a menu do what the sidebar's own rows do.
import * as MINI from "@mini/types/appIds";
import "./contents.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Empty, Field, Icon, IconButton, MenuItem, MenuSep, PageHead, Popover } from "@mini/kit";
import { sidebarCreateLabel } from "@mini/types";
import { api } from "../../api/client";
import { sidebarCommand } from "../../frame/sidebar/commands";
import { shareMenuFor } from "../../frame/sidebar/projectMenu";
import { AddThings, type PanelAt } from "../../frame/sidebar/ProjectPanels";
import { makeHere } from "../../frame/sidebar/ProjectMake";
import { openShared } from "../../frame/sidebar/ProjectShare";
import { EntryMenu, type MenuAt, SnoozeMenu } from "../../frame/sidebar/rows";
import { SnoozePicker } from "../../frame/sidebar/SnoozePicker";
import { categoryIcon } from "../../state/launcher";
import { AGENT_APP } from "../../state/labs";
import { labProjects } from "../../state/labSignals";
import { type Chapter, chaptersOf, type Facts, factOf, FILTER_FROM, type Line, linesOf, listWords, narrow, noFacts, wantedFor } from "../../state/projectContents";
import { askFacts } from "../../state/projectFacts";
import { appColor, byId, projectColor, type Project } from "../../state/projects";
import { bareId, NOTES_APP } from "../../state/projectShare";
import { shareTarget, teamShares } from "../../state/projectShareStore";
import { currentProject, enterProject, onlyYou, openKept, projects, projectsLocked, removeFromProject } from "../../state/projectsStore";
import { appName, entries } from "../../state/sidebar";
import { activeContext, appById } from "../../state/store";
import { type PageProps, shellToast } from "../common/shell";
import { Body, Page } from "../common/ui";

export function ContentsPage(props: PageProps) {
  if (!labProjects.value) {
    return (
      <Page><Body max={760}>
        <PageHead icon="book" title="Contents" />
        <Empty level={2} icon="book" title="Projects is a lab" sub="Turn it on in Settings, Labs, to see what is in a project."
          action={<Button onClick={() => props.navigate("settings", { section: "labs" })}>Open Labs</Button>} />
      </Body></Page>
    );
  }
  const id = typeof props.params?.sub === "string" ? props.params.sub : "";
  const p = projectsLocked.value ? undefined : byId(projects.value, id);
  if (!p) {
    return (
      <Page><Body max={760}>
        <PageHead icon="book" title="Contents" />
        {projectsLocked.value
          ? <Empty level={2} icon="book" title="Your projects were saved by a newer Mini" sub="Update Mini to see them." />
          : <Empty level={2} icon="book" title="This project is not here" sub="It was deleted, or it is in another workspace." />}
      </Body></Page>
    );
  }
  return <Contents key={p.id} p={p} />;
}

/** What the apps say of these lines, as it comes. Asked again when something is opened, closed, added or taken out. */
function useFacts(lines: readonly Line[]): Facts {
  const [facts, setFacts] = useState<Facts>(noFacts);
  const may = onlyYou.value;
  const w = wantedFor(lines), any = may && (w.reader || w.tasks || w.folders.length > 0);
  const key = any ? `${JSON.stringify(w)}|${lines.map((l) => (l.open ? `${l.key}+` : l.key)).sort().join("|")}` : "";
  useEffect(() => {
    if (!any) return;
    let live = true;
    void api.actions().then((actions) => live ? askFacts(w, actions, api.invoke, activeContext.peek(), (part) => {
      if (live) setFacts((f) => ({ ...f, ...part, ...(part.changed ? { changed: new Map([...f.changed, ...part.changed]) } : {}) }));
    }) : undefined).catch(() => {});
    return () => { live = false; };
  }, [key]);
  return may ? facts : noFacts;
}

const under = (el: Element) => { const r = el.getBoundingClientRect(); return { x: Math.max(8, r.left), y: r.bottom + 4 }; };
type Place = { x: number; y: number };

function Contents({ p }: { p: Project }) {
  const [q, setQ] = useState(""), [latest, setLatest] = useState(false);
  const [adding, setAdding] = useState<PanelAt | null>(null), [more, setMore] = useState<Place | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null), [kept, setKept] = useState<(Place & { line: Line }) | null>(null);
  /** The one line that Tab stops at; the arrows move it. */
  const [at, setAt] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const names = onlyYou.value;
  const all = linesOf(p, entries.value, names);
  const facts = useFacts(all);
  const filter = all.length > FILTER_FROM;
  const chapters = chaptersOf(filter ? narrow(all, q) : all, latest);
  const shown = chapters.flatMap((c) => c.lines);
  // What the team has, only where the sidebar has read it already.
  const team = p.team && shareTarget.value?.project === bareId(p.team) && teamShares.value.state !== "off" ? teamShares.value.list : [];
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shared = filter && words.length ? team.filter((s) => words.every((w) => s.title.toLowerCase().includes(w))) : team;
  const keys = [...shown.map((l) => l.key), ...shared.map((s) => `team:${s.id}`)];
  const stop = keys.includes(at) ? at : keys[0];
  const now = Date.now();

  const openLine = (l: Line) => { if (l.live) void sidebarCommand(l.live, "activate"); else void openKept(p.id, l.item, (e) => sidebarCommand(e, "activate")); };
  const menuOf = (l: Line, x: number, y: number) => { if (l.live) setMenu({ e: l.live, x, y, project: p.id }); else setKept({ line: l, x, y }); };
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || !(ev.target instanceof HTMLElement)) return;
    const row = ev.target.closest<HTMLElement>("[data-line]");
    if (!row) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-line]") ?? [])], i = rows.indexOf(row);
    const to = ev.key === "ArrowDown" ? rows[i + 1] : ev.key === "ArrowUp" ? rows[i - 1] : ev.key === "Home" ? rows[0] : ev.key === "End" ? rows.at(-1) : undefined;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    ev.preventDefault();
    to?.querySelector<HTMLElement>(".pc-open")?.focus();
  };
  const copy = () => { void navigator.clipboard.writeText(listWords(p, chaptersOf(all, latest))).then(() => shellToast("List copied"), () => shellToast("Mini could not access the clipboard.", undefined, "error")); };
  const elsewhere = currentProject.value?.id !== p.id;

  return (
    <Page>
      <Body max={720} pad="var(--sp-8) var(--sp-6)" gap={0}>
        <div class="pc" style={{ "--pj": projectColor(p) }}>
          <header class="pc-head">
            <h1 class="pc-name" dir="auto">{p.name}</h1>
            {p.about && <p class="pc-about" dir="auto">{p.about}</p>}
            <div class="pc-tools">
              <Button kind="primary" icon="plus" haspopup="dialog" expanded={!!adding} onClick={(e) => setAdding({ id: p.id, ...under(e.currentTarget as Element) })}>Add…</Button>
              {all.length > 1 && <Button kind="ghost" pressed={latest} title="What was added last comes first" onClick={() => setLatest(!latest)}>Latest first</Button>}
              {(elsewhere || (names && all.length > 0)) && <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => setMore(under(e.currentTarget as Element))} />}
              {filter && <div class="pc-filter"><Field icon="search" ariaLabel={`Filter what is in ${p.name}`} placeholder="Filter by name" value={q} onInput={setQ} /></div>}
            </div>
          </header>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the lines' own buttons, which take Enter themselves */}
          <div ref={list} class="pc-list" onKeyDown={onKeyDown}>
            {chapters.map((c) => (
              <ChapterOf key={c.id} c={c} facts={facts} now={now} stop={stop} onStop={setAt} onOpen={openLine} onMenu={menuOf} onTakeOut={(l) => removeFromProject(p.id, new Set([l.key]))} />
            ))}
            {shared.length > 0 && (
              <section class="pc-chapter" aria-labelledby="pc-team">
                <h2 id="pc-team">Shared with the team</h2>
                <ul>
                  {shared.map((s) => {
                    const key = `team:${s.id}`, who = s.mine ? "from you" : `from ${s.by.split(" ")[0]}`;
                    return (
                      <li key={key} class="pc-line" data-line="">
                        <button type="button" class="pc-open" tabIndex={stop === key ? 0 : -1} onFocus={() => setAt(key)} onClick={() => void openShared(s)}>
                          <span class="pc-title" dir="auto">{s.title}</span><span class="pc-dots" aria-hidden="true" /><span class="sr-only">, </span><span class="pc-fact">{who}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
          {filter && words.length > 0 && <p class={keys.length ? "sr-only" : "pc-none"} role="status">{keys.length ? `${keys.length} shown` : "Nothing in this project has those words."}</p>}
          {!all.length && !team.length && <Starters p={p} />}
        </div>
      </Body>
      {adding && <AddThings at={adding} onClose={() => setAdding(null)} />}
      {more && (
        <Popover x={more.x} y={more.y} width={200} label="More" onClose={() => setMore(null)}>
          {elsewhere && <MenuItem icon="folder" onClick={() => { setMore(null); enterProject(p.id); }}>Show in the sidebar</MenuItem>}
          {names && all.length > 0 && <MenuItem icon="copy" onClick={() => { setMore(null); copy(); }}>Copy as a list</MenuItem>}
        </Popover>
      )}
      {menu && !menu.snooze && <EntryMenu m={menu} onClose={() => setMenu(null)} onSnooze={setMenu} />}
      {menu?.snooze && !menu.pick && <SnoozeMenu e={menu.e} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onPick={() => setMenu({ ...menu, pick: true })} />}
      {menu?.snooze && menu.pick && <SnoozePicker e={menu.e} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onBack={() => setMenu({ ...menu, pick: false })} />}
      {kept && <KeptMenu p={p} at={kept} onClose={() => setKept(null)} onOpen={() => openLine(kept.line)} />}
    </Page>
  );
}

/** The menu of a thing that no app lists now: what the sidebar has beside such a row. */
function KeptMenu({ p, at, onClose, onOpen }: { p: Project; at: Place & { line: Line }; onClose: () => void; onOpen: () => void }) {
  const share = shareMenuFor(p, at.line.item);
  return (
    <Popover x={at.x} y={at.y} width={220} label={at.line.title} onClose={onClose}>
      <MenuItem icon="popout" onClick={() => { onClose(); onOpen(); }}>Open</MenuItem>
      {share && <MenuItem icon="users" onClick={() => { onClose(); share.run(); }}>{share.words}</MenuItem>}
      <MenuSep />
      <MenuItem icon="folder" onClick={() => { onClose(); removeFromProject(p.id, new Set([at.line.key])); }}>Take out of {p.name}</MenuItem>
    </Popover>
  );
}

function ChapterOf({ c, facts, now, stop, onStop, onOpen, onMenu, onTakeOut }: { c: Chapter; facts: Facts; now: number; stop?: string; onStop: (key: string) => void; onOpen: (l: Line) => void; onMenu: (l: Line, x: number, y: number) => void; onTakeOut: (l: Line) => void }) {
  return (
    <section class="pc-chapter" aria-labelledby={`pc-${c.id}`}>
      <h2 id={`pc-${c.id}`}>{c.title}</h2>
      <ul>
        {c.lines.map((l) => {
          const fact = factOf(l, facts, now), app = appById.value.get(l.item.appId), tab = stop === l.key ? 0 : -1;
          return (
            <li key={l.key} class="pc-line" data-line="" style={{ "--app": appColor(l.item.appId) }} onContextMenu={(ev) => { ev.preventDefault(); onMenu(l, ev.clientX, ev.clientY); }}>
              <button type="button" class="pc-open" tabIndex={tab} onFocus={() => onStop(l.key)} onClick={() => onOpen(l)}
                onKeyDown={(ev) => {
                  if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) { ev.preventDefault(); const at = under(ev.currentTarget); onMenu(l, at.x, at.y); }
                  // As in the sidebar: a thing that is not listed is taken out with Delete, with an Undo.
                  else if (!l.live && (ev.key === "Delete" || ev.key === "Backspace")) { ev.preventDefault(); onTakeOut(l); }
                }}>
                <span class="pc-icon" title={appName(l.item.appId)}><AppIcon src={api.iconUrl(l.item.appId)} size={16} fallback={app ? categoryIcon(app) : "box"} /></span>
                <span class="pc-title" dir="auto">{l.title}</span>
                <span class="pc-dots" aria-hidden="true">{fact.read !== undefined && <i style={{ width: `${Math.round(fact.read * 100)}%` }} />}</span>
                {fact.words && <><span class="sr-only">, </span><span key={fact.words} class="pc-fact num">{fact.words}</span></>}
              </button>
              <button type="button" class="pc-more" tabIndex={tab} aria-label={`More for ${l.title}`} title="More" aria-haspopup="menu" onClick={(e) => { const at = under(e.currentTarget); onMenu(l, at.x, at.y); }}><Icon name="more" size={14} /></button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Nothing in it yet: a few things to begin with. What they make goes in the project. */
function Starters({ p }: { p: Project }) {
  const begin = [NOTES_APP, MINI.browser, AGENT_APP].flatMap((id) => {
    const app = appById.value.get(id), words = app?.enabled ? sidebarCreateLabel(app.manifest) : null;
    return words ? [{ id, words }] : [];
  });
  return (
    <div class="pc-empty">
      <p>Nothing in {p.name} yet. {begin.length > 0 ? "Add what you have, or start something here." : "Add a page, a note or a file to begin."}</p>
      {begin.length > 0 && <div class="pc-begin">{begin.map((b) => <Button key={b.id} size="sm" onClick={() => makeHere(p, b.id)}>{b.words}</Button>)}</div>}
    </div>
  );
}
