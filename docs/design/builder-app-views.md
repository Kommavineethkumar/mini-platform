# Builder: saved views in made apps

People narrow a list the same way every morning: my open deals, highest value first; what is waiting on others. In an app Builder
made they had to pick the same filters again each time. Now what a list shows can be kept under a name and opened with one choice,
for oneself or for everyone who shares the records.

## What a person sees

- Nothing new until something is searched, filtered or sorted. Then **Save view** stands beside Clear.
- It asks for a name, already filled in from what is picked ("New, Acme"), and says in one line what the view keeps. Where the
  records are shared, also who it is for: **Only me** or **Everyone in Sales**. Only me is what is picked at first.
- Once there is a view, a **Views** list stands before the search box: Everything, Yours, The team's. The chosen one reads
  "View: Still talking".
- The app opens again with the view that was chosen last, on this Mini. Everything takes it off, and so does Clear.
- When a view is open and something else is picked, the buttons are **Save changes** (**Save for everyone** for the team's) and **Save
  as new view**. Nothing is kept by itself, so looking further never changes what a teammate sees.
- **Edit view** renames, changes who it is for, or removes. Remove has Undo.
- When a teammate changes a team's view, it changes for everyone who has it open and has not picked something else since. Who has
  keeps what is on screen, and **Show the new version** stands where Save for everyone did, so that nobody writes over a change they
  have not seen. **Save as new view** keeps their own beside it.
- A view of one linked record that was joined into another shows the one that stayed.
- A view that asks for something that is gone (a client who was removed) finds nothing and says "not here any more". Showing every
  record under the view's name would be wrong without a word.
- A view keeps working when the app's next version calls a field or a choice something else, and for a teammate who still has the
  version before. One that goes by a filter the list does not have reads "(not for this list)" and cannot be picked.

## Where it is offered

- **`finder`** (`core/app/everyday.ts`), so in every app Builder makes with it. The model writes nothing for it. The one thing it is told of
  is `also: { get, set }`: a filter of the app's own beside the finder, such as "only mine", goes into the view with the rest.
- **The lists of ready-made apps** (`core/ready/app.txt`), with what is typed and picked there.
- An app made earlier gets it when it is published or updated again, like every block.

An order given by hand, and pins, belong to the records and not to a view: builder-app-order.md.

A board, calendar or chart that is drawn from what the finder found follows the view too. One drawn from all records does not.

Where the app shows its records as a list, a board or a calendar (`recordViews`, builder-app-kit.md), a view opens the way it was saved. Switching is not
something to save by itself. It counts once a view is open: then the buttons to save the change stand there. While a view is open the
switch belongs to the view, so when the view is left the person's own way is there again.

## How it works

`core/app/views.ts` has both halves.

- **`mini.views(table)`** (`viewKeeper`) keeps them: `list`, `save`, `remove`, `onChange`. It is put into the page beside `mini.table`.
- **`savedViews`** is the block that `finder` and the ready-made lists call. Like the other blocks it is added to the page at the
  preview and at publishing, never to the app's own html.

A view is `{ q, by, sort, also, as }`: the words, the filters by field, the order, what the app itself gave, and list, board or calendar. It holds no records.
`savedViews` compares what is on screen with the view as it was opened, so it knows whether anything changed. A field is kept under its first
name (`moved` in the table's schema), which every version of the app can read, and turned into today's when the view is read.

A person's own are in the app's storage, `app:views:<table>`, and the last chosen one in `app:view:<list>`. They go into a copy of the
app's data like everything else there.

### For the team

The team's views are in one room of the app's shared records, `<key>.views`, through `teamKept` (`sdk/js/src/teamKept.ts`), which knows nothing of
views and can keep any small named thing beside a team's records. The Portal holds that room to the levels of the shared records:

| Level | The team's views |
| --- | --- |
| Can view, guests | Use them. Save their own, for themselves |
| Can add | Also add one, and change or remove the ones they added |
| Can edit, manage | Add, change and remove any |

- A change goes straight to the Portal and says so when it did not arrive: "You are offline. Try again when you are connected." It is
  not queued, because a view that changes for everyone hours later is a surprise. One's own views work offline.
- Two people who change the same view: the second is told that someone else changed it first, also when they come back online with it,
  or had it open in **Edit view** meanwhile.
- They end with the sharing: deleting the shared records deletes them, and "Use only my own records" leaves the person with their own.

## Limits

- 30 of one's own for a table, 60 of the team's; a name of 40 characters; 4,000 characters for what a view keeps.
- One's own views stay on one Mini until the person presses **Use on my other computers** (`builder-own-devices.md`).
- What a page the model wrote filters by hand, with no `finder` and no `also`, is not in a view.
- Names are compared without capitals within one's own and within the team's, so there is only one "Hot leads" in each.
