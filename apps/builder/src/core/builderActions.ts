// Headless Builder actions for Mini's Agent (full-spectrum building & customisation):
//   * `builder.capabilities.list.v1` — discover everything Builder can build (apps, add-ons, Agent setups, themes, widgets, surfaces).
//   * `builder.app.get.v1` — inspect any Builder app, add-on, Agent setup, or draft in detail (tables, sharedData, tools, jobs, surfaces, turns).
//   * `builder.app.rename.v1` — rename an app/add-on/setup cleanly (with undoable page heading/title rename for HTML apps).
//   * `builder.setup.create.v1` — deterministically create a complete Canvas-integrated Agent setup app (no AI model required).
//   * `builder.addon.create.v1` — deterministically create a complete installable Mini add-on (`kind: "plugin"`) for Editor, command bar, or any host app extension point (no AI model required).
//   * `builder.theme.create.v1` — create and contrast-check a Mini colour theme pack (deterministic from explicit colours or via the user's model from words) and keep it ready to apply in Builder.
//   * `builder.app.build.v1` — headlessly build a waiting draft or apply a change directly to an HTML app via Builder's engine without silently widening permissions or publishing.
//
// Pure apart from the `KvLike` and optional `HostModel` injected by `src/worker.ts`. Never installs, shares, or publishes.
import { checkKit, type BoardKit } from "@mini/boardkit";
import { blueprintToSetupInput, readWorkBlueprint, type WorkBlueprint } from "@mini/sdk";
import { FILL_ROLES, RULE_IDS, slug, type FillRole, type RuleId } from "@mini/types/agentSetup";
import { PALETTE_COMMANDS_POINT, SHELL_HOST_ID } from "@mini/types/kinds";
import {
  ADDON_PRESETS,
  COMMAND_BAR_TARGET,
  EDITOR_TARGET,
  buildAddonDraft,
  testAddonCommand,
  type AddonCap,
  type AddonCommandDraft,
  type AddonTarget,
  type AddonTestResult,
} from "./addonApp";
import {
  HARNESS_PRESETS,
  buildAgentHarnessDraft,
  type HarnessControlDraft,
  type HarnessDraftInput,
  type HarnessFillDraft,
  type HarnessStageDraft,
} from "./agentHarnessApp";
import { afterTurn } from "./afterTurn";
import { findApp, MAX_CHANGE } from "./appChange";
import { agentSetupOf } from "./app/agentSetup";
import { reachedActions } from "./app/crossApp";
import { runTurn } from "./app/engine";
import { versionNow } from "./app/history";
import { jobsOf } from "./app/jobs";
import type { HostModel } from "./app/model";
import { packDraft } from "./app/pack";
import { readOfferedSharedData, usedSharedSets } from "./app/sharedData";
import { surfacesOf } from "./app/surfaces";
import { readTools } from "./app/tools";
import { screensOf } from "./appDetails";
import { DEFAULT_BLUEPRINT, draftOf } from "./blueprints";
import { revive } from "./edit";
import { appCapabilities } from "./generate";
import { checkName } from "./kinds";
import { COLOR_SETS } from "./kitMake";
import { named } from "./naming";
import { addDraft, changeKey, keptToChange, type KvLike, withRow } from "./persist";
import { autoFix, makeTheme, readTheme, themeProblems, type MadeTheme } from "./themeMake";
import { saveTheme } from "./themeStore";
import { peopleUse } from "./published";
import type { Draft, Said, SentVersion } from "./types";
import { projectKey, projectRows, PROJECTS_KEY } from "../widgets";

const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
/** The model is missing, not Builder at fault: a code Mini does not know reaches the caller as "this app is broken". */
const noModel = (message: string) => Object.assign(new Error(message), { code: "conflict" });
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const livePublished = (sent: readonly SentVersion[] | undefined): boolean =>
  Boolean(sent?.some((x) => x.out?.some((to) => to !== "asked")));

// ---- 1. builder.capabilities.list.v1 ------------------------------------------------------------------------------

export interface BuilderCapabilitiesOutput {
  kinds: { id: string; title: string; about: string; actions: string[] }[];
  setupPresets: { id: string; title: string; about: string; stages: string[]; rules: string[] }[];
  addonPresets: { id: string; title: string; about: string; hostApp: string; point: string; slot: string; commands: string[] }[];
  addonTargets: { app: string; appName: string; point: string; slot: string }[];
  palettes: string[];
  appSurfaces: string[];
  directMiniNote: string;
}

