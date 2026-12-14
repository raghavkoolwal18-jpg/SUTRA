# Getting started

Every step from zero to the first campaign, all from your phone. No computer needed: GitHub puts the app
online for you.

Rough timing: about an hour on day 1. WhatsApp, Instagram DMs and store research can start that day. Cold
email starts after the new mailboxes have warmed up for about 2 weeks.

## 1. Create the accounts (10 min)

1. **Supabase** (supabase.com): sign up (Continue with GitHub is quickest) and create a project. Pick the
   region nearest India (Mumbai if offered) and save the database password in your password manager.
2. **Netlify** (netlify.com): sign up with your GitHub account.
3. **Claude plan with Duet**: Max is the realistic plan for 500+ touches a day.

## 2. Put it online (10 min)

1. **Supabase token**: supabase.com/dashboard/account/tokens → **Generate token** → give it access to your
   project → copy it.
2. **Netlify token**: app.netlify.com/user/applications#personal-access-tokens → **New access token** →
   copy it.
3. **GitHub**: your SUTRA repository → **Settings → Secrets and variables → Actions → New repository
   secret**. Add `SUPABASE_ACCESS_TOKEN` (the Supabase token) and `NETLIFY_AUTH_TOKEN` (the Netlify token).
   The names must be exactly these.
4. **GitHub → Actions → Deploy → Run workflow.** In about 5 minutes the run's summary shows your app's
   link, like `https://sutra-b2b-xxxxxx.netlify.app`. From then on every change to the app deploys by
   itself.

(The computer way, with the Supabase CLI, is in `docs/DEPLOY.md`.)

## 3. Create your login (2 min)

Supabase dashboard → your project → **Authentication → Users → Add user → Create new user**: your email
and a strong password, with **Auto Confirm User** on. The first user is the owner; nobody else can ever use
the app (sign-ups are already off).

## 4. Install it on your phone (5 min)

1. Open your app link and sign in.
2. Android (Chrome): menu → **Add to Home screen** (or **Install app**). iPhone (Safari): Share → **Add to
   Home Screen**, then open SUTRA from the Home Screen (iPhone only allows notifications there).
3. **Settings → Notifications → Turn on notifications on this device**, then **Send a test notification**.
4. **Settings → Scheduler → Start the scheduler**. From then on the app sends on schedule, checks the
   inboxes every 2 minutes, checks new email addresses, watches Duet every 5 minutes and sends you a summary
   at 9 pm.

## 5. Turn on the free backup (3 min)

If Duet stops (your Claude plan's usage limit is reached, or the app is closed), the app's own free backup
AI sorts replies and drafts answers until Duet is back. It costs nothing.

1. Open aistudio.google.com/apikey, sign in with Google and tap **Create API key**. Copy it. No card needed.
2. In the app: **Settings → Backup when Duet stops** → paste it in **Google Gemini API key (free)** →
   **Save**. Keep the mode on **Auto**.
3. Optional: a second free key from console.groq.com/keys in **Groq API key**. It takes over when the
   Gemini key reaches its free daily limit.

Its drafts wait in the Inbox for your **Approve & send**; it never sends by itself. If every free key has
reached its daily limit, replies wait for you, with one-tap **quick replies** in the Inbox, and the backup
starts again by itself when the limit resets. On Google's free tier, Google may use what is sent to improve
its products.

## 6. Connect Claude Duet (10 min)

1. In the app: **Settings → Claude Duet → Create agent key**. Copy the **header value** (it starts with
   `Bearer sutra_`) and the **Connector URL**. The key is shown only once.
2. On claude.ai (signed in to the same account as the Duet app): **Customize → Connectors → Add custom
   connector**.
   - Name: `SUTRA Command Center`
   - URL: the Connector URL
   - Sign-in: **API key**, header name `authorization`, value `Bearer sutra_…`

   Save and turn it on. Duet uses your account's connectors, so it sees it right away.
3. In the connector's tool permissions, set **send_approved_draft** and **resume_sending** to ask you every
   time.
4. **Customize → Skills**: upload `sutra-b2b-operator.zip` (the zip of the `duet/sutra-b2b-operator`
   folder). It is Duet's playbook, with the daily routine.
5. In the Duet app, send this once:

   > You are my B2B operator for SUTRA. Use the "SUTRA Command Center" connector and the
   > sutra-b2b-operator skill, and run the skill's daily routine every working day (India time). Never send
   > anything without my OK on the exact text.

6. Test it: ask Duet *"Use the SUTRA connector and give me today's summary."* It answers with today's
   numbers, and the app's **Home** tab shows *Claude Duet is handling replies*.
7. The first time Duet opens instagram.com in its browser, take over and log in as **@sutra.jewelry**
   yourself. Never type a password or a login code into the chat.

## 7. Email sending (about 1 hour, then 2 weeks of warm-up)

1. Buy a second domain for cold email (e.g. `sutrajewels.in`), so your main domain is never at risk, and
   create 3 to 5 mailboxes on it with Google Workspace or Microsoft 365.
2. **Settings → Sending domains**: add it. Add your main website domain too, with **It's my main website
   domain** ticked, so it's never used for cold email. At your domain provider add SPF, DKIM and DMARC for the
   new domain, then tap **Check DNS**.
3. **Settings → Mailboxes**: create the sign-in app once in Google Cloud Console or Microsoft Entra (the
   exact steps are in `docs/DEPLOY.md` under *First-time setup in the app*). Paste its client ID and secret
   under **Sign-in setup**, then connect each mailbox with **Google Workspace** or **Microsoft 365**.
4. Warm up every mailbox for about 2 weeks with a warm-up tool. Keep **Cold sending** off until then.
5. **Email checking** needs nothing: the free built-in check (address shape, throwaway domains, and a DNS
   lookup of the domain's mail servers) runs by itself. A MillionVerifier key is optional.
6. **Settings → Email details**: check the footer (your address and the opt-out line) and set your
   wholesale page link.

## 8. WhatsApp and Instagram

- **WhatsApp**: start in **Manual** mode. The app prepares each message and you send it from your phone in
  the **Queues** tab. Later, register the new SIM's number on the WhatsApp Cloud API (Meta developer app,
  see `docs/DEPLOY.md`) so replies come in by themselves.
- **Instagram**: Duet sends the first DMs from @sutra.jewelry through the DM queue. To see replies in the
  app, connect @sutra.jewelry to a Meta app (see `docs/DEPLOY.md`).

## 9. Start outreach

1. Duet researches stores every day; they appear in **Stores**. Approve or reject the ones under
   **Stores → Suspicious**.
2. **Stores → Push** sends completed stores to outreach as leads.
3. **Campaigns → New**: pick the segment and mailboxes, use the SUTRA default steps, **Preview**, then
   **Approve & launch**. Nothing goes out before your tap.
4. Every day: Duet sends you its drafts in chat (answer like *"send 1, 2 and 4; for 3 say …"*), or approve
   them in the Inbox. Replies and interested stores reach your phone as notifications, and the summary
   arrives at 9 pm.
