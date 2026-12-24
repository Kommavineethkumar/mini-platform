// The links on a board's tasks that only this person sees (privateWork.ts), kept in `storage.kv` on this device. Every change is
// written one after another over what is stored by then, so two open boards add up. Nothing here opens a room or calls the portal.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { KvStore } from "./personal";
import { FULL_PRIVATE, allLinks, changePrivate, privateLinkOf, readPrivate, withPrivate } from "./privateWork";
import type { PrivateLink, PrivateWork } from "./privateWork";
import { FULL_TASK, NO_LINKS } from "./linkedWork";
import { useTidyWork } from "./useTidyWork";

const APP = "dev.mini.teamboard";
const NONE: readonly PrivateLink[] = [];

export interface PrivateLinks {
  links: readonly PrivateLink[];
  /** "already" when it is there; throws an Error whose message can be shown. */
  add: (task: string, work: PrivateWork) => Promise<"added" | "already">;
  remove: (link: PrivateLink) => Promise<void>;
  putBack: (link: PrivateLink) => Promise<void>;
  /** A task is gone: so are its links. They are remembered while this board is open, for `restore`. */
  forget: (task: string) => void;
  /** The task came back (an undone delete): so do its links. */
  restore: (task: string) => void;
}

/** What went wrong, in words: the limits say it themselves, anything else is the store's. */
const why = (e: unknown): Error => (e instanceof Error && (e.message === FULL_TASK || e.message === FULL_PRIVATE) ? e : new Error("This could not be saved on this device. Try again."));

export function usePrivateWork({ enabled, store, storeKey, workspace, tasks, isGone }: {
  enabled: boolean; store: KvStore; storeKey: string; workspace: string;
  tasks: readonly { id: string }[]; isGone: (task: string) => Promise<boolean>;
}): PrivateLinks {
  const [read, setRead] = useState<{ store: KvStore; key: string; links: readonly PrivateLink[] } | null>(null);
  const links = read?.store === store && read.key === storeKey ? read.links : NONE;

  useEffect(() => {
    if (!enabled) return;
    let live = true, asked = 0;
    const look = () => { const mine = ++asked; store.get(storeKey).then((raw) => { if (live && mine === asked) setRead({ store, key: storeKey, links: readPrivate(raw) }); }, () => { /* the board works without them */ }); };
    look();
    const offStored = mini.on("storage.changed", (e) => { if (e.appId === APP && e.workspace === workspace && e.key === storeKey) look(); });
    const offShown = mini.on("visibility", (visible) => { if (visible) look(); });
    return () => { live = false; offStored(); offShown(); };
  }, [enabled, store, storeKey, workspace]);

  const board = useMemo<Omit<PrivateLinks, "links">>(() => {
    let line: Promise<unknown> = Promise.resolve();
    const taken = new Map<string, readonly PrivateLink[]>();
    const change = (edit: (links: readonly PrivateLink[]) => readonly PrivateLink[]): Promise<void> => {
      const done = line.then(() => changePrivate(store, storeKey, edit)).then((now) => { setRead({ store, key: storeKey, links: now }); }, (e) => { throw why(e); });
      line = done.catch(() => {});
      return done;
    };
    const put = async (link: PrivateLink): Promise<"added" | "already"> => {
      let there = false;
      await change((now) => { const next = withPrivate(now, link); there = next === now; return next; });
      return there ? "already" : "added";
    };
    return {
      add: async (task, work) => {
        const link = privateLinkOf(task, work, Date.now());
        if (!link) throw new Error("This task cannot hold links.");
        return put(link);
      },
      remove: (link) => change((now) => (now.some((l) => l.key === link.key) ? now.filter((l) => l.key !== link.key) : now)),
      putBack: async (link) => { await put(link); },
      forget: (task) => {
        void change((now) => {
          const gone = now.filter((l) => l.task === task);
          if (!gone.length) return now;
          taken.set(task, gone);
          return now.filter((l) => l.task !== task);
        }).catch(() => { /* never shown without the task, and tidied up later */ });
      },
      restore: (task) => {
        void change((now) => {
          const back = (taken.get(task) ?? []).filter((l) => !now.some((x) => x.key === l.key));
          return back.length ? [...now, ...back] : now;
        }).then(() => { taken.delete(task); }, () => mini.ui.toastError("The links only you see on this task could not be put back."));
      },
    };
  }, [store, storeKey]);

  const now = useRef({ links, board }); now.current = { links, board };
  useTidyWork({
    on: enabled && links.length > 0, tasks, isGone, forget: board.forget,
    read: () => { const at = now.current.board; return { links: allLinks(NO_LINKS, now.current.links), same: () => now.current.board === at }; },
  });
  return { links, ...board };
}