export function listBuilderCapabilities(): BuilderCapabilitiesOutput {
  return {
    kinds: [
      { id: "app", title: "App", about: "Full interactive Mini app with tables, live shared data, widgets, inbox, reminders, jobs, tools, and cross-app reads.", actions: ["builder.starters.find.v1", "builder.starter.use.v1", "builder.draft.create.v1", "builder.app.build.v1", "builder.app.change.v1"] },
      { id: "addon", title: "Add-on", about: "Installable Mini plugin extending Mini's command bar, Editor's menu, or any app's extension point.", actions: ["builder.addon.create.v1"] },
      { id: "agentsetup", title: "Agent setup", about: "Custom Agent workflow app with Canvas stages, live steering controls, rules, and optional Board Kit.", actions: ["builder.setup.create.v1"] },
      { id: "theme", title: "Theme", about: "Custom contrast-checked light and dark Mini colour theme pack ready to preview and apply.", actions: ["builder.theme.create.v1"] },
      { id: "widget", title: "Widget", about: "A Dashboard or sidebar tile made as part of an app or standalone widget draft.", actions: ["builder.draft.create.v1", "builder.app.build.v1"] },
    ],
    setupPresets: HARNESS_PRESETS.map((p) => ({
      id: p.id,
      title: p.title,
      about: p.sub,
      stages: p.draft.stages.map((s) => s.label),
      rules: [...p.draft.rules],
    })),
    addonPresets: ADDON_PRESETS.map((p) => ({
      id: p.id,
      title: p.title,
      about: p.sub,
      hostApp: p.target.app,
      point: p.target.point,
      slot: p.slot,
      commands: p.commands.map((c) => c.title),
    })),
    addonTargets: [COMMAND_BAR_TARGET, EDITOR_TARGET].map((t) => ({
      app: t.app,
      appName: t.appName,
      point: t.point,
      slot: t.slot,
    })),
    palettes: COLOR_SETS.map((c) => c.name),
    appSurfaces: [
      "tables (records with optional live shareData)",
      "sharedData (offer live sets via shareData/data-mini-shared or watch live sets via mini.shared)",
      "widget (Dashboard and sidebar tile)",
      "inbox (Add to <app> action)",
      "reminders and scheduled background jobs",
      "tools (callable actions for Agent and other apps)",
      "cross-app reads (mini.use and mini.watch)",
      "Agent setup and Canvas integration (mini.work)",
    ],
    directMiniNote: "For quick changes to Mini's existing settings, theme mode, accent colour, sidebar, or Dashboard widgets, prefer Mini's direct customisation actions before creating a new app or theme in Builder.",
  };
}

// ---- 2. builder.app.get.v1 ----------------------------------------------------------------------------------------

export interface BuilderAppInspectOutput {
  draftId: string;
  appId: string;
  name: string;
  about: string;
  kind: "addon" | "agentsetup" | "app" | "visual" | "draft";
  version: number;
  published: boolean;
  unpublishedChanges: boolean;
  waitingChange?: string;
  asked?: string;
  surfaces: string[];
  capabilities: string[];
  screens: string[];
  tables: { name: string; one: string; fields: string[]; sharedData: boolean }[];
  sharedDataOffered: { id: string; title: string; fields: string[] }[];
  sharedDataRead: { app: string; set: string }[];
  tools: { id: string; title: string }[];
  jobs: { id: string; title: string; when: string }[];
  connectedActions: string[];
  agentSetup?: { name: string; about: string; stages: string[]; controls: string[]; kit?: string };
  addon?: { hostApp: string; hostAppName: string; point: string; slot: string; commands: { id: string; title: string }[]; capabilities: string[] };
  recentTurns: { version: number; ask: string; status: string }[];
}

