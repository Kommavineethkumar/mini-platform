// The Agent's side of a notice in someone's inbox: it goes out behind what was just saved, and one that was dealt with here is
// read there too. docs/design/agent-shared-chats.md
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import type { Person } from "../../core/team/shared";
import { namesOf } from "../../core/team/checks";
import { type About, clearTold, type News, tellPerson, YOUNG_MS } from "../../core/team/tell";
import { MAX_TOLD } from "../../core/team/watch";
import type { Controller } from "../controller";

/** So many can be told at once by hand. */
export const MAX_PICKED = 10;

/** Nobody waits for it: what it is about is saved, and the person finds it in the Agent either way. */
export function tellLater(c: Controller, scope: CollabScope, to: Person, news: News, key: string): void {
  void tellPerson(c.mini.messages, scope, to, news, key).then((told) => {
    if (!told) try { c.mini.ui.toast(`${to.name} wasn't told in their inbox. They see it when they open Agent.`); } catch { /* outside the shell */ }
  });
}

/** The same for those who follow a chat, one after the other, with one line about whoever could not be told. */
export async function tellFollowers(c: Controller, scope: CollabScope, people: readonly Person[], key: string): Promise<void> {
  const missed: string[] = [];
  for (const to of people.slice(0, MAX_TOLD)) if (!await tellPerson(c.mini.messages, scope, to, "updated", key)) missed.push(to.name);
  if (missed.length) try { c.mini.ui.toast(`${missed.length === 1 ? `${missed[0]} wasn't` : `${missed.length} people who follow this weren't`} told of the update in their inbox.`); } catch { /* outside the shell */ }
}

/** People someone picked by hand. That one says who was told too, since telling them is what was asked for. */
export async function tellPicked(c: Controller, scope: CollabScope, people: readonly Person[], news: News, key: string): Promise<void> {
  const told: string[] = [], missed: string[] = [];
  for (const to of people.slice(0, MAX_PICKED)) (await tellPerson(c.mini.messages, scope, to, news, key) ? told : missed).push(to.name);
  const say = (text: string) => { try { c.mini.ui.toast(text); } catch { /* outside the shell */ } };
  if (told.length) say(`${namesOf(told)} ${told.length === 1 ? "finds" : "find"} it in ${told.length === 1 ? "their inbox" : "their inboxes"}`);
  if (missed.length) say(`${namesOf(missed)} couldn't be told. They see it when they open Agent.`);
}

/**
 * Notices about anything but `waiting` are read. A press that uses two things in a row looks once. A notice goes out behind what it is
 * about, so when something was dealt with at once, there is a second look for one that came after that. `since` says when this person
 * last dealt with one that can come up again: only a later notice about it still waits.
 */
export function useClearTold(c: Controller, scope: CollabScope | undefined, about: About, names: readonly string[], waiting: readonly string[], ready: boolean, since?: Readonly<Record<string, number>>): void {
  const held = [...waiting].sort().join(" "), called = [...new Set(names)].sort().join("\n"), dealt = JSON.stringify(waiting.flatMap((key) => since?.[key] ? [[key, since[key]]] : []));
  const was = useRef({ held, late: false });
  useEffect(() => {
    if (!ready || !scope || !c.mini.messages) return;
    const keys = new Set(held.split(" ")), done = new Map<string, number>(JSON.parse(dealt)), due = was.current;
    if (due.held.split(" ").some((key) => key && !keys.has(key))) due.late = true;
    due.held = held;
    let live = true, timer = 0, second = false, away: (() => void) | undefined;
    const look = () => void clearTold(c.mini.messages, scope, about, called ? called.split("\n") : [], (key, at) => keys.has(key) && at > (done.get(key) ?? 0)).then((again) => {
      if (second) due.late = false;
      second = true;
      if (live && (again || due.late)) timer = window.setTimeout(look, YOUNG_MS + 2000);
    }).catch(() => {}); // They stay in the inbox, where they can be read by hand.
    // An open chat takes an update in by itself, which is no sign that someone saw it.
    timer = window.setTimeout(() => { if (about === "follows") away = whenHere(look); else look(); }, 800);
    return () => { live = false; clearTimeout(timer); away?.(); };
  }, [c, scope?.key, ready, held, called, dealt]);
}

/** Runs once the person is at the screen: a window left open shows things to nobody. */
export function whenHere(then: () => void): () => void {
  const signs = ["focus", "pointermove", "pointerdown", "keydown"] as const;
  const stop = () => { for (const s of signs) window.removeEventListener(s, here); };
  const here = () => { if (document.visibilityState === "hidden") return; stop(); then(); };
  if (document.visibilityState !== "hidden" && document.hasFocus()) then();
  else for (const s of signs) window.addEventListener(s, here);
  return stop;
}
