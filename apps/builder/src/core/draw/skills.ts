// The drawing skills: one text for each kind of visual (static/skills/<name>/SKILL.md), read by two readers. Mini's Agent has them from
// this app's package (manifest `skills`) and follows them in a chat; Builder puts the same text in front of its own drawing requests, so
// a visual made while an app is built follows the same method. Builder leaves out the part about chats and says how to answer it.
import iconSkill from "../../../static/skills/draw-app-icon/SKILL.md?raw";
import pictureSkill from "../../../static/skills/draw-picture/SKILL.md?raw";
import themeSkill from "../../../static/skills/design-theme/SKILL.md?raw";

/** A skill's method: without its front matter and without the part about working in a chat. */
export const methodOf = (skill: string): string => skill.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/\n## In a chat\n[\s\S]*$/, "\n").trim();

export const ICON_METHOD = methodOf(iconSkill);
export const PICTURE_METHOD = methodOf(pictureSkill);
export const THEME_METHOD = methodOf(themeSkill);