export async function getBuilderApp(kv: KvLike, input: { app?: unknown } | null | undefined): Promise<BuilderAppInspectOutput> {
  const wanted = oneLine(input?.app, 100);
  if (!wanted) throw invalid("Say which app to inspect.");
  const { row, draft: raw } = await findApp(kv, wanted);
  const d = revive(raw, DEFAULT_BLUEPRINT);
  const waitingRaw = await kv.get(changeKey(row.id));
  const waiting = isObj(waitingRaw) && typeof waitingRaw.text === "string" ? waitingRaw.text.trim() : "";
  const published = livePublished(d.sent);

  if (d.addon) {
    return {
      draftId: row.id,
      appId: d.id,
      name: d.name.trim() || row.name,
      about: d.description,
      kind: "addon",
      version: 1,
      published,
      unpublishedChanges: false,
      ...(waiting ? { waitingChange: waiting } : {}),
      surfaces: [d.addon.slot],
      capabilities: [...d.addon.capabilities],
      screens: [],
      tables: [],
      sharedDataOffered: [],
      sharedDataRead: [],
      tools: [],
      jobs: [],
      connectedActions: [],
      addon: {
        hostApp: d.addon.hostApp,
        hostAppName: d.addon.hostAppName,
        point: d.addon.point,
        slot: d.addon.slot,
        commands: d.addon.commands.map((c) => ({ id: c.id, title: c.title })),
        capabilities: [...d.addon.capabilities],
      },
      recentTurns: [],
    };
  }

  if (d.app) {
    const html = d.app.html;
    const sur = surfacesOf(html);
    const tables = sur.tables ?? [];
    const offered = readOfferedSharedData(html, tables).sets;
    const sharedRead = usedSharedSets(html).pairs;
    const tools = readTools(html).tools;
    const jobs = jobsOf(html);
    const setup = agentSetupOf(html);
    const connected = reachedActions(html);
    const caps = appCapabilities(d.app).map((c) => c.id);
    if (sharedRead.length > 0 || sur.sharedRead) {
      if (!caps.includes("shared.data")) caps.push("shared.data");
    }
    const surfaceList: string[] = [];
    if (sur.widget) surfaceList.push("widget");
    if (tables.length) surfaceList.push("tables");
    if (offered.length) surfaceList.push("sharedData");
    if (sur.sharedRead) surfaceList.push("sharedRead");
    if (sur.recordsRead) surfaceList.push("records");
    if (sur.inbox) surfaceList.push("inbox");
    if (sur.reminders) surfaceList.push("reminders");
    if (tools.length) surfaceList.push("tools");
    if (jobs.length) surfaceList.push("jobs");
    if (setup) surfaceList.push("agentSetup");
    if (connected.length) surfaceList.push("crossApp");

    const turns = d.app.turns;
    const head = d.app.head;
    const live = (d.sent ?? []).find((x) => Array.isArray(x?.out) && x.out.some((to) => to !== "asked"));
    const nowTurn = turns[head];
    const unpublishedChanges = Boolean(live && nowTurn && (live.sha ? live.sha !== nowTurn.sha : live.turn !== nowTurn.id));
    const recentTurns = turns.slice(Math.max(0, head - 4), head + 1).map((t, idx) => ({
      version: t.n ?? Math.max(0, head - 4) + idx + 1,
      ask: oneLine(t.ask, 160),
      status: t.status,
    }));

    return {
      draftId: row.id,
      appId: d.id,
      name: d.name.trim() || d.app.header.name || row.name,
      about: oneLine(d.app.header.description || d.description, 200),
      kind: setup ? "agentsetup" : "app",
      version: versionNow(d.app),
      published,
      unpublishedChanges,
      ...(waiting ? { waitingChange: waiting } : {}),
      surfaces: surfaceList,
      capabilities: caps,
      screens: screensOf(d.app).map((s) => s.name),
      tables: tables.map((t) => ({ name: t.name, one: t.one, fields: t.fields.map((f) => f.name), sharedData: offered.some((o) => o.from.kind === "table" && o.from.table === t.name) })),
      sharedDataOffered: offered.map((s) => ({ id: s.id, title: s.title, fields: s.fields.map((f) => f.id) })),
      sharedDataRead: sharedRead,
      tools: tools.map((t) => ({ id: t.id, title: t.title })),
      jobs: jobs.map((j) => ({
        id: j.id,
        title: j.title,
        when: j.when.daily ? `daily at ${j.when.daily}` : j.when.every ? `every ${j.when.every} min` : "scheduled",
      })),
      connectedActions: connected,
      ...(setup
        ? {
            agentSetup: {
              name: setup.name,
              about: setup.spec.about,
              stages: (setup.spec.stages ?? []).map((s) => s.label),
              controls: (setup.spec.controls ?? []).map((c) => c.label),
              ...(typeof setup.kit?.name === "string" && setup.kit.name ? { kit: setup.kit.name } : {}),
            },
          }
        : {}),
      recentTurns,
    };
  }

  return {
    draftId: row.id,
    appId: d.id,
    name: d.name.trim() || row.name,
    about: oneLine(d.description, 200),
    kind: d.visual ? "visual" : "draft",
    version: d.visual ? 1 : 0,
    published,
    unpublishedChanges: false,
    ...(waiting ? { waitingChange: waiting } : {}),
    ...(d.asked ? { asked: d.asked } : {}),
    surfaces: [...d.surfaces],
    capabilities: d.capabilities.map((c) => c.id),
    screens: [],
    tables: [],
    sharedDataOffered: [],
    sharedDataRead: [],
    tools: [],
    jobs: [],
    connectedActions: [],
    recentTurns: [],
  };
}

// ---- 3. builder.app.rename.v1 -------------------------------------------------------------------------------------

