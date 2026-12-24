// Gives a Bot Studio tab "Check this change": the button's press, and the sheet to draw while it is open. The check belongs to the
// tab, so closing the sheet stops a check that is running and keeps what it found; nothing outlives the Studio.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { checkKey } from "../../core/bot-check";
import { prices } from "../../core/pricing";
import { readSettings } from "../../core/settings";
import type { Conversation } from "../../core/types";
import type { Controller } from "../controller";
import { lazyModule } from "../lazy";
import { sandboxSetup, studioPlatform } from "./actions";
import { ChangeCheck } from "./changeCheck";

const LazySheet = lazyModule(() => import("./ChangeCheckSheet").then((m) => m.ChangeCheckSheet));

/**
 * `dirty`: there is an edit to check. `edits`: the edit as text, so a result can be told from one made for another edit. `apply`:
 * the bot as saving would leave it.
 */
export function useChangeCheck(c: Controller, conv: Conversation, dirty: boolean, edits: string, apply: (bot: Conversation) => Conversation): { open?: () => void; sheet: ComponentChildren } {
  const [shown, setShown] = useState(false);
  const [, draw] = useState(0);
  const held = useRef<ChangeCheck>();
  useEffect(() => () => held.current?.dispose(), []);
  const open = () => {
    held.current ??= new ChangeCheck({
      platform: studioPlatform(c),
      getConversation: (id) => c.store.getConversation(id), getRun: (id) => c.store.getRun(id),
      setup: (bot) => sandboxSetup(c, bot),
      prices: () => { try { return prices(readSettings(c.mini.settings).modelPrices); } catch { return {}; } },
    }, conv.id, () => draw((n) => n + 1));
    setShown(true);
  };
  const close = () => { held.current?.stop(); setShown(false); };
  return {
    ...(dirty ? { open } : {}),
    sheet: shown && held.current ? <LazySheet check={held.current} title={conv.title} edit={{ key: `${checkKey(conv)}${edits}`, apply }} onClose={close} /> : null,
  };
}
