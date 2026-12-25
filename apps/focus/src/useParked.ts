// The parked thoughts of the workspace in front (Labs, "Park a thought"), and the notes from teammates kept among them, kept in one `storage.kv` key. It lives with the app
// and not with the field, so a line half written when a block ends, or one that could not be saved, is still there after.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { cleanThought, notThoughts, PARKED_KEY, PARKED_MAX, parseParked, withoutThought, withThought, type Thought } from "./parkedThoughts";
import { changeKey, NOT_READ, readKey, rowsToChange } from "./store";

const FULL = `${PARKED_MAX} thoughts are parked, the most Focus keeps. Clear one to make room.`;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export interface Parked {
  thoughts: Thought[];
  /** The list could not be read. */
  failed: boolean;
  reload: () => void;
  draft: string;
  setDraft: (text: string) => void;
  /** Put a line aside. True once it is kept; one that could not be kept waits in `unsaved`. */
  park: (text: string) => Promise<boolean>;
  unsaved: { thought: Thought; why: string }[];
  retry: () => Promise<boolean>;
  /** Take a thought off the list. It goes at once and comes back if that could not be saved. */
  remove: (id: string) => Promise<boolean>;
  putBack: (t: Thought) => Promise<boolean>;
  /** Leave a thought out for as long as Focus stays open, whatever is stored: something was made of it. */
  hide: (id: string) => void;
  /** Thoughts something is being made of now, so a second press does nothing. */
  making: Set<string>;
  /** The next attempt for a thought whose earlier ones are known to have made nothing, by what was being made. */
  failedTries: Map<string, number>;
}

export function useParked(on: boolean, workspace: string | undefined): Parked {
  const [read, setRead] = useState<{ workspace: string; list: Thought[]; failed: boolean }>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [unsaved, setUnsaved] = useState<{ workspace: string; thought: Thought; why: string }[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const making = useRef(new Set<string>());
  const failedTries = useRef(new Map<string, number>());
  const at = useRef<string>();
  at.current = on ? workspace : undefined;
  // One write at a time, in the order they were asked, so an earlier answer never lands on a later one.
  const last = useRef<Promise<unknown>>(Promise.resolve());

  const show = (ws: string, stored: unknown) => { if (at.current === ws) setRead({ workspace: ws, list: parseParked(stored), failed: false }); };
  const load = () => {
    const ws = at.current;
    if (!ws) return;
    last.current = last.current.then(() => readKey(mini, PARKED_KEY, ws)).then((v) => show(ws, v), () => {
      if (at.current === ws) setRead((r) => ({ workspace: ws, list: r?.workspace === ws ? r.list : [], failed: true }));
    });
  };
  useEffect(() => {
    if (!on || !workspace) { setRead(undefined); return; }
    load();
    const offStorage = mini.on("storage.changed", (e) => { if (e.appId === "dev.mini.focus" && e.workspace === workspace && e.key === PARKED_KEY) load(); });
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) load(); });
    return () => { offStorage(); offVisible(); };
  }, [on, workspace]);
  useEffect(() => () => { at.current = undefined; }, []);

  /** Answers why it could not be done, or undefined when it was. */
  const change = (ws: string, fn: (list: Thought[]) => Thought[] | null): Promise<string | undefined> => {
    const run = last.current.then(() => changeKey(mini, PARKED_KEY, ws, (stored) => {
      const odd = notThoughts(rowsToChange(stored)), list = parseParked(stored), next = fn(list);
      if (!next) throw new Error(FULL);
      return next === list ? stored : next.length || odd.length ? [...odd, ...next] : undefined;
    })).then((stored) => { show(ws, stored); return undefined; }, (e: unknown) => (e instanceof Error && (e.message === FULL || e.message === NOT_READ) ? e.message : "It could not be saved on this device."));
    last.current = run;
    return run;
  };
  const setHiddenId = (id: string, gone: boolean) => setHidden((h) => { const n = new Set(h); if (gone) n.add(id); else n.delete(id); return n; });
  const keep = async (ws: string, thought: Thought): Promise<boolean> => {
    const why = await change(ws, (l) => withThought(l, thought));
    setUnsaved((u) => [...u.filter((x) => x.thought.id !== thought.id), ...(why ? [{ workspace: ws, thought, why }] : [])]);
    return !why;
  };

  const mine = on && workspace !== undefined && read?.workspace === workspace ? read : undefined;
  return {
    thoughts: (mine?.list ?? []).filter((t) => !hidden.has(t.id)),
    failed: mine?.failed ?? false,
    reload: load,
    draft: (workspace && drafts[workspace]) || "",
    setDraft: (text) => { if (workspace) setDrafts((d) => ({ ...d, [workspace]: text })); },
    park: async (text) => {
      const line = cleanThought(text);
      return line && workspace ? keep(workspace, { id: newId(), text: line, at: Date.now() }) : false;
    },
    unsaved: on ? unsaved.filter((u) => u.workspace === workspace) : [],
    retry: async () => {
      const kept: boolean[] = [];
      for (const u of unsaved) if (u.workspace === workspace) kept.push(await keep(u.workspace, u.thought));
      return kept.every(Boolean);
    },
    remove: async (id) => {
      if (!workspace) return false;
      setHiddenId(id, true);
      const why = await change(workspace, (l) => withoutThought(l, id));
      if (why) setHiddenId(id, false);
      return !why;
    },
    putBack: async (t) => {
      if (!workspace) return false;
      const why = await change(workspace, (l) => withThought(l, t));
      setHiddenId(t.id, false);
      return !why;
    },
    hide: (id) => setHiddenId(id, true),
    making: making.current,
    failedTries: failedTries.current,
  };
}
