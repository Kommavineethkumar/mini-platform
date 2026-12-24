// The ready-made rules in the view: the ready-made hooks as switches, what they did, and a project's own commands waiting for a
// yes (core/ready-hooks.ts, hook-log.ts, hook-projects.ts). A switch writes the same `hooks` setting a person can write by hand.
import { parseHookConfig } from "../core/hook-config";
import { HOOK_LOG_KEY, readHookLog, type HookLogEntry } from "../core/hook-log";
import { HOOK_PROJECTS_KEY, projectKey, readProjectHooks, withChoice, type ProjectHooks } from "../core/hook-projects";
import { readyHook, withReadyHook } from "../core/ready-hooks";
import { updateKv } from "../core/store";
import type { HookEvent, HookSpec, KvStore, RunContext } from "../core/types";
import type { UiState } from "./uiState";

export interface HooksHost {
  readonly kv: KvStore;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  setting(): unknown;
  saveSetting(value: string): Promise<unknown>;
  scope(): RunContext | undefined;
}

export interface OwnHook { event: HookEvent; id: string }
export interface HooksRead {
  /** The ready-made checks that are on. */
  on: Set<string>;
  /** Hooks the person wrote in the setting themselves. */
  own: OwnHook[];
  /** The setting cannot be read, so nothing is switched here until it is put right. */
  broken: boolean;
}

/** What the `hooks` setting says: a ready-made check counts as on only when nothing narrows it to some actions. */
export function readHooks(value: unknown): HooksRead {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return { on: new Set(), own: [], broken: false };
  try {
    const on = new Set<string>(), own: OwnHook[] = [];
    for (const [event, specs] of Object.entries(parseHookConfig(value).events) as [HookEvent, HookSpec[]][]) for (const spec of specs) {
      const ready = spec.handler.kind === "builtin" ? readyHook(spec.handler.name) : undefined;
      if (ready?.event === event && !spec.actionPattern) on.add(ready.name);
      else own.push({ event, id: spec.id });
    }
    return { on, own, broken: false };
  } catch {
    return { on: new Set(), own: [], broken: true };
  }
}

export class HookActions {
  constructor(private readonly host: HooksHost) {}

  open(): void { this.host.set({ hooksOpen: true }); }
  close(): void { this.host.set({ hooksOpen: false, ruleDraft: undefined }); }

  read(): HooksRead { return readHooks(this.host.setting()); }

  /** One check on or off, for the next message on. The setting is read again first, so a change made elsewhere is kept. */
  async turn(name: string, on: boolean): Promise<void> {
    const current = this.host.setting();
    if (readHooks(current).broken) throw new Error("The hooks setting cannot be read.");
    await this.host.saveSetting(withReadyHook(current, name, on));
  }

  async log(): Promise<HookLogEntry[]> { return readHookLog(await this.host.kv.get<unknown>(HOOK_LOG_KEY)); }
  async clearLog(): Promise<void> { await updateKv<unknown>(this.host.kv, HOOK_LOG_KEY, () => []); }

  /** The project on screen first, then the others, each with its commands and what the person said about them. */
  async projects(): Promise<(ProjectHooks & { here: boolean })[]> {
    const here = projectKey(this.host.scope());
    const list = readProjectHooks(await this.host.kv.get<unknown>(HOOK_PROJECTS_KEY)).map((p) => ({ ...p, here: p.key === here }));
    return [...list.filter((p) => p.here), ...list.filter((p) => !p.here)];
  }

  /** The answer for the commands that were on screen. False when the project has others by now: nothing was kept then. */
  async answer(p: Pick<ProjectHooks, "key" | "hash">, choice: "allow" | "skip" | undefined): Promise<boolean> {
    let kept = false;
    await updateKv<unknown>(this.host.kv, HOOK_PROJECTS_KEY, (stored) => { const next = withChoice(stored, p.key, p.hash, choice); kept = !!next; return next; });
    return kept;
  }
}
