# Connecting Claude Duet to the SUTRA Command Center

Claude Duet handles the day-to-day messaging: it reads every reply, sorts it, writes the answer, researches
stores and works the Instagram DM queue. The Command Center does the actual sending and keeps the rules:
daily limits, mailbox warm-up, business hours, the do-not-contact list, and **your approval before anything
goes out**.

```
You (phone) ──approve── Claude Duet ──connector (MCP)──► SUTRA Command Center ──► Email / WhatsApp / Instagram
                                                         │ limits · warm-up · do-not-contact · log
                                                         └─► push notifications to your phone
```

## Before you start

- The Command Center is deployed and you can sign in (see `docs/DEPLOY.md`).
- A Claude plan that includes Duet (Pro, Max, Ultra or Team). Duet shares your plan's usage limits; at
  500+ touches a day plus research, **Max** is the realistic choice.
- Duet isn't offered in the EEA, the UK or Switzerland. India is fine.

## 1. Create the agent key

In the app: **Settings → Claude Duet → Create agent key**. Copy the **header value** (it starts with
`Bearer sutra_`). It's shown once; if you lose it, use *Replace the key* and update Duet.

The key lives only as a hash on the server. Paste it only into Claude's connector settings, never into a
chat.

## 2. Add the connector in Claude

1. Open Claude → **Customize → Connectors → Add custom connector**.
2. Name: `SUTRA Command Center`.
3. URL: the **Connector URL** from the same Settings card. It looks like
   `https://<your-project>.supabase.co/functions/v1/mcp`.
4. Sign-in: choose **API key**. Header name `authorization`, value `Bearer sutra_…` (the header value you
   copied).
5. Save, then turn the connector on.
6. Tool permissions: leave the read tools allowed. Set **send_approved_draft** (it sends a real message)
   and **resume_sending** to ask for your approval every time.

Duet uses the connectors and skills of your Claude account, so it sees the connector right away.

## 3. Add the SUTRA skill

Zip the folder `duet/sutra-b2b-operator` (the zip must contain the folder with `SKILL.md` inside) and
upload it in Claude under **Customize → Skills**. The skill is Duet's playbook: the rules, the daily
routine, how to answer each kind of reply, and the store research checklist.

## 4. Log in to Instagram yourself

When Duet first opens instagram.com in its browser, take over and log in as **@sutra.jewelry** yourself.
Never type the password or a login code into the chat, and never give it to Duet. Do the same for WhatsApp
Web (scan the QR code yourself): Duet then sends the WhatsApp queue there, slowly, within the daily cap.

## 5. Give Duet its routine

Paste this to Duet once (edit the times if you like):

> You are my B2B operator for SUTRA (handcrafted 925 silver heritage jewellery, Johari Bazar, Jaipur). Use
> the "SUTRA Command Center" connector and the sutra-b2b-operator skill for all of it.
>
> Every working day, India time:
> - **9:30 am**: get_summary. Go through every conversation that needs action: classify each reply and write
>   a draft for each one that needs an answer. Show me all drafts in one message, numbered, with the store,
>   what they said and your draft. Send only the ones I approve, exactly as I approve them.
> - **10 am to 6 pm**: research stores for outreach (stores_todo first, then new ones): at least 100 completed a day,
>   65% India and 35% international, jewellery retailers only, every check backed by evidence. Leave
>   suspicious stores for me.
> - **11 am and 4 pm**: work the Instagram DM queue from @sutra.jewelry in your browser. Send each DM by
>   hand, log_sent_message after each one, stop at the daily cap. At any Instagram warning, pause the DM
>   queue and tell me.
> - **Whenever a new reply arrives**: classify it, draft the answer, and ask me.
> - **8:30 pm**: a short report: touches by channel against the 500 target, replies, interested stores,
>   drafts waiting, research done against target, anything paused.
>
> Never send anything without my OK on that exact text. Never contact do-not-contact stores. Never invent
> prices, discounts or delivery dates; ask me. Never ask me for passwords or codes; I log in myself.
> Launching campaigns is my tap in the app.

## How approving works

Duet shows you the drafts; you answer in plain words: *"send 1, 2 and 4. For 3 say we can do a trial order
of 20 pieces."* Duet then sends exactly that through the app. Each draft also sits in the app's Inbox, so
you can approve and send from your phone there instead.

Want to send everything yourself? **Settings → Claude Duet → "Only I send"**. Duet still reads,
sorts and drafts, but the connector refuses every send, and you tap **Approve & send** in the Inbox.

## What Duet can and can't do through the connector

| Duet can | Only you can |
|---|---|
| Read all conversations, leads, stores, queues and stats | Launch a campaign, or resume one you paused |
| Sort replies and write drafts | Approve the exact text before a send (in chat or in the app) |
| Send a draft you approved (unless the app is in "Only I send" mode) | Turn the kill switch off, or resume a channel the system paused |
| Log the DMs it sends by hand, skip queue items | Approve or reject suspicious stores |
| Research stores, save them with evidence, push completed ones to outreach | Clear do-not-contact |
| Draft campaigns; pause sending when something looks wrong | Add leads to a running campaign (unless you allow it in Settings) |

Every Duet action is logged in the app's events, and the connector allows 60 calls a minute.

## If Duet stops: the backup

Duet runs on your Claude plan. When the plan's usage limit is reached, the Claude app is closed or Duet is
disconnected, Duet stops calling the app. The Command Center notices and covers for it:

1. **Duet** handles replies while it's working.
2. **Free backup AI**: if Duet has been quiet for 2 hours *and* a store's reply has waited an hour without
   a draft, the app's own AI sorts the replies and drafts answers. It runs on a free Google Gemini key (and
   a free Groq key, if you add one), so it costs nothing and still works when your Claude plan's limit is
   reached. You get a notification, and its drafts wait in the Inbox for your **Approve & send**. It never
   sends anything by itself.
3. **You**: if no free key is saved, or every key has reached its free daily limit, replies wait for you.
   Clear ones are still sorted (by keywords), and **quick replies** in the Inbox fill in a ready answer in
   one tap. A key that reached its limit starts again by itself once the limit resets.

As soon as Duet uses the connector again, it takes back over and you get a notification. Drafts the backup
wrote stay in the Inbox, and Duet sees them too. The app's **Home** tab always shows who is handling replies.
Change the timings, or pick a fixed mode (Auto, Duet only, Backup AI, Only me), in **Settings → Backup
when Duet stops**.

The backup covers replies only. Store research and the Instagram DM queue wait for Duet (or for you: the
Queues tab works by hand). Scheduled emails and the app's 9 pm summary keep running, because the app does
those itself.

To set it up: open aistudio.google.com/apikey, sign in with Google, tap **Create API key**, and paste the
key in **Settings → Backup when Duet stops**. No card needed. On Google's free tier, Google may use what is
sent to improve its products.

## Checking it works

Ask Duet: *"Use the SUTRA connector and give me today's summary."* It should answer with today's touches,
replies and research numbers. In the app, Settings → Claude Duet shows **key active**.

## Disconnecting

**Settings → Claude Duet → Disconnect Duet** deletes the key; Duet loses access at once. Remove the connector
in Claude afterwards.
