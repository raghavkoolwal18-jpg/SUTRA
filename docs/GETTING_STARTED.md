# Getting started

Every step from zero to the first campaign. Most of it works on your phone. One step (putting the backend
online) needs a computer once, or you can ask Claude Code to do it for you.

Rough timing: about 2 hours on day 1. WhatsApp, Instagram DMs and store research can start that day. Cold
email starts after the new mailboxes have warmed up for about 2 weeks.

## 1. Create the accounts (phone, 15 min)

1. **Supabase** (supabase.com): New project, name `sutra`, region **Mumbai (ap-south-1)**, and a strong
   database password. Save the password in your password manager. The project's address looks like
   `https://<project-ref>.supabase.co`; the `<project-ref>` part is used below.
2. **Netlify** (netlify.com): sign up with your GitHub account.
3. **Claude plan with Duet**: you have the Duet app. Max is the realistic plan for 500+ touches a day.
4. **Claude Console** (console.anthropic.com): for the backup AI (step 7). Sign in with the same email.

## 2. Put the backend online (computer, 20 min, once)

On a Mac, Linux or Windows computer (on Windows, use Git Bash or WSL):

1. Install the Supabase CLI (supabase.com/docs/guides/cli) and run `supabase login`.
2. Get the code and switch to the branch with the Command Center:

   ```bash
   git clone https://github.com/<your-github-name>/SUTRA.git
   cd SUTRA
   git checkout claude/inspiring-allen-14fnsi
   ```

3. Run the deploy script with your project ref. It asks for the database password once:

   ```bash
   ./scripts/deploy.sh <project-ref>
   ```

   It creates the database, sets a random encryption key for stored tokens (only the first time) and deploys
   the seven server functions.

No computer at hand? Ask Claude Code to deploy it. It needs your OK to reach Supabase's API, and a Supabase
access token that you paste into a secure form (never into the chat).

## 3. Lock it to you (phone, 5 min)

In the Supabase dashboard (phone browser):

1. **Authentication → Users → Add user**: your email and a strong password. The first user is the owner;
   nobody else can ever use the app.
2. **Authentication → Sign In / Providers → Email**: turn off **Allow new users to sign up**.
3. **Database → Extensions**: check that **pg_cron** and **pg_net** are on.
4. **Project Settings → API Keys**: copy the **publishable (anon)** key for the next step. Never copy the
   secret (service role) key anywhere.

## 4. Put the app online (phone, 10 min)

In Netlify:

1. **Add new project** (older screens say **Add new site**) **→ Import an existing project → GitHub**.
   Pick the SUTRA repository and the branch `claude/inspiring-allen-14fnsi` (or `main`, once you've merged
   it). The build settings come from the repository; don't change them.
