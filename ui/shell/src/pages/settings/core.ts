// Core settings helpers. The host stores one JSON object (GET/PUT /api/v1/settings). Keys are dotted
// ("agent.mode"); the object may hold them flat or nested, so reads accept both and writes keep the shape.
import { useCallback, useEffect } from "preact/hooks";
import { api } from "../../api/client";
import { eventTaps } from "../../state/eventTaps";
import { useLoad } from "../common/hooks";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

export function getSetting<T>(s: Obj | undefined, key: string, fallback: T): T {
  if (!s) return fallback;
  if (key in s && s[key] !== undefined) return s[key] as T;
  let cur: unknown = s;
  for (const part of key.split(".")) {
    if (!isObj(cur) || !(part in cur)) return fallback;
    cur = cur[part];
  }
  return (cur === undefined ? fallback : cur) as T;
}

/** Copy of `s` with `key` set, keeping the existing shape (flat key, or nested under an existing parent object). */
export function withSetting(s: Obj | undefined, key: string, value: unknown): Obj {
  const out: Obj = { ...(s ?? {}) };
  if (key in out) return { ...out, [key]: value };
  const parts = key.split(".");
  if (parts.length > 1 && isObj(out[parts[0]])) {
    const set = (o: Obj, ps: string[]): Obj => (ps.length === 1 ? { ...o, [ps[0]]: value } : { ...o, [ps[0]]: set(isObj(o[ps[0]]) ? (o[ps[0]] as Obj) : {}, ps.slice(1)) });
    return set(out, parts);
  }
  return { ...out, [key]: value };
}

export function useCoreSettings() {
  const l = useLoad(() => api.coreSettings(), []);
  // Changed from somewhere else (the results of a search in Settings, the command bar, another window, the agent): the rows follow.
  // A moment later, so that a run of changes is read once.
  const { reload } = l;
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const tap = (ev: { type?: string }) => { if (ev.type === "settings.changed") { clearTimeout(wait); wait = setTimeout(() => void reload(), 60); } };
    eventTaps.add(tap);
    return () => { clearTimeout(wait); eventTaps.delete(tap); };
  }, [reload]);
  const get = <T,>(key: string, fallback: T): T => getSetting(l.data, key, fallback);
  const save = useCallback(async (key: string, value: unknown) => {
    // Read-modify-write on the latest copy from the host so concurrent edits elsewhere are not lost.
    const cur = await api.coreSettings().catch(() => l.data ?? {});
    const next = withSetting(cur, key, value);
    const top = key in cur ? key : key.split(".")[0] in cur && isObj(cur[key.split(".")[0]]) ? key.split(".")[0] : key;
    await api.saveCoreSettings({ [top]: next[top] });
    l.set(next);
  }, [l.data]);
  return { ...l, get, save };
}

export type AgentMode = "ask" | "full" | "read";
export const AGENT_MODES: { value: AgentMode; title: string; sub: string }[] = [
  { value: "ask", title: "Ask first", sub: "Asks before anything that changes data or leaves Mini." },
  { value: "full", title: "Make changes in Mini", sub: "Goes ahead inside Mini without asking. Still asks before anything leaves Mini or is deleted." },
  { value: "read", title: "Look only", sub: "Reads and answers. Never clicks, types or runs." },
];
export const asMode = (v: unknown): AgentMode => (v === "full" || v === "read" ? v : "ask");

/** Save one core setting without a hook (read-modify-write on the host's latest copy). */
export async function saveSetting(key: string, value: unknown): Promise<void> {
  const cur = await api.coreSettings().catch(() => ({} as Obj));
  const next = withSetting(cur, key, value);
  const top = key in cur ? key : key.split(".")[0] in cur && isObj(cur[key.split(".")[0]]) ? key.split(".")[0] : key;
  await api.saveCoreSettings({ [top]: next[top] });
}
