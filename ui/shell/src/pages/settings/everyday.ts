// Settings search, in the words of somebody with a problem and not a setting in mind: "too bright", "my eyes hurt", "stop the pop-ups",
// "make it faster". Each line has the words people try and the settings that help, best first, as [section, row]. Pure data and one
// lookup; findAll.ts lists what it finds among the other results. A setting's own other names belong in search.ts, not here.
type Place = readonly [section: string, row: string];
interface Everyday { says: readonly string[]; rows: readonly Place[] }

export const EVERYDAY: readonly Everyday[] = [
  { says: ["too bright", "bright", "eyes hurt", "tired eyes", "eye strain", "glare", "night", "easier on the eyes", "dim"], rows: [["appearance", "theme"], ["appearance", "auto-look"], ["appearance", "text-size"], ["appearance", "contrast"]] },
  { says: ["too small", "tiny", "cannot read", "hard to read", "can't read", "bigger letters", "make bigger", "larger", "bigger", "read better", "glasses", "poor sight", "low vision"], rows: [["appearance", "text-size"], ["appearance", "contrast"], ["appearance", "targets"], ["appearance", "font"]] },
  { says: ["too big", "smaller", "more room", "more space", "fit more", "cramped", "crowded"], rows: [["appearance", "density"], ["appearance", "text-size"], ["appearance", "sidebar"], ["general", "layout-mode"]] },
  { says: ["dizzy", "motion sick", "stop moving", "too much movement", "things moving", "seasick"], rows: [["appearance", "motion"], ["appearance", "transparency"]] },
  { says: ["pop-ups", "popups", "popup", "pop up", "interrupt", "interruptions", "distracting", "distraction", "distractions", "too many notifications", "annoying", "leave me alone", "quiet", "silence", "focus", "concentrate", "meeting"], rows: [["notifications", "dnd"], ["notifications", "notification-apps"], ["notifications", "topbar-alerts"], ["notifications", "show-notifications"]] },
  { says: ["noise", "noisy", "beep", "ding", "loud", "sounds", "no sound"], rows: [["notifications", "agent-finished-sound"], ["voice", "voice-speak"], ["voice", "voice-noise"]] },
  { says: ["slow", "faster", "speed up", "make faster", "freezes", "hangs", "laggy", "uses too much memory", "heavy", "fan"], rows: [["tabs", "tab-memory"], ["tabs", "tab-sleep"], ["diagnostics", "system-monitor"], ["diagnostics", "slow-moment"], ["running", "running-list"]] },
  { says: ["spying", "track me", "tracking", "who can see", "who sees", "private", "secret", "safe", "is it safe", "security", "secure"], rows: [["privacy", "touch-across"], ["privacy", "lock-idle"], ["agent", "trust"], ["privacy", "protection"], ["privacy", "retention"]] },
  { says: ["sharing my screen", "share my screen", "presentation", "projector", "hide private", "someone looking"], rows: [["privacy", "presenting"], ["notifications", "notification-details"], ["notifications", "dnd"]] },
  { says: ["new computer", "new laptop", "move computer", "lost everything", "save everything", "copy of my data", "safe copy"], rows: [["general", "settings-save"], ["privacy", "backup-make"], ["privacy", "backup-restore"], ["privacy", "backup-auto"]] },
  { says: ["undo", "messed up", "broken", "went wrong", "back to normal", "as it was", "original", "start again", "default"], rows: [["general", "changed-settings"], ["privacy", "backup-restore"], ["diagnostics", "diagnostics-summary"]] },
  { says: ["forgot my password", "forgot password", "locked out", "cannot sign in", "can't sign in"], rows: [["privacy", "recovery-key"], ["accounts", "account-password"], ["privacy", "passphrase"]] },
  { says: ["money", "expensive", "too expensive", "price", "cost", "costs", "bill", "cheap", "cheaper", "spend", "spending"], rows: [["models", "run-spending-limit"], ["models", "run-costs"], ["models", "run-easy-steps"]] },
  { says: ["stop asking", "asks too much", "keeps asking", "stop asking me", "too many questions"], rows: [["agent", "agent-mode"], ["agent", "trust"], ["agent", "add-rule"]] },
  { says: ["what can the agent do", "control the agent", "stop the agent", "limit the agent", "agent access", "ai access"], rows: [["agent", "agent-mode"], ["agent", "agent-apps"], ["agent", "trust"], ["agent", "rules"]] },
  { says: ["remove ai", "no ai", "turn off ai", "without ai"], rows: [["models", "providers"], ["agent", "agent-apps"], ["agent", "agent-mode"]] },
  { says: ["from my phone", "on my phone", "mobile", "tablet", "ipad", "another computer", "away from my desk", "from home"], rows: [["relay", "relay-status"], ["relay", "relay-devices"], ["relay", "relay-link-on"]] },
  { says: ["pretty", "colours", "colors", "make it mine", "personalise", "personalize", "customise", "customize", "prettier", "skin", "background picture"], rows: [["appearance", "theme-pack"], ["appearance", "accent"], ["appearance", "look"], ["appearance", "icon-pack"], ["appearance", "font"]] },
  { says: ["too many tabs", "lost tab", "lost my tabs", "closed tabs"], rows: [["tabs", "tab-tidy-offer"], ["tabs", "tab-layout"], ["general", "reopen-windows"]] },
  { says: ["wrong time", "wrong date", "american dates", "monday", "euro", "rupee", "rupees", "pound", "dollar"], rows: [["general", "region"], ["general", "region-clock"], ["general", "region-week"]] },
  { says: ["read aloud", "talk to it", "hands free", "hands-free", "listen to me", "dictate", "dictation"], rows: [["voice", "voice-shortcut"], ["voice", "voice-speak"], ["voice", "voice-input"]] },
  { says: ["leave no trace", "forget everything", "wipe", "erase", "clear everything", "clean up"], rows: [["privacy", "delete-history"], ["privacy", "retention"], ["about", "data-delete"]] },
  { says: ["help", "how do i", "lost", "learn", "new here", "getting started"], rows: [["general", "welcome-tour"], ["general", "tips-so-far"], ["shortcuts", "shortcuts-list"]] },
];

