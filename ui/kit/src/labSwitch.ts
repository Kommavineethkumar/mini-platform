// Shared boolean lab-switch store & Preact hook for apps listening to `labs.<id>` commands from the shell.
import { useEffect, useState } from "preact/hooks";

export type LabCommandSource = {
  on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void;
};

export interface LabSwitch {
  readonly command: string;
  readonly on: boolean;
  isOn: () => boolean;
  set: (next: boolean) => void;
  subscribe: (fn: (on: boolean) => void) => () => void;
  watch: (m: LabCommandSource) => () => void;
  use: () => boolean;
}

/** Create an isolated boolean lab switch backed by a `labs.*` shell command. */
export function createLabSwitch(command: string): LabSwitch {
  let value = false;
  const subs = new Set<(on: boolean) => void>();
  const set = (next: boolean): void => {
    if (next === value) return;
    value = next;
    for (const fn of [...subs]) fn(value);
  };
  const subscribe = (fn: (on: boolean) => void): (() => void) => {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  };
  const watch = (m: LabCommandSource): (() => void) =>
    m.on("command", (cmd) => {
      if (cmd?.name !== command) return;
      set((cmd.args as { on?: unknown } | undefined)?.on === true);
    });
  const use = (): boolean => {
    const [cur, setCur] = useState(value);
    useEffect(() => {
      setCur(value);
      return subscribe(setCur);
    }, []);
    return cur;
  };
  return {
    command,
    get on() {
      return value;
    },
    isOn: () => value,
    set,
    subscribe,
    watch,
    use,
  };
}

export type LabSettingsSource = {
  readonly settings: Record<string, unknown>;
  on(ev: "settings", fn: (settings: unknown) => void): () => void;
};

const readCurrentSettings = (source: LabSettingsSource): Record<string, unknown> | undefined => {
  try {
    return source.settings;
  } catch {
    return undefined;
  }
};

/** Whether the app setting switch `key` is on: only a real `true` counts, unless `defaultOn` is true (graduated from Labs). */
export const labSwitchOn = (key: string, settings?: Record<string, unknown>, defaultOn = false): boolean =>
  defaultOn ? settings?.[key] !== false : settings?.[key] === true;

/** Follow a settings-backed app lab switch without a reload; re-reads on subscribe so flips between render and effect are kept. */
export function useSettingsLabSwitch(source: LabSettingsSource, key: string, defaultOn = false): boolean {
  const [on, setOn] = useState(() => labSwitchOn(key, readCurrentSettings(source), defaultOn));
  useEffect(() => {
    const off = source.on("settings", (settings) => setOn(labSwitchOn(key, settings as Record<string, unknown>, defaultOn)));
    setOn(labSwitchOn(key, readCurrentSettings(source), defaultOn));
    return off;
  }, [source, key, defaultOn]);
  return on;
}
