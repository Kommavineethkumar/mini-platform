// The Labs switch of "Choose what an app reads" (sources.ts), and what an app is packaged with. Apart from sources.ts so that
// Builder's first screen, which sets it, does not load the rules.
import type { CatalogAction } from "./crossApp";

/** The Builder app's own Labs switch (manifest setting, off by default). */
export const SOURCES_SETTING = "labsSources";
export const sourcesOn = (settings: Record<string, unknown> | undefined | null): boolean => settings?.[SOURCES_SETTING] === true;

export interface SourcesPackaging {
  /** The app's panel is offered. False: it shows only once the app has a choice. */
  offer: boolean;
  /** What this Mini calls the actions an app may read from. */
  catalog?: readonly CatalogAction[];
}
let ask: () => SourcesPackaging = () => ({ offer: false });
/** Asked each time an app is packaged, wherever that is (Publish, Share, a new name). Set by ui/App.tsx. */
export const onSourcesPackaging = (fn: () => SourcesPackaging): void => {
  ask = fn;
};
export const sourcesPackaging = (): SourcesPackaging => ask();
