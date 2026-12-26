// Is a recipe healthy: a word with an icon, and a strip with a bar for each of its last runs (../runHealth.ts). The bars differ
// in height as well as colour, and the strip says itself in words.
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { KEY } from "../core";
import { type Health, type HealthKind, type HealthRun, healthOfRuns, stripWords, wentWord } from "../runHealth";

const ICON: Record<HealthKind, string> = { none: "minus", good: "check", again: "check", partial: "minus", failed: "warn", often: "warn", waiting: "hand" };

export const HealthWord = ({ health }: { health: Health }) => (
  <span class="hl" data-health={health.kind}><Icon name={ICON[health.kind]} size={12} />{health.word}</span>
);

/** Oldest first, so the last run is at the end, as time goes. */
export const RunStrip = ({ runs }: { runs: readonly HealthRun[] }) => (runs.length < 2 ? null : (
  <span class="hl-strip" role="img" aria-label={stripWords(runs)} title={stripWords(runs)}>
    {[...runs].reverse().map((r) => <i key={r.id} data-went={r.went} title={wentWord(r.went)} />)}
  </span>
));

/** The cards that show how a recipe goes, told when a run here may have changed it. */
const showing = new Set<() => void>();
export const healthChanged = (): void => { for (const read of showing) read(); };

/** How each recipe goes, by its id, read once for all cards and again when `fresh` changes or a run here ends. */
export function useHealth(fresh: unknown): ReadonlyMap<string, Health> {
  const [all, setAll] = useState<ReadonlyMap<string, Health>>(new Map());
  useEffect(() => {
    let live = true;
    // Not readable: the cards are as they were without it.
    const read = () => void Promise.resolve().then(() => mini.kv.get<Record<string, HealthRun[]>>(KEY.runHealth)).then((v) => {
      if (live && v && typeof v === "object") setAll(new Map(Object.entries(v).flatMap(([id, runs]) => (Array.isArray(runs) && runs.length ? [[id, healthOfRuns(runs)] as const] : []))));
    }, () => undefined);
    read();
    showing.add(read);
    return () => { live = false; showing.delete(read); };
  }, [fresh]);
  return all;
}
