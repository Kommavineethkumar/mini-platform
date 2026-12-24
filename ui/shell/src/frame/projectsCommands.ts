// Projects in the palette (labs.projects; docs/design/projects.md). Spread into frame/commands.ts; with the lab off none is listed.
import { labProjects } from "../state/labSignals";
import { canCarryProject, carrySheet, currentProject, enterLoose, enterProject, inLoose, leaveProject, newProject, openContents, openEnvSheet, projectPick, projects, projectsLocked } from "../state/projectsStore";
import { askAboutProject, canAskAboutProject } from "./sidebar/projectAsk";
import { canLayOut, openProjectBoard } from "./sidebar/projectBoard";
import { canMakeApp, makeHere } from "./sidebar/ProjectMake";
import { BUILDER_APP } from "../state/builderHook";
import { openPages, pagesOf } from "./sidebar/projectPages";
import { insideWords } from "../state/projects";
import { appName, entries } from "../state/sidebar";
import { isRuntimeWindow, paletteOpen, sidebarSheet, sidebarShown } from "../state/store";

type PaletteRow = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string };
const close = () => { paletteOpen.value = false; };
/** A project is a place in the sidebar: a hidden sidebar comes into view over the page. */
const show = () => { if (!sidebarShown.peek()) sidebarSheet.value = true; };
/** A window of its own (a detached app) lists its apps, not the workspace's projects. */
const on = () => labProjects.value && !projectsLocked.value && !isRuntimeWindow;
const closedPages = () => { const p = currentProject.value; return p ? pagesOf(p, entries.value).closed : []; };
const front = () => entries.value.find((e) => e.selected);
export const PROJECT_OPEN = "projects.open:";

export const PROJECTS_COMMANDS: Record<string, () => void> = {
  "projects.new": () => { close(); if (!on()) return; show(); newProject([], { enter: true, rename: true }); },
  "projects.add": () => { close(); const e = on() ? front() : undefined; if (e) projectPick.value = { rows: [e], x: Math.max(8, window.innerWidth / 2 - 122), y: 120 }; },
  "projects.ask": () => { close(); const p = on() ? currentProject.value : null; if (p && canAskAboutProject()) askAboutProject(p); },
  "projects.board": () => { close(); const p = on() ? currentProject.value : null; if (p) void openProjectBoard(p.id); },
  "projects.app": () => { close(); const p = on() ? currentProject.value : null; if (p && canMakeApp()) makeHere(p, BUILDER_APP); },
  "projects.pages": () => { close(); if (on()) void openPages(closedPages()); },
  "projects.contents": () => { close(); const p = on() ? currentProject.value : null; if (p) openContents(p.id); },
  "projects.environment": () => { close(); const p = on() ? currentProject.value : null; if (p) openEnvSheet(p.id); },
  "projects.carry": () => { close(); const p = on() ? currentProject.value : null; if (p && canCarryProject.value) carrySheet.value = p.id; },
  "projects.loose": () => { close(); if (!on()) return; show(); enterLoose(); },
  "projects.leave": () => { close(); leaveProject(); },
};

export const PROJECTS_PALETTE_COMMANDS: PaletteRow[] = [
  { name: "projects.new", title: "New project", sub: "Group pages, notes and chats that belong together", keywords: ["project", "projects", "group", "folder", "collect", "space"], icon: "plus", available: on },
  { name: "projects.add", get title() { const e = front(); return e && !e.redacted ? `Add ${e.title} to a project…` : "Add this to a project…"; }, sub: "It stays where it is, and can be in several projects", keywords: ["project", "projects", "add", "group", "put", "file"], icon: "folder", available: () => on() && !!front() },
  { name: "projects.ask", get title() { return `Ask the Agent about ${currentProject.value?.name ?? "this project"}…`; }, sub: "It gets the names of what is in it, and you see that before it is sent", keywords: ["project", "ask", "agent", "about", "question"], icon: "agent", available: () => on() && !!currentProject.value && canAskAboutProject() },
  { name: "projects.board", get title() { const p = currentProject.value; return p?.board ? `Open the board of ${p.name}` : `Lay out ${p?.name ?? "this project"} on a board`; }, sub: "A board of your own in Canvas, with what is in the project", keywords: ["project", "board", "canvas", "lay out", "layout", "overview", "arrange"], icon: "lay1", available: () => { const p = currentProject.value; return on() && !!p && canLayOut(p); } },
  { name: "projects.app", get title() { return `New app for ${currentProject.value?.name ?? "this project"}`; }, sub: "Say what you want in Builder. The app goes in the project", keywords: ["project", "new", "app", "make", "build", "builder"], icon: "plus", available: () => on() && !!currentProject.value && canMakeApp() },
  { name: "projects.pages", get title() { return `Open the pages of ${currentProject.value?.name ?? "this project"}`; }, get sub() { const n = closedPages().length; return n === 1 ? "Its closed page comes back as it was" : `Its ${n} closed pages come back as they were`; }, keywords: ["project", "open", "pages", "tabs", "reopen", "restore", "resume", "continue", "closed"], icon: "history", available: () => on() && closedPages().length > 0 },
  { name: "projects.contents", get title() { return `Contents of ${currentProject.value?.name ?? "this project"}`; }, sub: "Everything in it on one page, by kind", keywords: ["project", "contents", "documents", "files", "list", "overview", "index"], icon: "book", available: () => on() && !!currentProject.value },
  { name: "projects.environment", get title() { return `Environment of ${currentProject.value?.name ?? "this project"}…`; }, sub: "How the Agent works in it, its folder, variables and setup", keywords: ["project", "environment", "setup", "set up", "research", "development", "variables", "folder"], icon: "gear", available: () => on() && !!currentProject.value },
  { name: "projects.carry", get title() { return `Copy ${currentProject.value?.name ?? "this project"} to another workspace…`; }, sub: "Its pages and the apps made for it. You see what goes and what stays first", keywords: ["project", "copy", "move", "workspace", "duplicate", "team", "personal"], icon: "copy", available: () => on() && !!currentProject.value && canCarryProject.value },
  { name: "projects.loose", title: "Show what is not in a project", sub: "Only what no project has, ready to be sorted", keywords: ["project", "projects", "loose", "none", "unsorted", "other", "without"], icon: "folder", available: () => on() && !inLoose.value },
  { name: "projects.leave", get title() { return inLoose.value ? "Back to everything" : `Leave ${currentProject.value?.name ?? "this project"}`; }, sub: "Show everything in the sidebar again", keywords: ["project", "projects", "leave", "everything", "all", "back"], icon: "left", available: () => on() && (!!currentProject.value || inLoose.value) },
];

/** One row per project. */
export const projectPaletteCommands = (): PaletteRow[] => (!on() ? [] : projects.value.filter((p) => p.id !== currentProject.value?.id).map((p) => ({
  name: `${PROJECT_OPEN}${p.id}`, title: `Open project: ${p.name}`, sub: p.items.length ? insideWords(p, appName) : "Empty", icon: "folder",
  keywords: ["project", "projects", "open", "go", ...p.name.toLowerCase().split(/\s+/)], available: on,
})));
export function runProjectCommand(name: string): boolean {
  const id = name.slice(PROJECT_OPEN.length);
  close();
  if (!on() || !projects.value.some((p) => p.id === id)) return false;
  show();
  enterProject(id);
  return true;
}
