// The pictures of the bots the palette finds. The list a bot hit comes from only says a bot has a picture; its bytes are
// asked of the Agent after the results are up, so a slow or failing read never holds back a row. The palette searches on
// every keystroke, so what was read is kept here for as long as the palette is open and a picture is asked for once.
import { signal } from "@preact/signals";
import { BOT_PICTURE_ACTION, readBotPictures, type ActionInfo, type Context, type InvokeRequest, type InvokeResponse } from "@mini/types";
import type { CrossHit } from "./crossSearch";

/** The most pictures kept at once; the palette lists a handful of bots, so this is only a ceiling. */
const KEEP = 48;

/** The pictures read so far, by bot id. */
export const botPictures = signal<Record<string, string>>({});
/** Bots being asked for now, and bots that answered without a picture: neither is asked for again until the palette closes. */
const asking = new Set<string>();
const missed = new Set<string>();

/** Forget every picture: the palette closed, or the workspace in front changed. */
export function clearBotPictures(): void {
  botPictures.value = {};
  asking.clear();
  missed.clear();
}

/**
 * Read the pictures of the bot hits in `hits` that have one and are not already read, and add them to `botPictures`.
 * Never rejects: a bot whose picture cannot be read is left out and keeps its generated face.
 */
export async function loadBotPictures(
  hits: readonly CrossHit[],
  actions: readonly ActionInfo[],
  invoke: (r: InvokeRequest) => Promise<InvokeResponse>,
  context?: Context,
): Promise<void> {
  // Only a read-only action is run for what a person merely typed.
  const action = actions.find((a) => a.id === BOT_PICTURE_ACTION && a.sideEffect === "none");
  if (!action) return;
  const bots = hits.filter((h) => h.kind === "bot" && h.ref && !asking.has(h.ref) && !missed.has(h.ref)).map((h) => ({ id: h.ref ?? "", look: h.look }));
  if (!bots.length) return;
  const ids = bots.map((b) => b.id);
  const mine = bots.filter((b) => botPictures.value[b.id] === undefined && b.look?.picture === true).map((b) => b.id);
  for (const id of mine) asking.add(id);
  let read: Record<string, string> = {};
  try {
    read = await readBotPictures(
      bots,
      async (id) => {
        const r = await invoke({ action: action.id, input: { botId: id }, ...(context ? { context } : {}) });
        return r.status === "ok" ? r.output : undefined;
      },
      { have: botPictures.value },
    );
  } finally {
    for (const id of mine) asking.delete(id);
  }
  for (const id of mine) if (read[id] === undefined) missed.add(id);
  // A bot in this list that no longer says it has a picture loses the one that was kept; bots not in it keep theirs.
  const kept = Object.entries(botPictures.value).filter(([id]) => !ids.includes(id));
  botPictures.value = Object.fromEntries([...kept, ...Object.entries(read)].slice(-KEEP));
}
