// Keep in touch, as People uses it (docs/design/people.md, "How it lives beside Keep in touch"). Opening a person's page only
// searches there by their name. A person is added there, a talk is noted there, and everyone there is read, only on a press.
import { mini } from "@mini/sdk";
import { ask, askNow, check, forget, type LoadOptions, onScreen, place, stopped, sweep, whyOf } from "./ask";
import { type Back, backOf, cardsFrom, hasOwnName, inTouch, type InTouch, type Meant, SEARCH_MOST, type Sent, TAKE_BACK, whoIs } from "./core/keepintouch";
import type { Answer } from "./core/together";
import type { Contact, FileRead } from "./types";

const SEARCH = "keepintouch.people.search.v1", GET = "keepintouch.person.get.v1", ADD = "keepintouch.person.add.v1", TALKED = "keepintouch.talked.v1";
/** People read at the same time. */
const AT_ONCE = 4;

/** The last answer came from the app itself, so the next page can hold its place while it asks. */
let here = false;
export const wasHere = (): boolean => here;

async function search(input: Record<string, unknown>, { signal, fresh }: LoadOptions): Promise<Answer> {
  check(signal);
  await onScreen(signal);
  check(signal);
  const from = place();
  sweep([SEARCH], fresh);
  const a = await ask(SEARCH, input);
  check(signal);
  if (place() !== from) throw stopped();
  here = a.ok || a.why !== "absent";
  return a;
}

/** Whom Keep in touch has for this person. `namesake`: someone else in People has their name. Rejects only with an AbortError. */
export async function loadInTouch(contact: Contact, o: LoadOptions = {}, namesake = false): Promise<Meant> {
  if (!hasOwnName(contact)) return { at: "away" };
  const a = await search({ query: contact.name, limit: SEARCH_MOST }, o);
  return a.ok ? whoIs(contact, a.value, namesake) : a.why === "absent" ? { at: "away" } : { at: "failed", why: a.why };
}
export const forgetInTouch = (): void => forget([SEARCH]);

/** Whether there is anyone there to bring in. */
export async function anyoneThere(o: LoadOptions = {}): Promise<boolean> {
  const a = await search({ limit: 1 }, o);
  return a.ok && totalOf(a.value) > 0;
}
const totalOf = (v: unknown): number => { const n = (v as { total?: unknown } | null)?.total; return typeof n === "number" ? n : 0; };

/** One change there, on the person's press. What was read before it is asked for again. */
async function change<T>(action: string, input: object): Promise<T & { who: InTouch | null }> {
  try {
    const r = await mini.call<T & { person?: unknown }>(action, input);
    return { ...r, who: inTouch(r?.person) };
  } finally { forgetInTouch(); }
}
export const addThere = (sent: Sent): Promise<{ who: InTouch | null }> => change(ADD, sent);
/** `back`: how to take it back, when Keep in touch said so in a way that is known here. */
export async function talkedToday(id: string): Promise<{ who: InTouch | null; already?: boolean; back: Back | null }> {
  const r = await change<{ already?: boolean; undo?: unknown }>(TALKED, { id });
  return { who: r.who, ...(r.already ? { already: true } : {}), back: r.already ? null : backOf(r.undo, id) };
}
export const takeBack = (back: Back): Promise<{ who: InTouch | null }> => change(TAKE_BACK, back);

/** Opens the person there, or the app when it is not clear who is meant. */
export function openThere(id?: string): void {
  try { mini.ui.openView({ app: "dev.mini.keepintouch", view: "main", ...(id ? { params: { person: id } } : {}) }); } catch { mini.ui.toastError("Keep in touch could not be opened."); }
}

/** Everyone there as cards, up to `SEARCH_MOST`, and how many there are in all. Rejects with a sentence for the person. */
export async function readEveryone(): Promise<{ read: FileRead; total: number }> {
  const from = place();
  const need = (a: Answer): unknown => {
    if (place() !== from) throw stopped();
    if (a.ok) return a.value;
    throw new Error(`${a.why === "absent" ? "Keep in touch is not installed any more" : a.why === "refused" ? "People is not allowed to read Keep in touch" : "Keep in touch could not be read"}, so nothing was brought in.`);
  };
  const now = async (action: string, input: Record<string, unknown>): Promise<Answer> => {
    try { return await askNow(action, input); } catch (e) {
      // Someone who was deleted there in the meantime is not a failure.
      if (action === GET && whyOf(e) === "failed" && (e as { code?: unknown }).code === "not_found") return { ok: true, value: null };
      return { ok: false, why: whyOf(e) };
    }
  };
  const answer = need(await now(SEARCH, { limit: SEARCH_MOST })) as { people?: unknown } | null;
  const rows = (Array.isArray(answer?.people) ? answer.people : []).flatMap((v) => inTouch(v) ?? []), people: unknown[] = [];
  for (let at = 0; at < rows.length; at += AT_ONCE) {
    const some = await Promise.all(rows.slice(at, at + AT_ONCE).map(({ id }) => now(GET, { id, contact: true, talks: 1 })));
    for (const a of some) people.push((need(a) as { person?: unknown } | null)?.person);
  }
  return { read: cardsFrom(people), total: totalOf(answer) };
}
