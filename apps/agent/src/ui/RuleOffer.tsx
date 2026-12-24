// Under a message that sounds like a rule for good: one quiet button that opens "Your rules" with those words in the box. The
// person's own message and their own press; nothing is kept before they save it there.
import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { soundsLikeRule } from "../core/person-rule-cue";
import type { Controller } from "./controller";

export function RuleOffer({ c, text, open }: { c: Controller; text: string; /** The sheet is open: asked again when it closes, for the rule may be there by then. */ open: boolean }) {
  const fits = !!c.rules && soundsLikeRule(text);
  const [offer, setOffer] = useState(false);
  useEffect(() => {
    if (!fits || open) return;
    let live = true;
    void c.rules.has(text).then((had) => { if (live) setOffer(!had); }, () => { if (live) setOffer(false); });
    return () => { live = false; };
  }, [c, text, open, fits]);
  return fits && offer ? <div class="rule-offer"><Button size="sm" kind="ghost" icon="shield" onClick={() => c.rules.open(text)}>Keep as a rule for every chat</Button></div> : null;
}
