# A tour for people new to a made app

Someone who opens an app that a teammate made and shared gets a short tour of it: a few steps, each a card beside the part it is
about. They can skip it, and see it again whenever they want. The maker can change what it says.

## What a person gets

- It comes once, on the first screen, when Mini opened the app for someone who did not make it here and who has nothing in it yet.
  Someone who has used the app before the tour existed is not new to it.
- At most six steps. Next, Back, Skip and Escape; the last step says where to find it again.
- It asks for nothing and locks nothing: the app can be used while a card is up.
- It does not come over a window of the app's own, while the app opened for one record, or while Mini asks whether to open the
  records that a teammate shares. What a person can do hangs on that answer, so the tour starts after it.
- "Show me around" is in the Command bar while the app is in front, in the app's menu, and on its page in Library.

## Only what they can use

A step that points at a part shows only while the person has that part: it is on the page, it can be seen, and it is not switched
off. The parts an app keeps for some people (`data-mini-needs`, core/app/needs.ts) are gone for the others before the tour looks. So
a viewer and a guest hear nothing of a button for adding, and the count says how many steps there are for them.

It looks again before each step and while one is up. When the part goes, the tour goes on to the next step.

## When the app changes

- Nobody wrote a tour: the app works the steps out from its own page every time, so they are always of the app as it is. A welcome
  with what the app is for, its screens, the main button, and the box to search in, each only if it is there.
- The maker wrote one: a step points at a part by what it is and says (`{ kind: "button", words: "New lead" }`), never by its place in
  the page. A part that got other words or went is skipped. The tour then says less and never points at the wrong thing. About this
  app says how many steps point at something that is gone, and the editor marks them.
- With nothing left to point at and nothing to say, no tour comes.

## Where the maker changes it

About this app, "For new people", and once after the app was first shared. The steps stand beside the app itself, where the picked
step shows as a new person gets it. A maker can put a step in other words, point it at something else, move, add and remove steps, go
back to the suggested ones, or switch the tour off, which keeps the steps. While nobody changed a step, nothing is kept in the draft
and the app goes on working the tour out.

What was changed reaches people with the next version that is shared. It does not come a second time to someone who had it.

## How it is made

- `core/app/tour.ts` holds the steps, what is kept of them, and the code that goes into the package: the kit that finds the parts and
  draws the card, and the start of it. The card stands in a shadow root, so the app's styles and its do not mix, and it takes the
  app's own accent.
- The package has it in a file of its own, `tour.js`, next to the page. It loads after the app, and only when there is a tour to show.
- `Draft.tour` is `{ steps }` or `{ off: true, steps }`. It goes along when an app is handed on, copied to another workspace,
  or customised by someone else, and is read again there.
- Mini says two things to the app and nothing else: that the person may be new (`ui/shell/src/state/appTour.ts`), and that they asked.
  Whether they had it is kept by the app, for this person, in its own storage. An app that keeps nothing can't, so Mini says it once.
- `GET /apps` says `tour: true` for an app whose package has one.
