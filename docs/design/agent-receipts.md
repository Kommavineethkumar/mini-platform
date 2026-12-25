# Receipts in the right apps

A receipt can hold a cost, something to keep with its warranty, and a bill that comes again. The person gives the Agent a photo, a PDF or the text; they get **one card to check**, and one press saves it to Spending, Belongings and Bills.

## How it goes

1. The person adds a photo or a PDF in the Agent, or presses **Add from a receipt** under More in Spending, Belongings or Bills (`ui/kit/src/receiptPhoto.ts`; it opens the Agent with the photo or PDF and the words filled in, and sends nothing).
2. The model reads it and calls `agent.receipt.review.v1` once for each receipt. The tool is loaded through `find_tools`, so it costs a chat without receipts nothing but its name.
3. The action (`core/receipt.ts`, `core/receipt-apps.ts`) checks what the model read, looks in the three apps, and answers with the review. **It saves nothing.** Its step draws the card (`ui/ReceiptCard.tsx`).
4. The person changes what is wrong and saves. Each row goes through its app's own `add` action as the person's own change (`byThePerson`), one after the other (`core/receipt-save.ts`). No model is asked again. **Undo** takes back every row through the way back its app gave.

## What is marked

| On the card | Why |
| --- | --- |
| Hard to read | The model named the value in `unsure` |
| The lines add up to … | `lines` do not come to the total |
| No date found / still to come / more than a year ago | The day is asked once, for the whole receipt |
| The receipt says 40 EUR. Spending counts in INR | The amount is left empty; Mini does not convert |
| Worked out from the receipt's date | The next payment of a bill, when the receipt does not say it |
| Already in … | A cost of the same amount within a day whose words fit, a thing of that name bought within a day (or with that serial number), or a running bill of that name. The row is not ticked |

A receipt with no warranty on it gets none: the model is told to give only what is printed.

## The same receipt twice

What was saved is kept in the Agent's storage under the receipt's day and total (`receiptKey`) with the shop, the receipt's number and how to take each entry back. A second reading of the same receipt opens with nothing ticked and says when it was saved. Two receipts are the same when their numbers match, or, when one has no number, when their shops fit. Spending also gets a `key`, so a press that was cut off adds nothing twice.

## PDF receipts

A PDF dropped on the message box, picked with **From this computer…** or handed over by one of the three apps is read in the Agent's window (`ui/pdfWords.ts`: `@mini/filetext` with the Reader's pdf.js, as Files reads a folder). Its words become a chip of untrusted text, page by page; the model reads that chip and makes the same card. An app hands over the file itself (`ask.agent` with a `file` attachment of type `application/pdf`), at most 1.5 MB, so no app but the Agent carries the reader for this. The message waits for the person: nothing is sent while a PDF is still to be read.

A scan has no words. The Agent says so and asks for a picture of the page.

## Card numbers

They are taken out twice (`withoutCard`): in the loop, before the model's call is kept with the chat, and in the action. That covers whole numbers, with or without a check digit that fits, and what shops print of one (`VISA ****1234`, `ending in 1234`). The photo itself is kept only as any photo in a chat is, and is never put into Belongings. The words of a PDF lose card numbers before they are in the message (`pdfWithoutCards`): a PDF's letters are exact, so there a long number is a card's only when its check digit fits, and `[card number left out]` stands in its place. Text the person pastes stays in their message as they wrote it.

A side effect: a serial number of 13 digits or more (a phone's IMEI) looks like a card number and is left out; the person can type it in Belongings.

## Not done

- A scanned PDF is not read: a picture of the page is.
- A PDF that the Agent reads through Files or the Reader (by its path) reaches the chat as those apps answer it.
- A receipt in another currency needs its amount typed.
- Bots, helpers and scheduled runs do not have the tool: nobody is there to check the card. Neither does a chat in a Room (Customs), where what one app holds must not reach another: the check reads three apps in one call.

Tests: `apps/agent/test/receipt*.test.ts(x)`, `ui/kit/src/receiptPhoto.test.ts`, and "sort a receipt" in the task score (`pnpm eval:agent`). All of them use made-up receipts and a scripted model.
