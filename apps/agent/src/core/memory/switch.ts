import type { KvStore } from "../types";
import { OFF_KEY } from "./keys";

/** Whether the agent remembers in this workspace and in this project. Both are on unless the person turned them off. */
export interface MemorySwitch {
  workspace: boolean;
  project: boolean;
}

/** Where a switch is read for: the workspace's store, and the project the chat is in, if any. */
export interface SwitchPlace {
  project?: string;
}

/** The one rule: memory is on only when the workspace and the chat's project are both on. */
export const memoryIsOn = (s: MemorySwitch): boolean => s.workspace && s.project;

/**
 * Reads the switches from the workspace's own store (not the person-wide one, so another workspace is unaffected).
 * A missing key means on. A read that fails rejects, and callers treat that as off: learning something the person
 * asked not to be remembered is worse than a run without memory.
 */
export async function readMemorySwitch(kv: KvStore, ctx: SwitchPlace): Promise<MemorySwitch> {
  const project = ctx.project;
  const keys = project ? [OFF_KEY.workspace, OFF_KEY.project(project)] : [OFF_KEY.workspace];
  const values = kv.getMany ? await kv.getMany(keys) : await Promise.all(keys.map((k) => kv.get(k)));
  return { workspace: values[0] !== true, project: project ? values[1] !== true : true };
}

/** True when memory may be used here. Fails closed: a store that cannot be read counts as off. */
export async function memoryEnabled(kv: KvStore, ctx: SwitchPlace): Promise<boolean> {
  try {
    return memoryIsOn(await readMemorySwitch(kv, ctx));
  } catch {
    return false;
  }
}

/** Turns one switch on or off. Turning it on removes the key, so the store holds nothing for the default. */
export async function setMemorySwitch(kv: KvStore, scope: "workspace" | "project", on: boolean, ctx: SwitchPlace): Promise<void> {
  const key = scope === "workspace" ? OFF_KEY.workspace : ctx.project ? OFF_KEY.project(ctx.project) : undefined;
  if (!key) throw new Error("There is no project to turn memory off for.");
  if (on) {
    if (kv.delete) await kv.delete(key);
    else await kv.set(key, false);
  } else await kv.set(key, true);
}
