// "Fill it with sample data", said in the chat (docs/design/builder-samples.md): the app has that already, so it happens at once and
// no model is asked. Only an ask that says nothing else counts; "add sample data for a bakery" is still a change to make. Pure.

const KIND = "(?:samples?|example|test|dummy|demo|fake|made[ -]?up|placeholder|mock)";
const THINGS = "(?:data|records?|entries|rows|items|content|ones)";
const IT = "(?:it|this|(?:my|the|this) (?:app|page|list|lists))";
const START = "(?:(?:please|now|can you|could you|just|ok(?:ay)?),? )*";
const END = "(?: (?:please|now|again|for me|(?:in|to|into|from) " + IT + "|so (?:i|we) can see (?:how )?it(?: looks| works)?))*";
const FILL = new RegExp(`^${START}(?:(?:fill|populate|load|show|open|try) ${IT}(?: up| in)? with (?:some |a few |lots of )?${KIND} ${THINGS}|(?:add|put|load|make|create|insert|show|use|generate|give me)(?: in)? (?:me )?(?:some |a few |the |lots of )?${KIND} ${THINGS})${END}$`);
const CLEAR = new RegExp(`^${START}(?:clear|remove|delete|hide|take (?:out|away)|get rid of|empty)(?: out)?(?: all| the| all the| all of the| my)? ?${KIND} ?${THINGS}?${END}$`);

export function sampleAsk(ask: string): "fill" | "clear" | null {
  const said = ask.toLowerCase().replace(/[.!?]+$/g, "").replace(/\s+/g, " ").trim();
  return FILL.test(said) ? "fill" : CLEAR.test(said) ? "clear" : null;
}

/** What Builder answers. `rows`: the preview shows the person's own rows. */
export const sampleSaid = (what: "fill" | "clear"): string =>
  what === "fill"
    ? "Your app now shows sample records here, each marked “Sample”. They aren’t part of the app. In the app itself, press Records, then Fill it with samples. Clear samples takes them all away and leaves your own."
    : "The sample records are gone from here. In the app itself, press Clear samples. Your own records stay either way.";
