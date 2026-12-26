// The page's side of "Remind me to check in" (remind.ts): what is set here, the one quiet offer, and the buttons on the card.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { explain, type Context } from "./core";
import { ANSWER, clock, MINUTE, OFF, OFFER_AFTER, offsetFor, placeId, SET, whenInside, type Answer, type Book, type Reminder } from "./remind";
import { takePresses, type Press } from "./remindCard";
import { changeBook, loadBook, type AnswerOutput, type SetOutput } from "./remindRun";
import type { Client } from "./service";

/** A press on Write it that no page acted on by then is let go: the person has moved on. */
const WRITE_FOR = 2 * MINUTE;
/** Mini may still be on its way to this workspace when the page opens, and refuses its storage until it is there. */
async function patiently<T>(go: () => Promise<T>, still: () => boolean): Promise<T> {
  for (let tries = 0; ; tries++) {
    try { return await go(); } catch (e) { if (tries === 5 || !still()) throw e; }
    await new Promise(r => setTimeout(r, 300 * (tries + 1)));
  }
}
const samePlace = (a: Context, b: Context) => a.workspace === b.workspace && placeId(a) === placeId(b);
const say = (text: string) => { try { mini.ui.toast(text); } catch { /* not hosted */ } };
const ask = (answer: Answer, context?: Context | null) => mini.call(ANSWER, { answer }, ...(context ? [{ context }] : [])) as Promise<AnswerOutput>;

export interface Said { text: string; back?: Reminder }
export interface Remind {
  /** Null while it is not known, or none is set. */
  reminder: Reminder | null;
  known: boolean;
  /** What was just set or turned off; `back` can be set again with one press. */
  said: Said | null;
  offer: boolean;
  set(when: Pick<Reminder, "days" | "time">): Promise<void>;
  off(text?: string): Promise<void>;
  /** A check-in was posted here; `count` is how many this person has written, with it. */
  posted(count: number): void;
  decline(): void;
}

/** `onWrite`: Write it was pressed for the place in front, and the form is to open with its draft. */
export function useRemind(o: { ctx: Context; client: Client; onWrite(): void }): Remind {
  const { ctx, client } = o, [state, setState] = useState<{ ctx: Context; book: Book } | null>(null);
  const [said, setSaid] = useState<Said | null>(null), [offer, setOffer] = useState(false);
  const write = useRef(o.onWrite), here = useRef(ctx);
  write.current = o.onWrite;
  here.current = ctx;
  const book = state?.ctx === ctx ? state.book : null, reminder = book?.list.find(r => r.id === placeId(ctx)) ?? null;

  const read = useCallback(async () => {
    const found = await patiently(() => loadBook(client, ctx), () => here.current === ctx).catch(() => null);
    if (!found || here.current !== ctx) return;
    setState({ ctx, book: found });
    const own = found.list.find(r => r.id === placeId(ctx));
    // The clocks changed, or this computer is in another time zone: the host is told the hour again.
    if (own && own.offset !== offsetFor(own, Date.now())) void (mini.call(SET, { days: own.days, time: own.time }) as Promise<SetOutput>).catch(() => {});
    const wanted = found.write;
    if (!wanted || wanted.id !== placeId(ctx)) return;
    // Taken by one page only, and by none after a while.
    let mine = false;
    await patiently(() => changeBook(client, ctx, b => { mine = b.write?.at === wanted.at; const { write: _, ...rest } = b; return rest; }), () => here.current === ctx).catch(() => { mine = false; });
    if (mine && here.current === ctx && Date.now() - wanted.at < WRITE_FOR) write.current();
  }, [client, ctx]);
  useEffect(() => { setSaid(null); setOffer(false); void read(); return mini.on("visibility", v => { if (v) void read(); }); }, [read]);

  useEffect(() => {
    const answered = async ({ answer, from }: Press) => {
      const away = from?.context && from.context.workspace !== (mini.context as Context).workspace ? from.context : null;
      const { place, again } = await ask(answer, away);
      if (answer === "later" && place) say(again ? `Mini asks again at ${clock(again)}.` : "Mini will not ask again today.");
      if (answer !== "write") return;
      if (!place) { say("That reminder was already answered."); return; }
      const { name: _, ...context } = place;
      if (samePlace(here.current, context)) await reread.current();
      else mini.ui.openView({ view: "main", context });
    };
    return takePresses(p => { void answered(p).catch(e => { if (p.answer !== "dismissed") say(`Mini could not answer the reminder. ${explain(e)}`); }); });
  }, []);
  const reread = useRef(read);
  reread.current = read;

  /** `go` answers what to say of it. */
  const change = async (go: () => Promise<Said>) => {
    const next = await go();
    if (here.current !== ctx) return;
    setOffer(false);
    setSaid(next);
    await read();
  };
  return {
    reminder, known: !!book, said, offer: offer && !reminder,
    set: ({ days, time }) => change(async () => {
      const { problem } = (await mini.call(SET, { days, time })) as SetOutput;
      return { text: `Reminder set ${whenInside({ days, time })}.${problem ? ` ${problem}` : ""}` };
    }),
    off: (text = "Reminder turned off.") => change(async () => {
      await mini.call(OFF, {});
      return { text, ...(reminder ? { back: reminder } : {}) };
    }),
    posted: count => {
      setSaid(null);
      if (book?.list.length) void ask("posted").catch(() => {});
      if (count < OFFER_AFTER || !book || book.offered || book.list.length) { setOffer(false); return; }
      // Offered once: it stays until it is answered or the page closes, and never comes again.
      setOffer(true);
      setState({ ctx, book: { ...book, offered: true } });
      void changeBook(client, ctx, b => ({ ...b, offered: true })).catch(() => {});
    },
    decline: () => setOffer(false),
  };
}
