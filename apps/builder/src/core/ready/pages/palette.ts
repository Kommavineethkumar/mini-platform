import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./palette.html?raw";

const plan = `APP: Colour palettes - Sets of five colours that go together, tried on a poster and a page.
FOR: Anyone who makes a poster, a website, slides or a brand and wants colours that work together.
VIEWS:
- Make: the five colours, new ones for those that are not locked, sliders for the chosen one, and moods to start from
- In use: the set on a poster or a small web page, and which text can be read on each colour
- Saved: every saved set, with search
STYLE: ${STYLES.palette}
FEATURES:
- Press New colours -> the colours that are not locked change, and the locked ones stay
- Start from a mood, or from one colour that the rest is made to go with
- Change a colour with three sliders or by its code
- See the set on a poster and a web page, and swap the colours round
- Copy one colour, or the set as text or as CSS
- Save a set, rename it, open it again, remove it and undo it
RULES:
- Colours are made in OKLCH, where equal steps look equal; one that is too strong for a screen keeps its hue and lightness and gets softer
- A new set runs from dark to light, and follows the first locked colour, or the mood when none is locked
- Text on a colour reads well from a contrast of 4.5, only for large text from 3, and is hard to read below that
- Names are plain words from the hue, how light and how strong a colour is
STATES:
- Saved: with none, a line on how to save a set and a button to make one; with no match, a button that clears the search
MINI: set, saved, mood, fit, sample, turned and view are kept with save(). The widget (the last set saved) is saved with save("widget") from sets the person saved only, in keepSaved().
DONE WHEN:
1. Lock one colour and press New colours: that colour stays, and the other four change
2. Type a code under "Or from one colour" and press Use it: the set holds that colour, locked
3. Press Save this set and open Saved: it is there with a name in plain words; press Remove, then Undo: it is back
4. Close the app and open it again: the set and the saved sets are unchanged`;

export default {
  id: "palette",
  name: "Colour palettes",
  description: "Sets of five colours that go together, tried on a poster and a page",
  icon: "palette",
  html,
  plan,
} satisfies ReadyPage;
