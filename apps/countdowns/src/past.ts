// What Countdowns keeps of its past (developer/version-history.md): every change to a countdown, and the deleted ones.
import { keepHistory, type HistoryKind } from "@mini/sdk/history";
import { fromStore, MAX, problem, type Countdown } from "./core";
import { dateText, localDay, timeText } from "./days";

export const HERE = "count:", GONE = "gone:";
export interface Deleted { day: string; countdown: Countdown }

const day = (v?: string) => (v ? dateText(v, localDay(Date.now())) : "");
const countdown: HistoryKind<Countdown> = {
  kind: "Countdown",
  name: (c) => c.name,
  read: fromStore,
  fields: {
    name: { label: "Name" },
    date: { label: "Day", say: day },
    time: { label: "Time", say: (v?: string) => (v ? timeText(v) : "") },
    yearly: { label: "Every year" },
    every: { label: "Comes round", say: (v?: string) => (v ? `Every ${v}` : "") },
    weekdays: { label: "Monday to Friday only" },
    up: { label: "Counts up" },
    start: { label: "Counts from", say: day },
    note: { label: "Note" },
    steps: { label: "Steps", say: (v?: Countdown["steps"]) => (v ?? []).map((s) => `${s.text}${s.date ? `, ${day(s.date)}` : ""}${s.done ? " (done)" : ""}`) },
    tone: { label: "Colour", say: (v?: string) => (v ? v.charAt(0).toUpperCase() + v.slice(1) : "") },
    cover: { label: "Cover", say: (v?: string) => (v ? v.charAt(0).toUpperCase() + v.slice(1) : "") },
    photo: { label: "Picture", say: (v?: string) => (v ? "Your own picture" : "") },
    runs: { label: "Earlier times", say: (v?: Countdown["runs"]) => (v ?? []).map((r) => `${day(r.from)} to ${day(r.to)}`) },
  },
  async mayPut(ctx, _key, _c, there) {
    if (there) return;
    const { keys } = await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: HERE });
    if (keys.length >= MAX) throw problem(`There is room for ${MAX} countdowns. Delete one that has passed first.`);
  },
  // `countdowns.restore.v1` finds a deleted one here, also one that was deleted before there was a history.
  along: ({ key, was, now }) => {
    const at = GONE + key.slice(HERE.length);
    return now ? { deleteKeys: was ? [] : [at] } : { entries: { [at]: { day: localDay(Date.now()), countdown: was as Countdown } satisfies Deleted } };
  },
};
export const past = keepHistory({ app: "dev.mini.countdowns", kinds: { [HERE]: countdown } });