export interface BuilderAppRenameOutput {
  draftId: string;
  from: string;
  name: string;
  published: boolean;
  next: string;
}

export async function renameBuilderApp(
  kv: KvLike,
  input: { app?: unknown; name?: unknown } | null | undefined,
  now = Date.now(),
): Promise<BuilderAppRenameOutput> {
  const wanted = oneLine(input?.app, 100);
  if (!wanted) throw invalid("Say which app to rename.");
  const checked = checkName(typeof input?.name === "string" ? input.name : "");
  if (checked.error) throw invalid(checked.error);
  const { row, draft: raw } = await findApp(kv, wanted);
  const current = { ...keptToChange(raw), projectId: row.id };
  const from = current.name.trim() || row.name;
  const updated = { ...(await named(current, { name: checked.name, ...(current.icon ? { icon: current.icon } : {}) })), projectId: row.id };
  await kv.set(projectKey(row.id), packDraft(updated));
  await kv.set(PROJECTS_KEY, withRow(await kv.get(PROJECTS_KEY), updated, now));
  const published = livePublished(updated.sent);
  return {
    draftId: row.id,
    from,
    name: updated.name,
    published,
    next: published
      ? `Renamed "${from}" to "${updated.name}" in Builder. Open Builder and press Publish to update the installed copy in Mini.`
      : `Renamed "${from}" to "${updated.name}" in Builder.`,
  };
}

// ---- 4. builder.setup.create.v1 -----------------------------------------------------------------------------------

export interface SetupCreateInput {
  preset?: string;
  blueprint?: WorkBlueprint;
  name?: string;
  about?: string;
  method?: string;
  fits?: string[];
  icon?: string;
  stages?: HarnessStageDraft[];
  controls?: HarnessControlDraft[];
  fill?: HarnessFillDraft[];
  rules?: RuleId[];
  palette?: string;
  kitName?: string;
}

export interface SetupCreateOutput {
  draftId: string;
  name: string;
  stages: string[];
  controls: string[];
  kit?: string;
  next: string;
}

function boardKitFromPalette(paletteName: string | undefined, kitName: string | undefined, appName: string): BoardKit | undefined {
  if (!paletteName && !kitName) return undefined;
  const chosen = paletteName
    ? COLOR_SETS.find((c) => c.name.toLowerCase() === paletteName.trim().toLowerCase()) ?? COLOR_SETS[0]
    : COLOR_SETS[0];
  if (!chosen) return undefined;
  const name = oneLine(kitName, 40) || `${appName} look`;
  const id = (slug(name) || "setup-kit").replace(/_/g, "-");
  const checked = checkKit({ v: 1, id, name, colors: chosen.colors }, { kept: true });
  return "kit" in checked ? checked.kit : undefined;
}

