// The project brief (src/brief.ts, src/BriefPanel.tsx): it replaces the notes view while open, in a team workspace or project.
// `useBrief` holds which brief is open and the edit being made in it; `useBriefPanel` loads the panel's code when first
// needed; `BriefSlot` draws it.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { useUnsaved } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import type { BriefArrangement, BriefRoom, Section } from "../brief";
import type { BriefEdit } from "../BriefPanel";
import { collabApi } from "./collabApi";
import type { Announce } from "./types";

const loadBriefPanel = () => import("../BriefPanel");
let cachedBriefMod: Awaited<ReturnType<typeof loadBriefPanel>> | null = null;
let inflightBriefMod: ReturnType<typeof loadBriefPanel> | null = null;

export function useBriefPanel(open: boolean) {
  const [mod, setMod] = useState(() => cachedBriefMod);
  useEffect(() => {
    if (!open || mod) return;
    if (cachedBriefMod) { setMod(() => cachedBriefMod); return; }
    let cancelled = false;
    inflightBriefMod ??= loadBriefPanel().then((m) => { cachedBriefMod = m; inflightBriefMod = null; return m; });
    const p = inflightBriefMod;
    void p.then((m) => { if (!cancelled) setMod(() => m); });
    return () => { cancelled = true; };
  }, [open, mod]);
  return cachedBriefMod ?? mod;
}

export function useBrief(ctx: typeof mini.context, scope: CollabScope | null) {
  /** The project brief replaces the notes view while open; `briefShare` is a personal note waiting for the share confirmation. */
  const briefIdentity = JSON.stringify([ctx?.account, ctx?.org, ctx?.workspace, ctx?.project, scope?.key, scope?.self?.id]);
  const [briefOwner, setBriefOwner] = useState<string | null>(null);
  const briefOpen = briefOwner === briefIdentity;
  const briefEdits = useRef(new Map<string, BriefEdit>());
  /** An edit of a section that was not saved, also while the brief is closed: Mini asks before it quits over it. */
  const [briefTyped, setBriefTyped] = useState(false);
  useUnsaved(briefTyped);
  const rememberBriefEdit = (previous: BriefEdit, next: BriefEdit | null) => {
    if (next && (next.heading !== next.base?.heading || next.body !== next.base?.body)) {
      briefEdits.current.set(briefIdentity, next);
    } else if (briefEdits.current.get(briefIdentity) === previous) {
      briefEdits.current.delete(briefIdentity);
    }
    setBriefTyped(briefEdits.current.size > 0);
  };
  const [briefShare, setBriefShare] = useState<{ title: string; text: string; also?: string[] } | null>(null);
  const closeBrief = () => { setBriefOwner(null); setBriefShare(null); };
  useEffect(() => {
    if (briefOwner !== null && !briefOpen) closeBrief();
  }, [briefOwner, briefOpen]);
  const openBrief = useCallback(async () => {
    const c = collabApi();
    if (!c) throw new Error("The project brief needs a team workspace or project.");
    const { BRIEF_ENTRY_BYTES, BRIEF_ROOM, validSection } = await import("../brief");
    return c.room<Section, BriefArrangement>(BRIEF_ROOM, { scope: "team", validate: validSection, maxEntryBytes: BRIEF_ENTRY_BYTES }) as Promise<BriefRoom>;
  }, []);
  return { briefIdentity, briefOwner, setBriefOwner, briefOpen, briefEdits, rememberBriefEdit, briefShare, setBriefShare, closeBrief, openBrief };
}
export type Brief = ReturnType<typeof useBrief>;

export function BriefSlot({ shown, briefMod, brief: { briefIdentity, briefEdits, rememberBriefEdit, briefShare, setBriefShare, closeBrief, openBrief }, announce }: {
  /** In a team scope with the brief open. */
  shown: boolean; briefMod: ReturnType<typeof useBriefPanel>; brief: Brief; announce: Announce;
}) {
  if (!(shown && briefMod)) return null;
  return (
    <briefMod.BriefPanel open={openBrief} kv={mini.kv} share={briefShare}
      publishShare={(room, text) => briefMod.initializeSharedBrief(room, text, () => collabApi()?.teamScope?.(), mini.request)}
      initialEdit={briefEdits.current.get(briefIdentity)} onEditChange={rememberBriefEdit}
      onShareDone={(outcome) => {
        setBriefShare(current => current === briefShare ? null : current);
        if (outcome === "cancelled") announce("Not shared. The note is still personal.");
      }}
      onClose={closeBrief} />
  );
}
