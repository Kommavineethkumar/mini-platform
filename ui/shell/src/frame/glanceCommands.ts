// Glance-safe in the palette (labs.glance; state/glanceSafeStore.ts): one row per audience ("Who's looking: someone beside me" …),
// the current one left out. Spread into frame/commands.ts. Listed only while the lab is on; run by name while it is off (a stale
// menu or shortcut), each does nothing.
import { AUDIENCES, AUDIENCE_LABEL, type Audience } from "../state/glanceSafe";
import { glanceAudience, setGlanceAudience } from "../state/glanceSafeStore";
import { labGlance } from "../state/labs";
import { paletteOpen } from "../state/store";

export const glanceCommandName = (a: Audience) => `glance.${a}`;

export const GLANCE_COMMANDS: Record<string, () => void> = Object.fromEntries(
  AUDIENCES.map((a) => [glanceCommandName(a), () => { if (!labGlance.peek()) return; paletteOpen.value = false; setGlanceAudience(a); }]),
);

const WORDS: Record<Audience, string[]> = {
  you: ["just me", "alone", "show everything", "unhide", "private details", "back"],
  beside: ["someone beside me", "shoulder", "neighbour", "neighbor", "cafe", "open office", "hide", "private details"],
  sharing: ["sharing", "presenting", "screen share", "present", "meeting", "hide", "private details"],
  away: ["away", "stepping away", "afk", "leave", "hide", "private details"],
};

export const GLANCE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = AUDIENCES.map((a) => ({
  name: glanceCommandName(a),
  title: `Who's looking: ${AUDIENCE_LABEL[a].name.toLowerCase()}`,
  sub: AUDIENCE_LABEL[a].sub,
  keywords: ["who's looking", "who is looking", "glance", "glance-safe", "audience", "privacy", "labs", ...WORDS[a]],
  icon: AUDIENCE_LABEL[a].icon,
  available: () => labGlance.value && glanceAudience.value !== a,
}));
