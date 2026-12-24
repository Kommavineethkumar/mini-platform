# Bot icons

A bot has a face in every place Mini lists it: the Agent, search, the menu bar, Recipes, Board, Voice, the Portal, Builder and the rows of
a home widget. In Mini's own icons (Jelly) that face is an icon. In the Classic icons it is the coloured orb it was before.

## What a bot's icon is

The one thing the bot works with, awake: an envelope, a magnifying glass, a siren, with two small eyes.

- It is built like the app icons (`developer/app-icons.md`): two to four solid shapes at different depths on a 64 by 64 canvas, in the
  tones of one hue, lit from the top left. A second hue is for one small touch.
- The two eyes are what no app icon has, so a bot is told from an app at 16 pixels. They are 5.5 by 9 and 14 apart on every bot (smaller
  only where the thing leaves no room, as in the camera's lens). Mouths are rare, and only where the thing has one.
- It has its own outline: no tile, no disc and no ring behind or round it. Orange stays Mini's and the Agent's.
- Nothing the icon needs lies in its lower right corner. The mark that says what the bot is doing sits there at every size: an arc (working),
  a hollow circle (thinking), a dot (waiting for you), a diamond (a problem), two bars (paused), nothing (quiet).

## Which icon a bot wears

The first of these that there is:

1. a picture the person chose, or an icon drawn for this bot (`look.picture`, with `look.drawn` for a drawn one);
2. a letter or emoji the person chose (`look.glyph`);
3. one of Mini's icons that the person chose (`look.icon`, a name from `ui/kit/src/botIcons.ts`);
4. the one that goes with its job (`botIconFor` in `sdk/types/botIcon.ts`): a template's own, else read from its name, then its role, then its
   tagline;
5. one of four that stand for no job, picked by its seed.

The hue is the one the person chose, else the icon's own, else the seed's. A second bot from one template moves on to another hue, so the two
are told apart.

The Agent works out 3 and 4 and sends the name with the bot's look (`agent.bots.list.v1`), so every app draws the same face. An app that does
not know a name draws one of the four. A widget row carries the name, never a picture.

## An icon of its own

A bot made in New bot from no template gets an icon drawn for it once it exists, by the person's own AI model, in two to four requests. Nobody
waits for it: until it is there, and when it does not come out or no model is connected, the bot wears the icon from step 4 or 5. Nothing is drawn
when the person chose a face, when the bot came from a template, or when they use the Classic icons.

`apps/agent/src/core/bot-icon.ts` asks for the drawing with a written method and looks at it with `@mini/draw`, the engine Builder draws app
icons with: read as plain shapes, measured, shown back to the model as a picture, and drawn again when something is wrong. The model says where
the face goes and Mini puts the eyes there. What is kept is a see-through PNG made by Mini from the shapes, never what the model wrote, and it
takes the same way as a chosen picture (`agent.bot.picture.v1`), with the same limit.

To change an icon: the bot's profile, under Avatar. Pick another of Mini's, or say what it should be and press Draw a new icon. Nothing is kept
until the profile is saved.

## Classic

"App icons" in Settings › Appearance decides for bots too. The shell marks `<html data-icon-pack="classic">` on itself and tells app frames in the
`appearance` message (`docs/CONTRACT.md`), and the kit's stylesheet shows the orb with its ring in place of the icon. An icon drawn for a bot, like
the icon drawn for an app a person built, is that bot's own and shows in both.

## Adding an icon to the set

Add it to `ICONS` in `ui/kit/src/botIcons.ts` in tone names, give its job a line in `JOBS` in `sdk/types/botIcon.ts` and its words in
`apps/agent/src/ui/bots/IconFields.tsx`. Look at it at 84, 28, 20 and 16 pixels on light and dark before it goes in.
