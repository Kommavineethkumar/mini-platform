// What a model answers when it is asked for a bot's icon: one good drawing, for the tests that need one.
export const KETTLE = `@@IDEA kettle
@@HUE 350
@@HUE2 46
@@FACE 30 38
@@back
<path d="M16 22Q16 6 31 6T46 22" fill="none" stroke="deep" stroke-width="6" stroke-linecap="round"/><path d="M46 36L58 25Q61 24 60 28L52 48Z" fill="deep"/>
@@body
<path d="M18 19H42Q52 26 53 44V50Q53 58 45 58H15Q7 58 7 50V44Q8 26 18 19Z" fill="lit"/>
@@accent
<circle cx="30" cy="17" r="5" fill="mid2"/>`;
/** A model's reply as the host streams it. */
export const chunksOf = async function* (text: string) { yield { type: "text", text }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; };