2. **Environment variables**:
   - `VITE_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = the publishable key from step 3
3. **Deploy**. It takes 2 to 3 minutes. Optional: rename the site (e.g. `sutra-b2b`) so its address is easy
   to remember.

## 5. Install it on your phone (phone, 5 min)

1. Open the Netlify address and sign in with the account from step 3.
2. Android (Chrome): menu → **Add to Home screen** (or **Install app**). iPhone (Safari): Share → **Add to
   Home Screen**, then open SUTRA from the Home Screen (iPhone only allows notifications there).
3. **Settings → Notifications → Turn on notifications on this device**, then **Send a test notification**.
4. **Settings → Scheduler → Start the scheduler**. From then on the app sends on schedule, checks the
   inboxes every 2 minutes, checks new email addresses, watches Duet every 5 minutes and sends you a summary
   at 9 pm.

## 6. Connect Claude Duet (phone, 15 min)

1. In the SUTRA app: **Settings → Claude Duet → Create agent key**. Copy the **header value** (it starts
   with `Bearer sutra_`) and the **Connector URL**. The key is shown only once.
2. On claude.ai (phone browser, signed in to the same account as the Duet app): **Customize → Connectors →
   Add custom connector**.
   - Name: `SUTRA Command Center`
   - URL: the Connector URL
   - Sign-in: **API key**, header name `authorization`, value `Bearer sutra_…`

   Save and turn it on. Duet uses your account's connectors, so it sees it right away.
3. In the connector's tool permissions, set **send_approved_draft** and **resume_sending** to ask you every
   time.
4. **Customize → Skills**: upload `sutra-b2b-operator.zip` (the zip of the `duet/sutra-b2b-operator`
   folder). It is Duet's playbook.
5. In the Duet app, paste the daily routine once (you can change the times):

   > You are my B2B operator for SUTRA (handcrafted 925 silver heritage jewellery, Johari Bazar, Jaipur).
   > Use the "SUTRA Command Center" connector and the sutra-b2b-operator skill for all of it.
   >
   > Every working day, India time:
   > - 9:30 am: get_summary. Go through every conversation that needs action: classify each reply and
   >   write a draft for each one that needs an answer. Show me all drafts in one message, numbered, with
   >   the store, what they said and your draft. Send only the ones I approve, exactly as I approve them.
   > - 10 am to 6 pm: research stores for outreach (stores_todo first, then new ones): 60 completed a day,
   >   65% India and 35% international, jewellery retailers only, every check backed by evidence. Leave
   >   suspicious stores for me.
   > - 11 am and 4 pm: work the Instagram DM queue from @sutra.jewelry in your browser. Send each DM by
   >   hand, log_sent_message after each one, stop at the daily cap. At any Instagram warning, pause the
   >   DM queue and tell me.
   > - Whenever a new reply arrives: classify it, draft the answer, and ask me.
   > - 8:30 pm: a short report: touches by channel against the 500 target, replies, interested stores,
   >   drafts waiting, research done against target, anything paused.
   >
   > Never send anything without my OK on that exact text. Never contact do-not-contact stores. Never
   > invent prices, discounts or delivery dates; ask me. Never ask me for passwords or codes; I log in
   > myself. Launching campaigns is my tap in the app.

6. Test it: ask Duet *"Use the SUTRA connector and give me today's summary."* It answers with today's
   numbers, and the SUTRA app's **Home** tab shows *Claude Duet is handling replies*.
7. The first time Duet opens instagram.com in its browser, take over and log in as **@sutra.jewelry**
   yourself. Never type a password or a login code into the chat.

## 7. Set up the backup for when Duet stops (phone, 5 min)

Duet runs on your Claude plan. If the plan's usage limit is reached, the app's own backup AI drafts replies
until Duet is back. It is billed per use by Anthropic, separately from your plan.

1. Claude Console (console.anthropic.com) → **Billing**: buy prepaid credits ($10 covers a few hundred
   replies) and set a monthly spend limit.
2. **API keys → Create key**, and copy it.
3. In the SUTRA app: **Settings → Backup when Duet stops** → paste the key → **Save**. Keep the mode on
   **Auto**.

What happens then: if Duet is quiet for 2 hours while a store's reply has waited an hour, you get a
notification and the backup sorts the replies and drafts answers. Its drafts wait in the Inbox for your
**Approve & send**; it never sends by itself. When Duet uses the connector again, it takes back over. If
the backup has no credits either, replies wait for you, with one-tap **quick replies** in the Inbox. Store
research and the DM queue wait for Duet (the Queues tab also works by hand).

## 8. Email sending (computer recommended, about 1 hour, then 2 weeks of warm-up)

1. Buy a second domain for cold email (e.g. `sutrajewels.in`), so your main domain is never at risk, and
   create 3 to 5 mailboxes on it with Google Workspace or Microsoft 365.
2. **Settings → Sending domains**: add it. Add your main website domain too, with **It's my main website
   domain** ticked, so it's never used for cold email. At your domain provider add SPF, DKIM and DMARC for the
   new domain, then tap **Check DNS**.
3. **Settings → Mailboxes**: create the sign-in app once in Google Cloud Console or Microsoft Entra (the
   exact steps are in `docs/DEPLOY.md` under *First-time setup in the app*). Paste its client ID and secret
   under **Sign-in setup**, then connect each mailbox with **Google Workspace** or **Microsoft 365**.
4. Warm up every mailbox for about 2 weeks with a warm-up tool. Keep **Cold sending** off until then.
5. **Settings → Email checking**: paste your MillionVerifier API key. Every address is checked before its
   first email.
6. **Settings → Email details**: check the footer (your address and the opt-out line) and set your
   wholesale page link.

## 9. WhatsApp and Instagram (phone)

- **WhatsApp**: start in **Manual** mode. The app prepares each message and you send it from your phone in
  the **Queues** tab. Later, register the new SIM's number on the WhatsApp Cloud API (Meta developer app,
  see `docs/DEPLOY.md`) so replies come in by themselves.
- **Instagram**: Duet sends the first DMs from @sutra.jewelry through the DM queue. To see replies in the
  app, connect @sutra.jewelry to a Meta app (see `docs/DEPLOY.md`).

## 10. Start outreach

1. Duet researches stores every day; they appear in **Stores**. Approve or reject the ones under
   **Stores → Suspicious**.
2. **Stores → Push** sends completed stores to outreach as leads.
3. **Campaigns → New**: pick the segment and mailboxes, use the SUTRA default steps, **Preview**, then
   **Approve & launch**. Nothing goes out before your tap.
4. Every day: Duet sends you its drafts in chat (answer like *"send 1, 2 and 4; for 3 say …"*), or approve
   them in the Inbox. Replies and interested stores reach your phone as notifications, and the summary
   arrives at 9 pm.
