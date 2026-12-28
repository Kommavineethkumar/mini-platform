# Made apps in other languages (Builder)

Someone who describes an app in their own language gets an app in that language. Its dates, numbers and money are
written the way they expect, its lists sort and search by that language, and teammates with different settings share
one app without a record being misread.

## What Mini does, and what a made app adds

Mini writes in English everywhere. The country a person picks in Settings decides only how a date, a time and an
amount look (`@mini/types/region`), and the shell passes it to every app (`installHome`). A made app gets that same
installer. What it adds is a language of its own: a made app may be in any language, and its `<html lang>` says which.

| | Decided by |
| --- | --- |
| The words of the app, of Mini's pieces in it, of days and months, "in two days" | the app's language |
| The order of a list, and what a search finds | the app's language |
| 12 or 24 hours, the first day of the week, the marks in a number | the country of whoever looks |
| Which currency an amount is in | the app: one named currency for everyone, never the country of whoever looks |

An app in English gets exactly what Mini's own apps get. One that is told no country stays as it was before.

## Where it lives

- `core/app/language.ts`: which language a page is in (its `lang`, or its letters when it names none or names English
  over text in another script), the styles that language needs, and `languageBoot`, the script that runs before the
  app's own.
- `core/app/words.ts`: Mini's own words in a made app (search, sort, the form, Undo, messages, errors) in 19 languages.
  A language without a list keeps the English words. `translate` swaps whole literals in the pieces' source when the
  page is built, so the running app carries only its own language.
  A new text in a piece goes into `KIT_WORDS` with its translations, and a new sentence of `fits` in records.ts into
  `KIT_ERRORS`; until then it shows in English.
- `core/app/say.ts`: how a window of Mini's around a made app says its texts. The text stands in the code as one whole English
  sentence, `say("{0} of {1} are here", 3, 5)`, and what a person wrote only goes in through `{0}`. Each window has one list:
  `core/app/reportsWords.ts` for the Reports window and `core/app/yoursWords.ts` for "Yours", the line that opens an app with
  your own work. The Records window has `recordsWords.ts`, with `manyWords.ts` for its screens about many records, printing and
  saving, and `tiesWords.ts` for "How they are linked". The line above shared records, its comments, news, history and meetings
  have `teamWords.ts`; that code is in the SDK (`sdk/js/src/teamSay.ts`), so the app hands it its list when it opens.
  An app carries only its own language's list.
  A new text is written as `say("…")` and goes into the window's list with its translations in the same place in each language;
  the tests (`test/said.ts`) fail while one is missing.
- `core/app/workWords.ts`: why a total or a worked-out field shows none ("Noch kein Wert: Preis"), for the page, Mini's windows and jobs.
- `core/app/tourWords.ts`: the short tour's buttons and the steps it writes itself. A maker's own steps stay as written.
- `core/app/quickTongue.ts`: what a status, a person and a day are called in those languages, for the quick actions on a record
  ([how](builder-app-quick-actions.md)), and the words on their buttons. The app carries only the buttons' words.
- `core/app/prompt.ts`: the app speaks the language of the request, gives its words to the pieces (`labels`, `one`,
  `many`), and names its currency. The person's country and its currency go along with the request when Mini knows it.
- `core/app/flows.ts`, `smoke.ts`: Builder's own try-out presses buttons by what they say, so it knows the words for
  add, save, remove and so on in the same languages.

A new language is one more entry in `KIT_WORDS`, `KIT_ERRORS`, `ACTION_WORDS`, `workWords.ts` and the two lists of `quickTongue.ts`, and
in the list of each window; the tests in `test/app-language.test.ts` and `test/app-quick-tongue.test.ts` say what is missing.

## Room for longer words

Styles for an app that isn't in English: buttons, tabs and column names may take two lines, long words are divided by
the language's own rules, and scripts that reach further above and below the line get taller lines. A language written
from right to left turns the page and the arrows that mean before and after.

## One record, two people

A record keeps a date as `YYYY-MM-DD`, a time as `HH:MM` and an amount as a number. Only what is shown differs, so
"3.12.2026" for one person and "12/3/2026" for another are the same saved value. Every app uses the Gregorian calendar
and the digits 0 to 9, as Mini does. Search takes a word with or without its accents and a day the way the page shows it.

A pasted list or a spreadsheet is read by the country of whoever adds it: 3/4 is 3 April in Germany and 4 March in the
United States.

## Left as it is

- The window that opens one record from Mini speaks the app's language (`core/app/windowWords.ts`). So do Records,
  Reports, "Yours" and the line above shared records. The line about what a record did by itself stays in English.
- A spreadsheet that is saved says Yes and No in English, since those are the words that bringing it in again reads.
- Chinese in traditional characters keeps the English words of Mini's pieces.
- The browser draws a date field in the computer's own format; what it saves is the same.

In a shared app a date with a time is one moment, shown on each person's own clock ([builder-team-data.md](builder-team-data.md), "Times").
