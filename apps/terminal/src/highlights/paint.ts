// A rule's look in the colours a terminal has now. Every colour is one of the theme's own, moved lighter or darker until it reads on what is
// behind it, so a highlight never makes a line harder to read. Pure.
import type { ITheme } from "@xterm/xterm";
import { FALLBACK, findColors } from "../theme";
import { isDark, lifted, mix, readColor } from "../themes/model";
import type { Color, Rule, Span } from "./model";

export interface Paint { fg?: string; bg?: string; under?: string }
const READS = 4.5;
const hex = (v: string | undefined, or: string): string => readColor(v)?.hex ?? or;

export class Painter {
  private readonly base: string;
  private readonly ink: string;
  private readonly dark: boolean;
  /** `plain`: without grounds of its own, while the find bar marks what it found with its own. */
  constructor(private readonly theme: ITheme, private readonly plain = false) {
    this.base = hex(theme.background, FALLBACK.dark.bg);
    this.dark = isDark(this.base);
    this.ink = hex(theme.foreground, FALLBACK[this.dark ? "dark" : "light"].fg);
  }
  color(c: Color): string { return lifted(hex(this.theme[c], this.ink), this.base, READS); }
  private ground(r: Rule): string { return mix(this.base, this.color(r.color), r.look === "line" ? (this.dark ? 0.2 : 0.14) : this.dark ? 0.38 : 0.26); }

  of({ rule, ground }: Pick<Span, "rule" | "ground">): Paint {
    // While the find bar is open the letters read on its marks too.
    const c = this.plain ? lifted(this.color(rule.color), findColors(this.dark).activeMatchBackground, READS) : this.color(rule.color);
    if (this.plain) return rule.look === "underline" ? { under: c } : { fg: c };
    if (rule.look === "background" || rule.look === "line") { const bg = this.ground(rule); return { bg, fg: lifted(this.ink, bg, READS) }; }
    if (!ground) return rule.look === "underline" ? { under: c } : { fg: c };
    const bg = this.ground(ground);
    return rule.look === "underline" ? { bg, fg: lifted(this.ink, bg, READS), under: c } : { bg, fg: lifted(c, bg, READS) };
  }
}
