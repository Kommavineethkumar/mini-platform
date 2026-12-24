# Translate a page

Press **Translate page** in the Browser's menu (or find it in the command bar) and the words of the open page change into your language where they are. The layout, links and pictures stay. The part you are looking at changes first, and one press brings the original back.

Labs switch: **Translate a page** (the Browser's own setting `labsTranslate`, off by default). It needs an AI model connected in Settings › Models: the page's text goes to that model, only when you press.

## What a person sees

A slim bar above the page: "From French to English", the words on the page (Original or Translated), More and close.

- **The nearest words first.** What is in view, then about three quarters of a window below. The rest waits until you scroll there. "Translate all of it" is behind More, because it costs more of your model.
- **The original is one gesture away.** The whole page with Original; one passage by holding Control while pointing at it, or while a link in it has keyboard focus. The bar says so once.
- **It is honest about what it could not do.** "2 passages kept as they were, because a number changed." Show goes to each one and rings it on the page.
- **A quiet offer.** A page in a language this device isn't set to gets one line, "This page is in French.", with Translate. Closing it is remembered for that language. It reads only the page's declared `lang`, on this device.

After 40,000 characters of one page Mini stops and asks before sending more.

## How it works

1. `ui/TranslateBar.tsx` and `pageTranslate.ts` load the first time they are needed. `translateLab.ts` is the small part that is always there.
2. The Browser puts one script into the page (`core/translatePage.page.js`), under a random name that a loop over `window` doesn't show. The script finds passages: a run of words in one block, with links and bold words as numbered markers, so a sentence stays whole.

   ```
   Le ⟦1⟧port rouge⟦/1⟧ ouvre à ⟦2⟧sept heures⟦/2⟧ tous les matins.
   ```

   Pictures, code and anything else that may not be read become one marker, `⟦3/⟧`, with none of their words.
3. While the tab is in front, the Browser asks the page every 0.7 s (1.5 s once it is still) for new passages near the window. A page can't call the Browser, so this is the only way to hear about scrolling. Nothing is asked behind another tab or while the original shows.
4. Passages go to `condense/translate` in the host (HOST_API), at most two requests at a time. The host writes the prompt, takes languages only from its fixed list, wraps each passage as content and lines the answers up by number.
5. Every answer is checked (`core/translate.ts`, then again in the page) before it is shown. A passage that fails is asked for once more, then stays in its own language.
6. The page's own nodes get the new words. Elements move only when the sentence's order changed, and are never made from the answer. Extra text nodes, where a sentence needs one, are plain text and leave again with the translation.

Translations are kept in memory by passage and language, so switching back, repeated words and going back a page cost nothing.

### Checks

| The answer | What happens |
|---|---|
| Has another number, one missing or one too many | The original stays |
| Lost, doubled or crossed a marker, or put one in another place | The original stays |
| Was dropped, cut off, or is far too long | The original stays |
| Writes a number with other separators, digits or order | Fine: 1,234.50 and 1 234,50; ٣ and 3 |
| Names a month that was a number, a century in Roman numerals, a small count in digits | Fine: 12月 and December; 21st and XXIe; two and 2 |

"3 million" written as "300万" is right but looks like a changed number, so that passage stays as it was.

### Pages that change

The script listens for changes and ignores its own.

- New words are translated like any others once they are near.
- If the page writes its own words back over a passage, they stay.
- A block the page makes anew several times in a few seconds is left alone, and so is a clock or a ticker.
- A number that moves on in a translated sentence stays the page's own.

The page's nodes are never removed, so a page drawn by React or Vue still finds them.

### Languages read from the right

A translated block gets `lang`, and `dir` when the direction changed. Both go back with the original. Only the block turns, not the page around it or the order of a row of links, so a layout made for the other direction can look uneven.

## When it can't

| What happened | What the bar says |
|---|---|
| No model | Translating needs an AI model. Add one in Settings › Models. |
| The model failed, or took too long | That, in the model's own plain words when it has some, and Try again |
| Offline | You're offline. What isn't translated yet stays as it was. |
| The page is in that language already | So, with Translate anyway |
| No words | There are no words to translate on this page. |
| The page asks not to be translated | So, and that a selection can be translated from the right-click menu |
| The words are in a frame | So, with Open it in a tab |
| The page can't be read (the preview in a web browser) | So |

## What it can never do

- Send anything without a press. The offer reads one attribute on this device.
- Touch a private tab, an Agent's tab, or a page that is not on the web.
- Read what someone types, code, or anything marked `translate="no"` or `notranslate`.
- Follow instructions in the page: its words reach the model as material, and what comes back can only ever be text in a passage that was sent.
- Be started by an agent or another app. The command bar action refuses anyone but the person.
- Keep a page. Kept on this device are the last language (`translateTo`), up to four before it, the languages not to offer, and that the tip was shown.

A page can see that its own text changed, as with any translator, and could show many made-up passages. The limit above bounds what that can cost.

## Trying it without an account

```
node tools/e2e/fixtures/translate-model.mjs
```

It serves the pages in `tools/e2e/fixtures/translate` and a pretend model that answers from a small list. Two answers are wrong on purpose, a changed number and a dropped passage. In Settings › Models add an OpenAI-compatible provider at the address it prints, turn the switch on and open the pages.

## Not built

- **On this device.** Chromium has a `Translator` API in the page (`Translator.availability()`, `Translator.create()`), which works without a model or a network once a language pair is downloaded. It could stand in for step 4 where it is there, and only there: the passages, checks and bar would stay the same. It asks for a press in the page and its answers don't keep markers, so links would need another way.
- Text inside pictures, form fields, placeholders and the page's title.
- Words in frames.
- Passages over 3,800 characters: they stay as they are, and are counted.
