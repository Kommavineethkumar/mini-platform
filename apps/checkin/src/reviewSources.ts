// What a weekly review reads: the person's own tasks, time focused, events and time blocks. Each is asked by itself, only when an
// installed app offers it, and one that is missing, slow or answers with something else only makes a step smaller. See review.ts.
import { personal, type Context } from "./core";
import { dayString, plusDays } from "./days";
import { readBlocks, readEvents, timeByTask, type Block, type Happening, type TimeOn } from "./review";
import { readBoard, type Client, type NamedBoard } from "./service";

export const MOVE_ACTION = "teamboard.task.update.v1";
/** `board`: this person's tasks. `canMove`: the Board here lets a task be changed. `events`: null when Schedule could not say. */
export interface WeekRead { board: NamedBoard | null; canMove: boolean; time: TimeOn[]; events: Happening[] | null; blocks: Block[] }

const DAY = 86_400_000;
/** The longest one app is waited for before the review goes on without it. */
const WAIT_MS = 12_000;
/** The most days Schedule answers for at once. */
const DAYS_MOST = 31;

async function within<T>(work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<null>(done => { timer = setTimeout(() => done(null), WAIT_MS); })]); }
  catch { return null; }
  finally { clearTimeout(timer); }
}

/** `from`: the moment the review looks back from. `me`: the person's id where others use the same project, "" on their own. `listed`: the actions installed apps offer. */
export async function readWeek(client: Client, c: Context, o: { me: string; from: number; ahead: string; now: number; listed: ReadonlySet<string> }): Promise<WeekRead> {
  const { me, from, ahead, now, listed } = o, shared = !personal(c), today = dayString(now), lastDay = plusDays(ahead, 6);
  const first = [plusDays(today, 1 - DAYS_MOST), dayString(from)].sort().at(-1) ?? today;
  const events = async (a: string, b: string) => readEvents(await client.invoke("schedule.events.list.v1", { from: a, to: b, limit: 100, ...(shared ? { person: me } : {}) }), shared);
  // The days that were and the days to come are asked apart, so a full week behind never hides the one ahead.
  const [board, digests, before, after, planned] = await Promise.all([
    within(readBoard(client, c, true)),
    within(client.invoke("focus.digest.list.v1", { sinceDays: Math.min(90, Math.max(1, Math.ceil((now - from) / DAY))), limit: 200 })),
    within(events(first, today)),
    within(events(plusDays(today, 1), lastDay)),
    within(client.invoke("schedule.blocks.list.v1", { from: first, to: lastDay }).then(readBlocks)),
  ]);
  // Something that runs from one of the two into the other is in both answers.
  const had = new Set((before ?? []).map(e => JSON.stringify(e)));
  const all = before || after ? [...before ?? [], ...(after ?? []).filter(e => !had.has(JSON.stringify(e)))] : null;
  return { board, canMove: listed.has(MOVE_ACTION), time: timeByTask(digests, board, from, now) ?? [], events: all, blocks: planned ?? [] };
}
