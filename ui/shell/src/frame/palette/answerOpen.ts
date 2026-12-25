// The launcher's side of "Answer here": when its row is offered, and what the answer view may do outside itself (put the words
// where the person was typing, save a note, go on in the Agent, open Settings › Models). The exchange is in memory only: it is
// dropped when the launcher closes or is shown again, when the workspace changes and when Mini locks.
import * as MINI from "@mini/types/appIds";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import { paletteFits, paletteSession } from "../../state/desktopBridge";
import { handOver as dispatchPalettePayload } from "./floating";
import { protection, showsLock } from "../../state/lock";
import type { PaletteItem } from "../../state/rank";
import { activeWorkspaceId, navigate, openView } from "../../state/store";
import type { Place, PlaceHost } from "../picker/Place";
import { answerRows, askedOf, exchangeText, isAnswerRow, type Asked, type Turn } from "./answerHere";
import type { BarSelection } from "./barRows";
import { attachmentsOf, type Mention } from "./mention";
import { readMentions, type Read } from "./mentionRun";

const AGENT_APP = MINI.agent, NOTE_CREATE = "notes.create.v1", MODELS_PAGE = "settings/models";

/** One question and what followed it. `turns` is replaced as the exchange goes on, never changed in place. */
export interface Exchange { asked: Asked; turns: Turn[] }

/** What an answer can do once it is there. A way that cannot be used now is left out. */
export interface AnswerWays {
  agentId: string;
  copy: (text: string) => void;
  /** Reads what was added to the question with "@", when something was. */
  given?: () => Promise<Read>;
  /** Only when there is a caret to put it at. */
  insert?: (text: string) => void;
  save?: (text: string) => void;
  /** The Agent opens with the exchange attached and `typed` in its message box. Nothing is sent. */
  agent: (exchange: Exchange, typed: string) => void;
  connect: () => void;
  /** The launcher stays open after an action and Mini's own messages show beside it. */
  stays: boolean;
}

/** The hand-off to the Agent, small enough for the message the floating launcher sends. */
export function handOver(x: Exchange, typed: string, fits: (params: Record<string, unknown>) => boolean): Record<string, unknown> {
  const things = attachmentsOf(x.asked.given ?? []);
  const params = (max: number, all = false) => ({ source: "launcher", attachments: [...(all ? things : []), { kind: "text", label: "Quick answer", text: exchangeText(x.asked, x.turns, max) }], ...(typed.trim() ? { prefill: typed.trim() } : {}) });
  // What was added goes along again; from the floating launcher only as far as its message holds it.
  if (things.length) { const p = params(20_000, true); if (fits(p)) return p; }
  for (const max of [20_000, 5_000, 2_000]) { const p = params(max); if (fits(p)) return p; }
  return params(600);
}

const ids = (a: Asked) => (a.things ?? []).map((m) => m.hit.id).join("\n");
const same = (a: Asked, b: Asked) => a.question === b.question && a.selection?.text === b.selection?.text && ids(a) === ids(b);
const load = () => import("../picker/AnswerPlace");

/** `offer` is off where something better answers what was typed (a calculation, a pasted line). */
export interface HereDeps { locked: boolean; offer: boolean; standalone: boolean; agentId?: string; q: string; selection: BarSelection | null; /** Added to the question with "@". */ things: readonly Mention[] }
export interface OpenDeps { host: PlaceHost; actions: readonly ActionInfo[]; push: (p: Place) => void; /** Where typed words would go: a caret, or nothing. */ caret: boolean }

export function useAnswerHere({ locked, offer, standalone, agentId, q, selection, things }: HereDeps) {
  const kept = useRef<Exchange | null>(null);
  // The row's words change once a question is answered: counted when the view closes.
  const [seen, setSeen] = useState(0);
  const shut = locked || showsLock(protection.value);
  const session = paletteSession.value;
  useEffect(() => { kept.current = null; setSeen((n) => n + 1); }, [shut, activeWorkspaceId.value, standalone && session.seq, standalone && session.shown]);
  const on = !shut && offer && agentId === AGENT_APP;
  const items = useMemo(() => (on ? answerRows(q, selection, (a) => !!kept.current?.turns.some((t) => t.a) && same(kept.current.asked, a), things) : []), [on, q, selection, things, seen]);
  // Ready before Return is pressed on the row, so the first letters of a follow-up are never lost.
  useEffect(() => { if (items.length) void load().catch(() => {}); }, [items.length > 0]);

  const open = (it: PaletteItem | undefined, d: OpenDeps): boolean => {
    if (!it || !isAnswerRow(it)) return false;
    if (shut) return true;
    const asked = askedOf(it);
    if (!kept.current?.turns.length || !same(kept.current.asked, asked)) kept.current = { asked, turns: [] };
    const { host } = d, note = d.actions.find((a) => a.id === NOTE_CREATE);
    const ways: AnswerWays = {
      agentId: AGENT_APP, stays: host.stays, copy: host.copy,
      ...(asked.things?.length ? { given: () => readMentions(asked.things ?? [], d.actions) } : {}),
      ...(d.caret ? { insert: host.insert } : {}),
      ...(note ? { save: (text) => { if (!host.stays) host.close(); void host.run(note, { text }, false); } } : {}),
      agent: (x, typed) => {
        const view = (params: Record<string, unknown>) => ({ kind: "view", appId: AGENT_APP, params, placement: "beside" });
        const params = handOver(x, typed, (p) => !standalone || paletteFits(view(p)));
        host.close();
        if (standalone) dispatchPalettePayload(view(params)); else openView({ appId: AGENT_APP, params, placement: "beside" });
      },
      connect: () => { host.close(); if (standalone) dispatchPalettePayload({ kind: "route", route: MODELS_PAGE }); else navigate(MODELS_PAGE); },
    };
    d.push({ kind: "answer", title: "Answer here", icon: "chat", exchange: kept.current, ways, left: () => setSeen((n) => n + 1) });
    return true;
  };
  return { items, open };
}