export async function createAgentSetup(
  kv: KvLike,
  raw: unknown,
  projectId: string,
  now = Date.now(),
): Promise<SetupCreateOutput> {
  const input = isObj(raw) ? (raw as SetupCreateInput) : {};
  let bpDraft: ReturnType<typeof blueprintToSetupInput> | null = null;
  if (input.blueprint !== undefined && input.blueprint !== null) {
    const bp = readWorkBlueprint(input.blueprint);
    if (!bp) throw invalid("The blueprint could not be read. Provide v: 1, a valid source, and a title.");
    bpDraft = blueprintToSetupInput(bp);
  }

  const presetId = oneLine(input.preset, 40).toLowerCase();
  const basePreset =
    HARNESS_PRESETS.find((p) => p.id === presetId) ??
    HARNESS_PRESETS.find((p) => p.title.toLowerCase() === presetId) ??
    HARNESS_PRESETS.find((p) => p.id === "blank")!;

  const nameRaw = oneLine(input.name, 40) || bpDraft?.name || basePreset.draft.name;
  const checkedName = checkName(nameRaw);
  if (checkedName.error) throw invalid(checkedName.error);

  const stages: HarnessStageDraft[] =
    Array.isArray(input.stages) && input.stages.length > 0
      ? input.stages
          .filter((s): s is HarnessStageDraft => isObj(s) && typeof s.label === "string" && s.label.trim().length > 0)
          .slice(0, 8)
          .map((s) => ({
            label: oneLine(s.label, 28),
            ...(typeof s.about === "string" && s.about.trim() ? { about: oneLine(s.about, 100) } : {}),
            ...(typeof s.art === "string" && s.art.trim() ? { art: oneLine(s.art, 24) } : {}),
          }))
      : bpDraft
        ? bpDraft.stages.map((s) => ({ ...s }))
        : [...basePreset.draft.stages];
  if (stages.length < 2) throw invalid("Give at least 2 stages for the Agent setup.");

  const controls: HarnessControlDraft[] =
    Array.isArray(input.controls)
      ? input.controls.slice(0, 8).flatMap((c): HarnessControlDraft[] => {
          if (!isObj(c) || typeof c.label !== "string" || !c.label.trim()) return [];
          const label = oneLine(c.label, 40);
          const about = typeof c.about === "string" && c.about.trim() ? oneLine(c.about, 120) : undefined;
          if (c.shape === "steps" && Array.isArray(c.options)) {
            const options = c.options.map((o) => oneLine(o, 24)).filter(Boolean);
            if (options.length < 2) return [];
            const start = typeof c.start === "string" && options.includes(c.start) ? c.start : options[0]!;
            return [{ label, ...(about ? { about } : {}), shape: "steps", options, start }];
          }
          if (c.shape === "number") {
            const min = typeof c.min === "number" && Number.isFinite(c.min) ? c.min : 1;
            const max = typeof c.max === "number" && Number.isFinite(c.max) && c.max > min ? c.max : min + 10;
            const step = typeof c.step === "number" && Number.isFinite(c.step) && c.step > 0 ? c.step : 1;
            const start = typeof c.start === "number" && Number.isFinite(c.start) ? c.start : min;
            const unit = typeof c.unit === "string" && c.unit.trim() ? oneLine(c.unit, 12) : undefined;
            return [{ label, ...(about ? { about } : {}), shape: "number", min, max, step, ...(unit ? { unit } : {}), start }];
          }
          return [{ label, ...(about ? { about } : {}), shape: "switch", start: Boolean(c.start) }];
        })
      : bpDraft && bpDraft.controls.length > 0
        ? bpDraft.controls.map((c) => ({ ...c }))
        : [...basePreset.draft.controls];

  const validRoles = new Set<string>(FILL_ROLES);
  const fill: HarnessFillDraft[] =
    Array.isArray(input.fill)
      ? input.fill.slice(0, 12).flatMap((f): HarnessFillDraft[] => {
          if (!isObj(f) || typeof f.label !== "string" || !f.label.trim()) return [];
          const role = typeof f.role === "string" && validRoles.has(f.role) ? (f.role as FillRole) : "focus";
          return [{
            ...(typeof f.id === "string" && f.id.trim() ? { id: oneLine(f.id, 32) } : {}),
            label: oneLine(f.label, 40),
            role,
            ...(f.need ? { need: true } : {}),
            ...(typeof f.hint === "string" && f.hint.trim() ? { hint: oneLine(f.hint, 120) } : {}),
          }];
        })
      : [...basePreset.draft.fill];

  const validRules = new Set<string>(RULE_IDS);
  const rules: RuleId[] =
    Array.isArray(input.rules) && input.rules.length > 0
      ? input.rules.filter((r): r is RuleId => typeof r === "string" && validRules.has(r)).slice(0, 8)
      : [...basePreset.draft.rules];

  const kit = boardKitFromPalette(input.palette, input.kitName, checkedName.name);
  const spec: HarnessDraftInput = {
    name: checkedName.name,
    about: oneLine(input.about, 160) || bpDraft?.about || basePreset.draft.about,
    method:
      typeof input.method === "string" && input.method.trim()
        ? input.method.trim().slice(0, 1200)
        : bpDraft?.method || basePreset.draft.method,
    fits: Array.isArray(input.fits) ? input.fits.map((f) => oneLine(f, 30)).filter(Boolean).slice(0, 8) : [...(basePreset.draft.fits ?? [])],
    icon: oneLine(input.icon, 24) || basePreset.draft.icon,
    stages,
    controls,
    fill,
    rules: rules.length ? rules : ["request", "proof"],
    ...(kit ? { kit } : {}),
  };

  const draft = (await buildAgentHarnessDraft(spec, draftOf("focus"), projectId)) as Draft & { projectId: string };
  await addDraft(kv, draft, now);
  return {
    draftId: projectId,
    name: draft.name,
    stages: stages.map((s) => s.label),
    controls: controls.map((c) => c.label),
    ...(kit ? { kit: kit.name } : {}),
    next: `Built "${draft.name}" as a ready-to-preview Agent setup app in Builder. Open it in Builder to try the Canvas preview, press Publish to add it to Mini, then enable it under Agent › Setups.`,
  };
}

// ---- 5. builder.addon.create.v1 -----------------------------------------------------------------------------------

export interface AddonCreateInput {
  preset?: string;
  name?: string;
  description?: string;
  icon?: string;
  target?: { app: string; appName?: string; point: string; pointTitle?: string; range?: string };
  commands?: Array<{ id?: string; title: string; description?: string; needs?: "selection"; sideEffect?: "none" | "local"; code: string }>;
  capabilities?: AddonCap[];
  sampleInput?: string;
  runTest?: boolean;
}

