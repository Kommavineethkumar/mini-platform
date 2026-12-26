// The icons chosen lately, on this device: the newest first. Only a convenience, so nothing is said when they cannot be kept.
import { mini } from "@mini/sdk";
import { emojiOf } from "./model";

const KEY = "look:lately", MOST = 18;
let here: string[] | undefined;
export const recentIcons = {
  now: (): readonly string[] => here ?? [],
  async read(): Promise<readonly string[]> {
    if (here) return here;
    const v = await mini.kv.get<unknown>(KEY).catch(() => null);
    here ??= Array.isArray(v) ? v.filter((e): e is string => !!emojiOf(e)).slice(0, MOST) : [];
    return here;
  },
  add(icon: string): void {
    here = [icon, ...(here ?? []).filter((e) => e !== icon)].slice(0, MOST);
    mini.kv.set(KEY, here).catch(() => { /* they hold until Notes is closed */ });
  },
};
