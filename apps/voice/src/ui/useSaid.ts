// The team's messages for the whole Voice view: the room is opened once, so the mode switch can show that one arrived and listening goes
// on while the person looks elsewhere. In a person's own workspace nothing is loaded and nothing is opened.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import { mini } from "@mini/sdk";
import { peopleMet, type Person } from "../core/people";
import { handoffToHear, heardFrom, inOrder, isNews, messageToHear, withHeard } from "../core/listenNew";
import { isMessageKey, type NewMessage, type TeamMessage } from "../core/teamSay";
import { recordingGoesTo } from "../core/providers";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import { askPeople } from "../session/people";
import type { SayTeam } from "../session/sayTeam";
import { joined } from "../words/take";
import { useTeamHere, type HandoffsView } from "./useHandoffs";
import { useListen, type Listen } from "./useListen";
import type { Reader } from "./useReader";
import { useLateWords, type Speech } from "./useDictation";
import type { VoiceView } from "./useVoice";

/** `refused`: it waited for a connection and could not be sent after all. */
export type Draft = NewMessage & { refused?: true };
/** Whom a message or a task here can be for. */
export interface People {
  /** This person's id. */
  me: string;
  /** By name, this person included. */
  list: Person[];
  /** It is everybody there. Without Board it is only who wrote here before. */
  whole: boolean;
  /** Somebody is about to be picked. */
  ask(): void;
}
export interface SaidView extends Pick<HandoffsView, "phase" | "status" | "canWrite" | "fresh" | "look" | "retry" | "answers"> {
  team: SayTeam | null;
  list: TeamMessage[];
  /** A teammate's, of the last days, that was neither heard nor opened on this device. */
  isNew(m: TeamMessage): boolean;
  heard(key: string): void;
  /** Of messages and handoffs, one after another. */
  listen: Listen;
  /** The keys of all that is new, in the order it is read. */
  news: { keys: string[]; messages: number; handoffs: number };
  /** What is written and not sent yet, for this workspace. In memory only, and kept while Voice is open. */
  draft: Draft;
  write(d: Draft): void;
  /** This one went: what was written since stays. */
  sent(d: Draft): void;
  /** What is typed or said as an answer to a message, kept until it is shared; null lets go of it. */
  writeAnswer(message: string, text: string | null): void;
  /** What is said into a box that is gone, added to what is written in this workspace. */
  addLate(): (words: string) => void;
  /** `was`: what the box began with, where nothing was changed in it. */
  addLateAnswer(message: string, was: string): (words: string) => void;
  people: People;
  speech: Speech;
}

/** For each workspace, on this device only: which messages were heard, and the time of the newest at the last look. Nobody is told what was heard. */
const heardKey = (scope: string) => `voice.team.heard:${encodeURIComponent(scope)}`;
interface Known { heard: string[]; looked: number }
const readKnown = (v: unknown): Known => {
  const x = (v ?? {}) as { heard?: unknown; looked?: unknown };
  return { heard: heardFrom(x.heard), looked: typeof x.looked === "number" && Number.isFinite(x.looked) ? x.looked : 0 };
};
const NOTHING: Draft = { text: "", to: "" };

/** The people of a workspace change rarely. */
const PEOPLE_MS = 10 * 60_000;