export interface AddonCreateOutput {
  draftId: string;
  name: string;
  hostApp: string;
  point: string;
  slot: string;
  commands: string[];
  testResult?: { ok: boolean; text?: string; message?: string; error?: string };
  next: string;
}

function resolveTarget(rawTarget: AddonCreateInput["target"], fallback: AddonTarget): AddonTarget {
  if (!rawTarget || typeof rawTarget.app !== "string" || !rawTarget.app.trim()) return fallback;
  const app = rawTarget.app.trim();
  const point = typeof rawTarget.point === "string" && rawTarget.point.trim() ? rawTarget.point.trim() : app === SHELL_HOST_ID ? PALETTE_COMMANDS_POINT : "editor.command";
  if (app === SHELL_HOST_ID && point === PALETTE_COMMANDS_POINT) return COMMAND_BAR_TARGET;
  if (app === EDITOR_TARGET.app && point === EDITOR_TARGET.point) return EDITOR_TARGET;
  return {
    app,
    appName: oneLine(rawTarget.appName, 40) || app,
    point,
    pointTitle: oneLine(rawTarget.pointTitle, 60) || point,
    range: typeof rawTarget.range === "string" && rawTarget.range.trim() ? rawTarget.range.trim() : "^1.0.0",
    slot: app === SHELL_HOST_ID && point === PALETTE_COMMANDS_POINT ? "palette.commands" : "context-menu",
  };
}

export async function createAddon(
  kv: KvLike,
  raw: unknown,
  projectId: string,
  now = Date.now(),
): Promise<AddonCreateOutput> {
  const input = isObj(raw) ? (raw as AddonCreateInput) : {};
  const presetId = oneLine(input.preset, 40).toLowerCase();
  const preset = presetId
    ? ADDON_PRESETS.find((p) => p.id === presetId || p.title.toLowerCase() === presetId)
    : undefined;
  if (presetId && !preset) {
    throw invalid(`Unknown add-on preset "${presetId}". Available presets: ${ADDON_PRESETS.map((p) => p.id).join(", ")}.`);
  }

  const hasCustomCommands = Array.isArray(input.commands) && input.commands.length > 0;
  if (!preset && !hasCustomCommands) {
    throw invalid(`Give a preset (${ADDON_PRESETS.map((p) => p.id).join(", ")}) or at least one custom command with title and code.`);
  }

  const target = resolveTarget(input.target, preset ? { ...preset.target } : input.target?.app === SHELL_HOST_ID ? COMMAND_BAR_TARGET : EDITOR_TARGET);
  const commands: AddonCommandDraft[] = hasCustomCommands
    ? input.commands!.map((c, i) => ({
        id: oneLine(c.id, 64) || `command-${i + 1}`,
        title: oneLine(c.title, 60),
        ...(typeof c.description === "string" && c.description.trim() ? { description: oneLine(c.description, 160) } : {}),
        ...(c.needs === "selection" ? { needs: "selection" as const } : {}),
        ...(c.sideEffect === "local" || c.sideEffect === "none" ? { sideEffect: c.sideEffect } : {}),
        code: typeof c.code === "string" ? c.code : "",
      }))
    : preset!.commands.map((c) => ({ ...c }));

  const name = oneLine(input.name, 40) || preset?.name || commands[0]?.title || "My add-on";
  const description = oneLine(input.description, 300) || preset?.description;
  const capabilities = Array.isArray(input.capabilities) ? input.capabilities : preset?.capabilities ?? [];
  const sampleInput = typeof input.sampleInput === "string" ? input.sampleInput : preset?.sampleInput ?? "";

  const draft = buildAddonDraft(
    { name, description, icon: oneLine(input.icon, 24) || preset?.icon || "puzzle", target, commands, capabilities, sampleInput },
    draftOf("focus"),
    projectId,
  ) as Draft & { projectId: string };

  let testResult: AddonTestResult | undefined;
  if (input.runTest && draft.addon?.commands[0]) {
    testResult = await testAddonCommand(draft.addon.commands[0], draft.addon, sampleInput);
  }

  await addDraft(kv, draft, now);
  return {
    draftId: projectId,
    name: draft.name,
    hostApp: draft.addon!.hostApp,
    point: draft.addon!.point,
    slot: draft.addon!.slot,
    commands: draft.addon!.commands.map((c) => c.title),
    ...(testResult
      ? {
          testResult: {
            ok: testResult.ok,
            ...(testResult.text !== undefined ? { text: testResult.text } : {}),
            ...(testResult.message ? { message: testResult.message } : {}),
            ...(testResult.error ? { error: testResult.error } : {}),
          },
        }
      : {}),
    next: `Built add-on "${draft.name}" for ${draft.addon!.hostAppName} (${draft.addon!.commands.length} ${draft.addon!.commands.length === 1 ? "command" : "commands"}). Open it in Builder under Your apps and press Publish to add it to Mini.`,
  };
}

