// Small, pure edits to a draft: what each control in the studio does. Kept apart from the UI so they can be tested.
import { reviveAddon } from "./addonApp";
import { reviveIcon } from "./appIcon";
import { readIcon } from "@mini/draw";
import { reviveVisual } from "./visual";
import { isTeamKey } from "./app/team";
import { reviveTour } from "./app/tour";
import { reviveApp } from "./app/history";
import { reviveSent } from "./published";
import { readBuild, readOrigin } from "./teamBase";
import { readCarried } from "./carried";
import { blueprint, draftOf, tailoredFiles } from "./blueprints";
import { newCapability } from "./capabilities";
import { reviveIntro } from "./intro";
import { reviveNotes } from "./appnotes";
import { MAX_PASSED } from "./nextIdeas";
import { reviveWidgetDesign } from "./widgetDesign";
import type { CapDraft, Draft, FileKey, SurfaceId, Tailor } from "./types";

export const hasCapability = (d: Draft, id: string) => d.capabilities.some((c) => c.id === id);

export function toggleCapability(d: Draft, id: string, on: boolean): Draft {
  if (on) return hasCapability(d, id) ? d : { ...d, capabilities: [...d.capabilities, newCapability(id)] };
  return { ...d, capabilities: d.capabilities.filter((c) => c.id !== id) };
}

export function patchCapability(d: Draft, id: string, patch: Partial<CapDraft>): Draft {
  return { ...d, capabilities: d.capabilities.map((c) => (c.id === id ? { ...c, ...patch, id: c.id } : c)) };
}

export function toggleSurface(d: Draft, s: SurfaceId, on: boolean): Draft {
  const has = d.surfaces.includes(s);
  if (on === has) return d;
  const order: SurfaceId[] = ["main", "widget", "command", "background", "skill", "bot"];
  const next = on ? [...d.surfaces, s] : d.surfaces.filter((x) => x !== s);
  return { ...d, surfaces: order.filter((x) => next.includes(x)) };
}

export const setFile = (d: Draft, key: FileKey, text: string): Draft => ({ ...d, files: { ...d.files, [key]: text } });

/** The file as the draft started with it: the blueprint's, fitted to the draft when it was tailored. */
const startingFile = (d: Draft, key: FileKey) => tailoredFiles(blueprint(d.blueprint), d.tailor)[key];

/** Put one file back to the version the draft started with. */
export function resetFile(d: Draft, key: FileKey): Draft {
  return setFile(d, key, startingFile(d, key));
}

export const isFileChanged = (d: Draft, key: FileKey) => d.files[key] !== startingFile(d, key);

/** Split `a.com, b.com` or one host per line into a clean list. */
export function parseHosts(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter(Boolean))];
}

/** A draft from storage that may be old or damaged: anything missing comes from the blueprint, so the studio always opens. */
export function revive(raw: unknown, fallback: string): Draft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Draft>;
  const base = draftOf(typeof r.blueprint === "string" ? r.blueprint : fallback);
  const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
  const files = (r.files && typeof r.files === "object" ? r.files : {}) as Partial<Draft["files"]>;
  const offered = blueprint(base.blueprint).offers;
  const surfaces = Array.isArray(r.surfaces) ? (r.surfaces.filter((s): s is SurfaceId => typeof s === "string" && offered.includes(s as SurfaceId))) : base.surfaces;
  const caps = Array.isArray(r.capabilities)
    ? r.capabilities.filter((c): c is CapDraft => !!c && typeof (c as CapDraft).id === "string").map((c) => ({ ...c, reason: str(c.reason, "") }))
    : base.capabilities;
  const tailor = reviveTailor(r.tailor);
  const intro = reviveIntro(r.intro); // drafts kept before First look have none
  const widgetDesign = reviveWidgetDesign(r.widgetDesign);
  const notes = reviveNotes(r.notes);
  const passed = Array.isArray(r.passed) ? [...new Set(r.passed.filter((k): k is string => typeof k === "string" && k !== "" && k.length <= 200))].slice(-MAX_PASSED) : [];
  const icon = reviveIcon(r.icon), tour = reviveTour(r.tour);
  const drawn = r.drawn === undefined ? undefined : readIcon(r.drawn);
  const sent = reviveSent(r.sent);
  const fromTeam = readOrigin(r.fromTeam), build = readBuild(r.build);
  const carried = readCarried(r.carried);
  // A draft is an html app, a Mini add-on, or a visual project, never more than one.
  const app = reviveApp(r.app);
  const addon = app ? undefined : reviveAddon(r.addon);
  const visual = app || addon ? undefined : reviveVisual(r.visual);
  return {
    blueprint: base.blueprint,
    ...(typeof r.projectId === "string" ? { projectId: r.projectId } : {}),
    ...(typeof r.copyOf === "string" && r.copyOf ? { copyOf: r.copyOf } : {}),
    ...(fromTeam ? { fromTeam } : {}),
    ...(build ? { build } : {}),
    ...(carried ? { carried } : {}),
    ...(visual ? { visual } : {}),
    ...(app ? { app } : {}),
    ...(addon ? { addon } : {}),
    ...(typeof r.asked === "string" && r.asked ? { asked: r.asked } : {}),
    ...(typeof r.wanted === "string" && r.wanted ? { wanted: r.wanted } : {}),
    id: str(r.id, base.id), name: str(r.name, base.name), version: str(r.version, base.version), description: str(r.description, base.description),
    publisherId: str(r.publisherId, base.publisherId), publisherName: str(r.publisherName, base.publisherName),
    surfaces, capabilities: caps,
    files: { view: str(files.view, base.files.view), styles: str(files.styles, base.files.styles), worker: str(files.worker, base.files.worker), skill: str(files.skill, base.files.skill), bot: str(files.bot, base.files.bot) },
    ...(tailor ? { tailor } : {}),
    ...(intro ? { intro } : {}),
    ...(widgetDesign ? { widgetDesign } : {}),
    ...(notes ? { notes } : {}),
    ...(passed.length > 0 ? { passed } : {}),
    ...(typeof r.style === "string" && /^[a-z0-9-]{1,40}$/.test(r.style) ? { style: r.style } : {}),
    ...(r.noTeamRules === true ? { noTeamRules: true as const } : {}),
    ...(icon ? { icon } : {}),
    ...(tour ? { tour } : {}),
    ...(drawn?.ok ? { drawn: drawn.art } : {}),
    ...(isTeamKey(r.teamKey) ? { teamKey: r.teamKey } : {}),
    ...(sent.length > 0 ? { sent } : {}),
  };
}

function reviveTailor(raw: unknown): Tailor | undefined {
  const t = (raw && typeof raw === "object" ? raw : {}) as Partial<Tailor>;
  if (typeof t.ns !== "string" || !/^[a-z][a-z0-9_]{1,23}$/.test(t.ns) || typeof t.title !== "string" || typeof t.slug !== "string" || !/^[a-z0-9-]{1,40}$/.test(t.slug)) return undefined;
  const titles = t.widgetTitles && typeof t.widgetTitles === "object" ? Object.fromEntries(Object.entries(t.widgetTitles).filter(([, v]) => typeof v === "string")) : undefined;
  return { ns: t.ns, title: t.title, slug: t.slug, ...(titles ? { widgetTitles: titles } : {}) };
}