export function useSaid(voice: Pick<VoiceView, "state" | "call">, host: Host, cfg: VoiceSettings, reader: Reader, handoffs: HandoffsView): SaidView {
  const { where, again, retry } = useTeamHere();
  const speech: Speech = { ...useLateWords(voice), sentTo: async () => recordingGoesTo(cfg, (await host.speech()).listeners, !!host.platform.webSpeech) };
  const [team, setTeam] = useState<SayTeam | null>(null), [failed, setFailed] = useState(false);
  const [known, setKnown] = useState<Known | null>(null);
  /** Counts the room's changes (`list` is read again for each), and those of the drafts and answers. */
  const [turn, setTurn] = useState(0), [, setWritten] = useState(0);
  const [answers] = useState<SaidView["answers"]>(() => new Map());
  const [drafts] = useState(() => new Map<string, Draft[]>());
  const more = () => setWritten((n) => n + 1);
  /** What is read belongs to the workspace it was started in. */
  const stopRef = useRef(() => {});

  useEffect(() => {
    if (!where) return;
    let live = true, open: SayTeam | null = null;
    const offs: (() => void)[] = [];
    setFailed(false);
    void import("../session/sayTeam").then((m) => m.openSayTeam(mini.collab)).then(async (t) => {
      if (!live || !t) { t?.close(); if (live) setFailed(true); return; }
      open = t;
      offs.push(t.onChange(() => setTurn((n) => n + 1)));
      const was = await mini.kv.get<unknown>(heardKey(t.key)).catch(() => undefined);
      if (!live) return;
      offs.push(t.onUnsent((u) => {
        // Never over what was written there since: a message waits behind the one being written.
        if ("to" in u) { const waiting = (drafts.get(t.key) ?? []).filter((d) => d.text.trim()); drafts.set(t.key, [...waiting, { ...u, refused: true }]); }
        else if (!answers.get(u.answers)?.text.trim()) answers.set(u.answers, { text: u.text, refused: true });
        more();
      }));
      setKnown(readKnown(was));
      setTeam(t);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; for (const off of offs) off(); open?.close(); setTeam(null); setKnown(null); stopRef.current(); };
  }, [where, again]);

  const list = useMemo(() => team?.list() ?? [], [team, turn]);
  const heardSet = useMemo(() => new Set(known?.heard), [known]);
  const isNew = (m: TeamMessage) => !!known && isNews(m, heardSet, Date.now());
  const newest = list.reduce((most, m) => (m.mine || m.waiting ? most : Math.max(most, m.at)), 0);
  const fresh = !!known && list.some((m) => isNew(m) && m.at > known.looked);
  const now = useRef({ team, known, list, newest, fresh });
  now.current = { team, known, list, newest, fresh };
  const keep = (next: Known) => {
    const { team: t } = now.current;
    if (!t) return;
    now.current.known = next;
    setKnown(next);
    void mini.kv.set(heardKey(t.key), next).catch(() => { /* it is new again next time */ });
  };
  const heard = useCallback((key: string) => {
    const n = now.current;
    if (!n.known || n.known.heard.includes(key)) return;
    // Those that are gone are forgotten, but only where the list is known to be whole.
    keep({ ...n.known, heard: withHeard(n.known.heard, key, n.team?.status() === "live" ? n.list : null) });
  }, []);
  const look = useCallback(() => { const n = now.current; if (n.known && n.fresh && !frameHidden()) keep({ ...n.known, looked: n.newest }); }, []);
  // What this person may no longer read is not read to them either.
  const messages = team?.status() === "access-removed" ? [] : list, shared = handoffs.status === "access-removed" ? [] : handoffs.list;
  const messageOf = (key: string) => messages.find((m) => m.key === key), handoffOf = (key: string) => shared.find((h) => h.key === key);
  const listen = useListen(speech, host, reader, (key) => !!(messageOf(key) ?? handoffOf(key)), (key) => {
    const m = messageOf(key), h = m ? undefined : handoffOf(key);
    return m ? messageToHear(m) : h && handoffToHear(h);
  }, (key) => (isMessageKey(key) ? heard : handoffs.heard)(key));
  stopRef.current = listen.stop;
  const newMessages = messages.filter(isNew), newHandoffs = shared.filter(handoffs.isNew);
  // Read when they are changed, not when this was drawn: a message that was refused may have joined them since.
  const key = team?.key ?? "", drafted = () => drafts.get(key) ?? [];
  const [found, setFound] = useState<{ key: string; people: Person[] } | null>(null), asked = useRef({ key: "", at: 0 });
  const listed = found?.key === key ? found.people : null;
  const people: People = {
    me: team?.myId ?? "",
    list: useMemo(() => listed ?? (team ? peopleMet(list, handoffs.list, { id: team.myId, name: team.me }) : []), [listed, team, list, handoffs.list]),
    whole: !!listed,
    ask() {
      if (!team || (asked.current.key === key && Date.now() - asked.current.at < PEOPLE_MS)) return;
      asked.current = { key, at: Date.now() };
      void askPeople(mini, team.myId).then((l) => { if (l) setFound({ key, people: l }); else if (asked.current.key === key) asked.current.at = 0; });
    },
  };
  const redraft = (next: Draft[]) => { if (team) drafts.set(team.key, next); more(); };
  return {
    phase: !where ? "none" : team ? "open" : failed ? "failed" : "opening", team, list, status: team?.status() ?? "loading", canWrite: !!team?.canWrite(), fresh, look, retry, answers, isNew, heard, listen, speech,
    news: { keys: inOrder(newMessages, newHandoffs), messages: newMessages.length, handoffs: newHandoffs.length },
    draft: drafted()[0] ?? NOTHING,
    writeAnswer(message, text) { if (text === null) answers.delete(message); else answers.set(message, { text }); more(); },
    write(d) { const rest = drafted().slice(1); redraft(d.text.trim() || d.to.trim() || !rest.length ? [d, ...rest] : rest); },
    addLate: () => (words) => { const [d = NOTHING, ...rest] = drafts.get(key) ?? []; drafts.set(key, [{ ...d, text: joined(d.text, words) }, ...rest]); more(); },
    addLateAnswer: (message, was) => (words) => { answers.set(message, { text: joined(answers.get(message)?.text ?? was, words) }); more(); },
    people,
    sent(d) { redraft(drafted().filter((x) => x !== d)); },
  };
}