// ---- 6. builder.theme.create.v1 -----------------------------------------------------------------------------------

export interface ThemeCreateInput {
  name?: string;
  description?: string;
  theme?: Record<string, unknown>;
}

export interface ThemeCreateOutput {
  themeId: string;
  name: string;
  contrastOk: boolean;
  pack: Record<string, unknown>;
  next: string;
}

export async function createTheme(
  kv: KvLike,
  model: HostModel | null,
  raw: unknown,
  themeId: string,
  now = Date.now(),
): Promise<ThemeCreateOutput> {
  const input = isObj(raw) ? (raw as ThemeCreateInput) : {};
  const overrideName = oneLine(input.name, 40);
  let made: MadeTheme | null = null;

  if (input.theme !== undefined) {
    const parsed = readTheme(input.theme);
    if (!parsed) {
      throw invalid("Theme must include light and dark objects, each with at least ground, ink and accent as #rrggbb hex colours.");
    }
    made = overrideName ? { ...parsed, name: overrideName } : parsed;
  } else {
    const desc = oneLine(input.description, 500);
    if (!desc) throw invalid("Give a theme description or explicit light and dark colours.");
    if (!model) throw noModel("No AI model is available to generate a theme from words. Pass explicit light and dark theme colours instead.");
    const res = await makeTheme({ model }, overrideName ? `${desc}\nName: ${overrideName}` : desc);
    if (!res.ok) throw Object.assign(new Error(res.error), { code: "upstream_error" });
    made = overrideName ? { ...res.theme, name: overrideName } : res.theme;
  }

  const fixed = themeProblems(made).length ? autoFix(made) : made;
  const saved = await saveTheme(kv, fixed, themeId, now);
  return {
    themeId: saved.id,
    name: saved.name,
    contrastOk: themeProblems(saved.theme).length === 0,
    pack: saved.pack as unknown as Record<string, unknown>,
    next: `Saved theme "${saved.name}" in Builder. Open it in Builder's Theme maker to preview both light and dark looks and press Apply to Mini.`,
  };
}

// ---- 7. builder.app.build.v1 --------------------------------------------------------------------------------------

export interface AppBuildInput {
  app: string;
  change?: string;
}

export interface AppBuildOutput {
  draftId: string;
  name: string;
  built: boolean;
  version: number;
  needsApproval?: boolean;
  requested?: string[];
  summary?: string;
  problems?: string[];
  next: string;
}

