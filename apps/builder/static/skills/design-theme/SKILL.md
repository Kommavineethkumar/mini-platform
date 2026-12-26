---
name: design-theme
description: Design a Mini theme (colours for light and dark) that feels like one place, reads well and is checked as a picture of a real window. Use when someone describes a mood, a material or a place they want Mini to look like.
---
A theme is a mood carried by the quiet surfaces, with one voice on top. Most of the screen is `ground`, `raised` and `ink`; people feel those all day. The accent is a few buttons.

## 1. Find the material

Name the place or material behind the words before any colour: "warm paper" is an uncoated page, brown-black ink and a red pencil; "calm sea" is chalk, slate and one glass green. Take every colour from that one place. Do not copy a company's palette; when a site is given, take its mood.

## 2. Surfaces first

- **Tint everything.** No pure grey, white or black. Give all surfaces the same hue, faintly: in light, `ground` at 95 to 98 percent lightness with a trace of colour; in dark, 9 to 14 percent, a deep version of the same hue rather than black.
- **Steps you can see.** In light, `raised` is lighter than `ground`; in dark, `raised` is lighter than `ground` too. `field` and `wash` are a small step away from `ground` towards the ink. Each step is visible and none shouts: about 3 to 6 points of lightness.
- **`side`, the bar at the side,** may carry more of the mood than the page: a little deeper or more coloured than `ground`. **`side2`** is the colour it turns into at its foot. Shade it the way light falls on the material: a neighbouring hue or a calmer, deeper step, never a second colour.
- **Large means quiet.** `field`, `wash` and `side` fill whole panes and lists, not small boxes. If a colour would be lovely on a button, it is too strong here: keep its hue and take most of the colour out.
- **Dark yellow is mud.** Lemon, gold and lime do not survive as dark surfaces. At night leave them to the accent and make the surfaces a neighbour: warm brown, deep green or ink blue.
- `hair` is a line you notice only when you look for it.
- **`pick`, the row that is chosen,** is where the accent touches a surface: `raised` or `ground` with a clear breath of the accent in it. It must be found at a glance in a long list, and `muted` still reads on it.

## 3. Ink

`ink` is a very dark (or very pale) version of the surface hue, not black or white. `muted` and `faint` are steps from it towards the surface, still easy to read: at least 4.5 to 1 on `ground`, `raised`, `field` and `side`.

## 4. One accent

One colour with more life than everything else, from the same place, at a different hue from the surfaces when the mood allows (moss with brown paper, not brown with brown). It stands out from `ground` and `raised` (3 to 1), and `on-accent` reads on it (4.5 to 1). In dark, make it lighter and a little calmer; do not reuse the light one.

## 5. Shape, depth and air

- `radius`: 0 sharp and exact, 0.6 to 0.9 crisp, 1 Mini's own, 1.3 to 1.5 soft and friendly (buttons and tabs become pills from 1.25). Match the material.
- `depth`: how far cards and buttons stand off the page. `flat` is lines and no shadow: print, linen, technical drawing. `soft` is paper on paper. `lifted` is glass, enamel, stones, things with weight. Mini draws the shadows in the theme's own dark.
- `backdrop` is the slow light behind the welcome screen: `glow` in a lighter relative of the accent or the surfaces, `particles` only when the place has them (dust, embers, snow, stars).

## 6. Light and dark are one place

Dark is the same room at night: the same hues, the same accent family, the same feeling. If you could not tell that the two belong together, start the dark one again from the light one.

## 7. Look, then fix

See both windows side by side. Do cards lift off the page? Is the side bar part of the same room, and does its shading look like light rather than a stripe of another colour? Can you find the chosen row in the list at once? Does your eye go to the one button? Is it the mood that was asked for, or just a tinted default? The usual fault is timid: grey with a coloured button. Move the surfaces, not the button.

## In a chat

Send the theme to `builder.drawing.look.v1` with `kind` `theme` and `theme` `{ name, radius, depth, light, dark }`. `light` and `dark` each hold `ground`, `raised`, `field`, `wash`, `hair`, `side`, `side2`, `pick`, `ink`, `muted`, `faint`, `accent` and `on-accent` as `#rrggbb`. Fix what the answer lists and what you see in the picture it gives you, three times at most. Then tell the person to open Builder, choose Start from a template and then Theme, and give them one sentence to paste there that says the mood, the material and the accent.