const plain = (s: string): string => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim();
/** Words around the problem, not part of it ("make the text ... please"). */
const AROUND: ReadonlySet<string> = new Set(["a", "an", "the", "my", "me", "i", "it", "its", "it's", "is", "are", "to", "in", "on", "of", "for", "and", "or", "how", "do", "can", "you", "please", "want", "would", "like", "mini", "this", "that", "be", "with", "turn", "set", "change", "make", "use", "get", "setting", "settings", "option", "where"]);
/** The words of `q` that say what is meant. All of them, when nothing else is left. */
export function meant(q: string): string {
  const all = plain(q).split(" ").filter(Boolean), kept = all.filter((w) => !AROUND.has(w));
  return (kept.length ? kept : all).join(" ");
}

/**
 * The settings that help with what was typed, best first, and the words that say so. A saying counts when it is what was typed, or
 * stands whole inside it ("my eyes hurt at night"); while it is being typed, its start does once four letters are there.
 */
export function everydayFor(q: string): { says: string; rows: readonly Place[] } | undefined {
  const typed = plain(q), core = meant(q);
  if (typed.length < 3) return undefined;
  const exact = EVERYDAY.flatMap((e) => e.says.filter((s) => { const m = meant(s), p = plain(s); return p === typed || m === core || ` ${typed} `.includes(` ${p} `); }).map((says) => ({ says, rows: e.rows })));
  if (exact.length) return exact.sort((a, b) => b.says.length - a.says.length)[0];
  if (typed.length < 4) return undefined;
  const found = EVERYDAY.find((e) => e.says.some((s) => plain(s).startsWith(typed)));
  const says = found?.says.find((s) => plain(s).startsWith(typed));
  return found && says ? { says, rows: found.rows } : undefined;
}