export async function buildBuilderApp(
  kv: KvLike,
  model: HostModel | null,
  raw: unknown,
  now = Date.now(),
): Promise<AppBuildOutput> {
  const input = isObj(raw) ? (raw as unknown as AppBuildInput) : { app: "" };
  const wanted = oneLine(input.app, 100);
  if (!wanted) throw invalid("Say which app or draft to build.");
  const { row, draft: stored } = await findApp(kv, wanted);
  const draft: Draft & { projectId: string } = { ...keptToChange(stored), projectId: row.id };
  if (draft.addon) throw invalid(`"${draft.name}" is an add-on, already built and ready to publish in Builder.`);
  if (draft.visual) throw invalid(`"${draft.name}" was made in the visual studio and cannot be built as an HTML app.`);

  const waitingRaw = await kv.get(changeKey(row.id));
  const waiting = isObj(waitingRaw) && typeof waitingRaw.text === "string" ? waitingRaw.text.trim() : "";
  const explicit = typeof input.change === "string" ? input.change.trim().slice(0, MAX_CHANGE) : "";
  const ask = explicit || (!draft.app && draft.asked?.trim() ? draft.asked.trim() : waiting);
  if (!ask) throw invalid("Say what to build or change in \"change\".");
  if (!model) throw noModel("No AI model is set up to build this app right now. Open it in Builder once a model is configured.");

  const catalog = await model.catalog();
  if (catalog.access !== "ready") {
    throw noModel("No AI model is ready to build this app right now. Check AI model settings and try again.");
  }

  let approvalNeeded = false;
  const requested: string[] = [];
  const noApprove = async (added: readonly string[]) => {
    approvalNeeded = true;
    for (const item of added) if (!requested.includes(item)) requested.push(item);
    return false;
  };
  const noUses = async (added: readonly { title?: string; id?: string }[]) => {
    approvalNeeded = true;
    for (const item of added) {
      const label = item.title || item.id || "another app's data";
      if (!requested.includes(label)) requested.push(label);
    }
    return false;
  };

  // Other people use the app: what the change means for them is told with the answer. One that would take away some of what they put
  // in is not made from here: it is said, and waits in Builder for the person.
  let said: Said | undefined;
  const result = await runTurn({
    draft,
    ask,
    ...(peopleUse(draft) ? { sayFirst: async (s: Said) => { said = s; return !s.goes; } } : {}),
    model: model.complete,
    signal: new AbortController().signal,
    emit: () => {},
    approve: noApprove,
    approveUses: noUses,
    ...(catalog.contextWindow ? { contextWindow: catalog.contextWindow } : {}),
  });

  if (approvalNeeded && !result.committed) {
    if (draft.app && explicit) await kv.set(changeKey(row.id), { text: explicit, at: now });
    return {
      draftId: row.id,
      name: draft.name,
      built: false,
      version: draft.app ? versionNow(draft.app) : 0,
      needsApproval: true,
      requested,
      next: `Building "${draft.name}" would need new access (${requested.join(", ")}), which only the person can allow. The request is kept in Builder — open "${draft.name}" there to review and allow it.`,
    };
  }

  if (said?.goes && !result.committed) {
    if (explicit) await kv.set(changeKey(row.id), { text: explicit, at: now });
    return {
      draftId: row.id,
      name: draft.name,
      built: false,
      version: draft.app ? versionNow(draft.app) : 0,
      needsApproval: true,
      next: `Other people use "${draft.name}", and this change would take away some of what they put in. ${said.records} Nothing was changed. The request is kept in Builder: open "${draft.name}" there to go ahead.`,
    };
  }

  const builtApp = result.draft.app;
  if (!result.committed || !builtApp) {
    return {
      draftId: row.id,
      name: draft.name,
      built: false,
      version: draft.app ? versionNow(draft.app) : 0,
      problems: result.problems.slice(0, 5).map((p) => p.message),
      next: `Builder could not finish building "${draft.name}" automatically. Open it in Builder to see the details and try again.`,
    };
  }

  // The model took minutes. What the person did with the app in Builder meanwhile stays, and one they deleted does not come back.
  const kept = await kv.get(projectKey(row.id));
  if (!isObj(kept) || !projectRows(await kv.get(PROJECTS_KEY)).some((r) => r.id === row.id)) throw Object.assign(new Error(`"${draft.name}" was deleted or moved in Builder meanwhile, so nothing was kept.`), { code: "conflict" });
  const there = { ...keptToChange(kept), projectId: row.id }, versionOf = (d: Draft) => d.app?.turns[d.app.head]?.id;
  if (versionOf(there) !== versionOf(draft)) {
    if (explicit && there.app) await kv.set(changeKey(row.id), { text: explicit, at: now });
    return {
      draftId: row.id,
      name: there.name,
      built: false,
      version: there.app ? versionNow(there.app) : 0,
      next: `"${there.name}" was changed in Builder while this was made, so this was not put over it.${explicit || waiting ? ` The request is kept: open "${there.name}" in Builder to send it, or ask for it again.` : ""}`,
    };
  }
  const nextDraft: Draft & { projectId: string } = { ...(afterTurn(draft, result.draft, there) ?? result.draft), app: builtApp, projectId: row.id };
  delete nextDraft.asked;
  await kv.set(projectKey(row.id), packDraft(nextDraft));
  await kv.set(PROJECTS_KEY, withRow(await kv.get(PROJECTS_KEY), nextDraft, now));
  if (!explicit && waiting) await kv.set(changeKey(row.id), null);

  const head = builtApp.head;
  const turn = builtApp.turns[head];
  // A person's own copy: whoever hears of the change should not think that the others have it.
  const only = nextDraft.build ? "Only the person's own copy has this. Those who build the app with them get it once it is added there, in Builder. " : nextDraft.fromTeam ? "This is the person's own copy of a teammate's app, which stays as it is. They can suggest the change to that teammate in Builder. " : "";
  return {
    draftId: row.id,
    name: nextDraft.name,
    built: true,
    version: versionNow(builtApp),
    ...(turn?.say ? { summary: oneLine(turn.say, 240) } : {}),
    next: `${turn?.said ? `Tell the person what this means for the people using the app. ${[...turn.said.people, turn.said.records].join(" ")} They keep the version they have until it is shared again. ` : ""}${only}Built version ${versionNow(builtApp)} of "${nextDraft.name}" in Builder. Nothing is installed, shared, or published yet — open "${nextDraft.name}" in Builder to try it and press Publish when ready.`,
  };
}
