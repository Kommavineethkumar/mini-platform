# Ask without changing (Builder, Labs)

Turned on with the Builder setting `labsAskAbout` (also in Settings › Labs). On while the no-code view (`labsNoCode`) is on, until the person moves this switch.

## What it does

Once something is typed, a quiet second button, **Ask**, shows beside **Send** in Builder's chat.
Send asks for a change; Ask sends the same words as a
question about the app ("Why is the total wrong?", "Could this work offline?", "What would make it quicker to use?"). The answer
comes into the chat in a few plain sentences, marked **Question**, and ends with "Nothing in your app changed." No turn is added,
no version is made, and the app gains no capability.

When one change would help, the answer says so under it: "A change that would help: Count empty rows as zero", with **Put in
the box**. That puts the words in the box for you to read, edit and send. Nothing is sent by itself.

An answer streams in as it is written and can be stopped. Questions and answers stay while the app is open; they are not saved
with it. Each question remembers the last four, so you can follow up ("And on a phone?").

## Where it comes from

Lovable's Chat mode, which plans and answers without editing code, and the "ask" modes in Cursor and Bolt.

## What Mini adds

- **Plain words only.** The model is told never to show code or name functions and classes, and any code it sends anyway is
  left out. Answers talk about what you see and do in the app.
- **About the version on show.** After a step back (Undo, Go back to this version) the answer reads that version, not the newest.
- **Keeps the app's notes in mind** when App notes is on.
- **The answer turns into a change in one press**, as your own words, so asking and changing stay one conversation.

## Not done

- Not seen in a running Mini; covered by unit and render tests with a fake model.
- Large apps are cut to their first 40,000 characters for a question, and the model is told the rest was left out.
