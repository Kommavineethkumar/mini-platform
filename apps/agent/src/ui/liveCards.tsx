// "Show it live" (Labs, core/liveCards.ts): the offer under the chat's latest answer, and the cards the person put under answers. Nothing
// is put there without the press. A card is kept as a reference beside the chat (`K.liveCards`), not in its record, so a run, an export,
// a copy or a shared chat never carries it, and it goes when the chat is deleted.
import { Button } from "@mini/kit";
import type { WidgetInfo } from "@mini/types";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { liveCardsOn, liveWidgetsFor, readLiveCards, sameCard, withCards, withoutCard, type LiveCardRef } from "../core/liveCards";
import { K, updateKv } from "../core/store";
import type { Conversation, Run } from "../core/types";
import { toastError } from "./common";
import type { Controller } from "./controller";
import { lazyModule } from "./lazy";

const LiveCard = lazyModule(() => import("./LiveCard").then((m) => m.LiveCard));

/** The lab's switch, followed live. */
function useLab(c: Controller): boolean {
  const mini = (c as Partial<Controller>).mini;
  const [on, setOn] = useState(() => liveCardsOn(mini?.settings));
  useEffect(() => (typeof mini?.on === "function" ? mini.on("settings", (v) => setOn(liveCardsOn(v as Record<string, unknown>))) : undefined), [mini]);
  return on;
}

/** `under(run, latest, question)`: what stands under that run's answer. With the lab off nothing is read, drawn or offered. */
export function useLiveCards(c: Controller, conv: Pick<Conversation, "id"> | undefined | null): (run: Run, latest: boolean, question?: string) => ComponentChildren {
  const on = useLab(c), id = on ? conv?.id : undefined;
  const [cards, setCards] = useState<{ chat: string; list: LiveCardRef[] }>();
  const [widgets, setWidgets] = useState<WidgetInfo[]>();
  const chat = useRef(id);
  chat.current = id;

  useEffect(() => {
    if (!id) return;
    const load = () => void c.store.kv.get<unknown>(K.liveCards(id)).then((v) => { if (chat.current === id) setCards({ chat: id, list: readLiveCards(v) }); }, () => undefined);
    load();
    // Put there, or taken out, in the Agent's other view.
    return c.mini.on("storage.changed", (e) => { if ((e as { key?: string }).key === K.liveCards(id)) load(); });
  }, [c, id]);
  useEffect(() => {
    if (!on) return;
    const list = () => void c.mini.widgets.list().then(setWidgets, () => undefined);
    list();
    return c.mini.on("apps.changed", list);
  }, [c, on]);

  if (!id) return () => null;
  const change = async (next: (list: LiveCardRef[]) => LiveCardRef[]) => {
    try {
      const kept = await updateKv<unknown>(c.store.kv, K.liveCards(id), (v) => next(readLiveCards(v)));
      if (chat.current === id) setCards({ chat: id, list: readLiveCards(kept) });
    } catch { toastError(c, "This could not be saved. Try again."); }
  };
  const list = cards?.chat === id ? cards.list : undefined;
  return (run, latest, question) => {
    if (!list) return null;
    const here = list.filter((x) => x.run === run.id);
    // The chat's own place: a card reads the workspace in front, which is not what an answer from another one is about.
    const place = (run.context as { workspace?: string } | undefined)?.workspace;
    if (place && c.mini.context?.workspace && place !== c.mini.context.workspace) return null;
    const refs = latest ? liveWidgetsFor(run, c.state.actions, widgets ?? [], question).map((w): LiveCardRef => ({ run: run.id, app: w.appId, widget: w.id })) : [];
    const offer = refs.filter((r) => !here.some((x) => sameCard(x, r)));
    return <>
      {widgets && here.map((x) => <LiveCard key={`${x.app}/${x.widget}`} c={c} card={x} info={widgets.find((w) => w.appId === x.app && w.id === x.widget)} onRemove={() => void change((l) => withoutCard(l, x))} />)}
      {offer.length > 0 && !here.length && <div class="ag-next"><Button size="sm" kind="ghost" icon="refresh" onClick={() => void change((l) => withCards(l, offer))}>Show it live</Button></div>}
    </>;
  };
}
