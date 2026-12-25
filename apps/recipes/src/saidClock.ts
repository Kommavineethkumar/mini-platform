// A time of day in a sentence. What is kept, and what agents and files read, is always "17:00". The screens say it as the person's
// own clock does (Settings, General, Clock): the view sets that once, as it opens (main.tsx). Pure.
let say = (at: string): string => at;

export const sayTimesWith = (how: (at: string) => string): void => { say = how; };

/** "17:00" as the reader says it. Anything else is left as it is. */
export const saidAt = (at: string | undefined): string => (at && /^([01]?\d|2[0-3]):[0-5]\d$/.test(at) ? say(at) : `${at}`);

/** "5:00 PM" or "17:00", by the person's clock. */
export const ownClock = (at: string): string => { const [h = 0, m = 0] = at.split(":").map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); };
