// A change that someone asks for in their own copy of an app that others have too (docs/design/builder-says-first.md, "In a copy of one's
// own"). Before the two versions drift apart it is said: somebody added what is not here yet, or a teammate made the same already. The
// change waits for that, once for each such thing. Anything else goes on, with one line on whose app it changes. Worked out from what this
// device has of the team; the model is not asked, and nobody is told anything.
import { splitPointed } from "./point";
import type { BuildChange, BuildVersion, Builder } from "./teamBuild";
import type { TeamApp } from "./teamApps";
import { names } from "./teamAsks";
import { quoted, type Standing } from "./teamOwn";
import { alike, telling } from "./teamSame";
import { whatChanged } from "./teamSuggest";
import type { AppDraft } from "./types";

/** An app that several people build, as it stands for this person. */
export interface BuiltWith { standing: Standing; changes: readonly BuildChange[]; here: readonly Builder[]; /** This person can add to it. */ canAdd: boolean }
/** A copy of an app that a teammate shows. */
export interface CopiedFrom {
  app: Pick<TeamApp, "key" | "by" | "name" | "number" | "version" | "changed">;
  /** The version that the copy has everything of. */
  base: number;
  /** The teammate shows a newer one by now. */
  newer: boolean;
  /** What others suggest for the same app. */
  suggested: readonly Pick<TeamApp, "key" | "by" | "question" | "mine" | "version">[];
}
export type Around = { built: BuiltWith; copy?: undefined } | { copy: CopiedFrom; built?: undefined };

export interface Apart {
  /** What it is about: the same is not said twice. */
  id: string;
  /** "newer": the others have what this app does not. "same": a teammate made this, or is making it. */
  is: "newer" | "same";
  say: string;
  more: string;
  /** What the others have sounds like what is asked for, so it may not be needed any more. */
  maybeThere?: true;
  /** Where it can be looked at: what a teammate made here, or a version that is shown to the team. */
  see?: { owner: string } | { app: string };
}

/** From here on two asks are taken for the same one. Higher than for whole apps (teamSame.ts), since this stops someone who works. */
const SAME = 0.6;
/** A note can hold several asks ("Bigger title; Add a due date"): any of them counts. */
const sounds = (ask: ReadonlySet<string>, note: string | undefined): boolean => Boolean(note && ask.size && [note, ...note.split(/; |\n/)].some((part) => alike(ask, telling(part)) >= SAME));
const own = (name: string) => `${name}'s`;
const YOURS_TOO = "See it before you make it a second time.";

/** What the person should know before `ask` changes their app; undefined where it can simply be made. `told`: what they answered already. */
export function apartBefore(ask: string, around: Around, told: ReadonlySet<string> = new Set()): Apart | undefined {
  const words = telling(splitPointed(ask).said), first = (all: (Apart | undefined)[]) => all.find((a) => a && !told.has(a.id));
  if (around.copy) {
    const { app, base, newer, suggested } = around.copy, there = newer && sounds(words, app.changed);
    return first([
      newer ? {
        id: `newer ${app.key} ${app.version}`, is: "newer", ...(there ? { maybeThere: true as const } : {}),
        say: there ? `${own(app.by)} newer version may have this already: ${quoted(app.changed ?? "")}.` : `${app.by} shows version ${app.number} of ${app.name} now. Your copy has version ${base}.`,
        more: there ? "Bring it in, then see if you still want this change." : `${app.changed ? `New in it: ${quoted(app.changed)}. ` : ""}Bring it in first, so your change is made on the newest version.`,
      } : undefined,
      ...suggested.filter((s) => !s.mine && sounds(words, s.question)).map((s): Apart => ({ id: `same ${s.key} ${s.version}`, is: "same", say: `${s.by} suggested ${quoted(s.question)} to ${app.by}, which sounds like this.`, more: YOURS_TOO, see: { app: s.key } })),
    ]);
  }
  const { standing, changes, here } = around.built, added = standing.behind.filter((v) => !v.mine);
  return first([
    newerThere(added, words),
    ...changes.filter((c) => sounds(words, c.note)).map((c): Apart => ({ id: `same ${c.owner} ${c.version}`, is: "same", say: `${c.by} made ${quoted(c.note)}, which sounds like this. It isn't in the app yet.`, more: YOURS_TOO, see: { owner: c.owner } })),
    ...here.filter((p) => sounds(words, p.doing)).map((p): Apart => ({ id: `doing ${p.id} ${p.doing}`, is: "same", say: `${p.by} is making ${quoted(p.doing ?? "")} right now, which sounds like this.`, more: "You will see theirs here as soon as it is made." })),
  ]);
}
function newerThere(added: readonly BuildVersion[], words: ReadonlySet<string>): Apart | undefined {
  const [newest] = added, like = added.find((v) => sounds(words, v.note));
  if (!newest) return undefined;
  const id = `newer ${newest.version}`, one = added.length === 1;
  if (like) return { id, is: "newer", maybeThere: true, say: `${like.by} added ${quoted(like.note)}, which sounds like this. Your app doesn't have it yet.`, more: "Bring it in, then see if you still want this change." };
  return { id, is: "newer", say: one ? `${newest.by} added ${quoted(newest.note)}. Your app doesn't have it yet.` : `${names([...new Set(added.map((v) => v.by))])} added ${added.length} changes. Your app doesn't have them yet.`, more: `Bring ${one ? "it" : "them"} in first, so your change is made on the newest version.` };
}

/** Said while a change is made that takes this app away from the one that the others have; nothing once it is apart anyway. */
export function onlyHere(app: AppDraft | undefined, around: Around): string | undefined {
  if (around.copy) return !app || whatChanged(app) ? undefined : `This changes only your copy. ${own(around.copy.app.by)} ${around.copy.app.name} stays as it is.`;
  const { standing, canAdd } = around.built;
  return standing.changed ? undefined : `This changes only your app. ${canAdd ? "The others can look at it, and get it when you add it." : "The others keep theirs as it is."}`;
}

/** The newest version is the first that the copy has of its own: the moment to say that its maker can have it too. */
export const firstOwn = (app: AppDraft | undefined): boolean => Boolean(app && app.head > 0 && app.turns[app.head]?.status === "done" && whatChanged(app) && !whatChanged({ ...app, head: app.head - 1 }));
