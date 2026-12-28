// The home page while the window is in a project (labs.projects, docs/design/home.md): the project's head in place of the greeting,
// what to start in it, and its things as a card per app. What is on the cards is state/homeProject.ts, and what
// changed in it since the person was last here is state/homeVisit.ts; frame/Home.tsx puts these between the question and the apps. A
// row does what the project's row in the sidebar does, and what is started here goes in it.
import { useRef, useState } from "preact/hooks";
import { AppIcon, Button, Icon, LinkButton, ago } from "@mini/kit";
import { api } from "../api/client";
import { useMoreRows } from "../pages/common/hooks";
import { heldTitle, heldWhen, projectCards, type ProjectCard } from "../state/homeProject";
import { visit } from "../state/homeProjectsNewsStore";
import { newsCount, newsOf } from "../state/homeVisit";
import { BROWSER_APP, NOTES_APP } from "../state/labs";
import { insideWords, itemKey, type Held, type Project } from "../state/projects";
import { openProjectPage, projectHere } from "../state/projectPage";
import { expectMade, leaveProject, openKept } from "../state/projectsStore";
import { appName, entries, now } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { appById, failToast } from "../state/store";
import { HomeSection, menuProps, type OnMenu } from "./HomeSection";
import { sidebarCommand, sidebarCreate } from "./sidebar/commands";
import { canAskAboutProject, startChat } from "./sidebar/projectAsk";
import { mayMake } from "../state/teamWrites";
import { ProjectTile } from "./sidebar/Projects";
import { canStartTerminal, startTerminal } from "./sidebar/projectSetup";
import { EntryIcon } from "./sidebar/rows";
import "./homeProject.css";

/** In place of the greeting: the project, what it is for or what is in it, and the way out. */
export function ProjectHello({ p }: { p: Project }) {
  const line = p.about ?? (p.items.length ? insideWords(p, appName) : "");
  return (
    <header class="home-head home-project">
      <ProjectTile p={p} size={40} />
      <div class="home-hello">
        <h2 class="home-hi">{p.name}</h2>
        {line && <p class="home-date home-about" title={line}>{line}</p>}
        {projectHere.value && <LinkButton size="inline" onClick={openProjectPage}>Open the project page</LinkButton>}
      </div>
      <Button size="sm" kind="ghost" onClick={leaveProject}>Show everything</Button>
    </header>
  );
}

/** Under the greeting while the window is in a team's project: which one, and the way to its page. */
export function ProjectPageLine() {
  const p = projectHere.value;
  if (!p) return null;
  return (
    <p class="home-inproject">
      <Icon name="flag" size={14} /><b title={p.name}>{p.name}</b>
      <LinkButton size="inline" onClick={openProjectPage}>Open the project page</LinkButton>
    </p>
  );
}

/** Up to three things to start in the project, of the apps that are here. */
export function ProjectStart({ p }: { p: Project }) {
  const has = (id: string) => !!appById.value.get(id)?.enabled;
  const env = p.env?.folder && canStartTerminal(p.env) ? p.env : null;
  const chat = canAskAboutProject(), note = !env && has(NOTES_APP) && mayMake(NOTES_APP), tab = has(BROWSER_APP);
  if (!chat && !env && !note && !tab) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a form; a fieldset brings a form's box and disabled semantics
    <div class="home-start" role="group" aria-label={`Start in ${p.name}`}>
      {chat && <Button size="sm" title="A chat with this project attached" onClick={() => startChat(p)}>New chat</Button>}
      {env && <Button size="sm" title={`A terminal in ${env.folder}`} onClick={() => void startTerminal(p, env)}>New terminal</Button>}
      {note && <Button size="sm" onClick={() => { expectMade(p.id, NOTES_APP); void sidebarCreate(NOTES_APP); }}>New note</Button>}
      {/* The Browser lists no "New" of its own for the sidebar, so its tab is made as the command bar makes one,
          with the command bar's code loaded on the press as its own rows do. */}
      {tab && <Button size="sm" onClick={() => { expectMade(p.id, BROWSER_APP); void import("./palette/makeRun").then((m) => m.runMake({ make: "tab" }), failToast); }}>New tab</Button>}
    </div>
  );
}

/** "Changed 2 h ago", "Changed yesterday". A date keeps its capital. */
const changedWords = (at: number): string => `Changed ${ago(at, now.value).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}`;

function Thing({ p, h, onMenu }: { p: Project; h: Held; onMenu: OnMenu }) {
  const title = heldTitle(h), when = heldWhen(h), news = newsOf(visit.value, h), live = h.live;
  return (
    <li>
      <button type="button" class="home-row" data-news={news === null ? undefined : ""} title={title} {...(live ? menuProps(live, onMenu) : {})}
        onClick={() => { if (live) void sidebarCommand(live, "activate"); else void openKept(p.id, h.item, (e) => sidebarCommand(e, "activate")); }}>
        <span class="home-row-icon"><EntryIcon e={live ?? ({ appId: h.item.appId, id: h.item.id, kind: h.item.kind, title } as SbEntry)} size={16} agentMark={false} /></span>
        <span class="home-row-title">{title}</span>
        {news !== null ? <span class="home-row-sub home-changed">{news === "new" ? "New" : changedWords(news)}</span>
          : when !== null && <span class="home-row-sub">{when === "open" ? "Open" : ago(when, now.value)}</span>}
      </button>
    </li>
  );
}

function Card({ p, card, onMenu }: { p: Project; card: ProjectCard; onMenu: OnMenu }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, card.shown);
  const n = card.held.length, more = n - card.shown, news = newsCount(visit.value, card.held);
  return (
    <li class="home-card" data-app={card.appId} data-wide={card.wide ? "" : undefined} style={{ "--app": card.color, "--share": `${Math.round(card.share * 100)}%` }}>
      <div class="home-card-head">
        <AppIcon src={api.iconUrl(card.appId)} size={18} fallback="box" />
        <h4 class="home-card-name">{card.name}</h4>
        <span class="home-card-n">{n}<span class="sr-only">{n === 1 ? " thing" : " things"}</span>{news && ` · ${news}`}</span>
      </div>
      <ul ref={list} class="home-card-rows">{(all ? card.held : card.held.slice(0, card.shown)).map((h) => <Thing key={itemKey(h.item)} p={p} h={h} onMenu={onMenu} />)}</ul>
      {more > 0 && <Button size="sm" kind="ghost" class="home-card-more" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}
    </li>
  );
}

/** What is in the project, a card per app, or one line while there is nothing. */
export function InProject({ p, onMenu }: { p: Project; onMenu: OnMenu }) {
  if (!p.items.length) return <p class="home-none">Nothing in it yet. Start something above, or open the sidebar's plus to add what you have.</p>;
  const cards = projectCards(p, entries.value, appName, visit.value);
  if (!cards.length) return null;
  return (
    <HomeSection title="In this project" name="project">
      <ul class="home-cards">{cards.map((c) => <Card key={c.appId} p={p} card={c} onMenu={onMenu} />)}</ul>
    </HomeSection>
  );
}
