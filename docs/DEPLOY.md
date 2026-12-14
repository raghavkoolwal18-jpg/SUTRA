# Deploying the SUTRA B2B Command Center

Two parts:
- **Backend** on Supabase: the database, the sending engine, webhooks, and the Duet connector.
- **App** on Netlify: the phone app (PWA) you add to your home screen.

About 45 minutes the first time, plus Meta/Google approvals that run in the background.

## What you need

| Account | For | Cost |
|---|---|---|
| Supabase (supabase.com) | database and Edge Functions; pick region **Mumbai (ap-south-1)** | free to start; Pro ($25/mo) when volume grows |
| Netlify (netlify.com) | hosts the app | free |
| A second domain, e.g. `sutrajewels.in` | cold email, so your main domain is never at risk | about ₹800/year |
| Google Workspace or Microsoft 365 mailboxes on that domain | sending; 3 to 5 mailboxes at 30 emails a day each cover 100 to 150 emails a day per domain | about ₹150 to ₹600 per mailbox/month |
| A warm-up tool (e.g. Instantly, Lemwarm, Warmbox) | warms each mailbox for about 2 weeks before cold sending | from about $15/mo |
| MillionVerifier (optional) | stricter email checking; without it the free built-in check runs | pay per check |
| Meta developer app | WhatsApp Cloud API (new SIM) and Instagram replies | free; WhatsApp charges per conversation |
| Claude plan with Duet (Max recommended) | the operator | see your plan |
| Google Gemini API key (aistudio.google.com/apikey), optionally a Groq key | the free backup when Duet stops: sorts replies and drafts answers when your Claude plan's limit is reached | free (daily limits; it rests when one is reached) |

To reach 500+ touches a day: about 300 to 350 emails (3 sending domains × 3 to 4 mailboxes once warmed up),
30 WhatsApp and 35 Instagram DMs, plus follow-ups. Start smaller; the caps ramp up by themselves.

## Deploying with GitHub Actions (easiest)

`.github/workflows/deploy.yml` deploys everything (Supabase and Netlify) on every push that touches the app
or the backend, and on demand (Actions → Deploy → Run workflow). It needs two repository secrets, added
under GitHub → Settings → Secrets and variables → Actions:

- `SUPABASE_ACCESS_TOKEN`: a Supabase access token (supabase.com/dashboard/account/tokens) with access to
  the project.
- `NETLIFY_AUTH_TOKEN`: a Netlify personal access token (User settings → Applications).

It applies the database changes through Supabase's API, sets the encryption key once, deploys the seven
functions, turns sign-ups off, then builds the app and publishes it on a Netlify site named
`sutra-b2b-<first 6 letters of the project ref>`. The run's summary shows the app link. If the token sees
more than one Supabase project, add a repository variable `SUPABASE_PROJECT_REF`. Then create your login in
the Supabase dashboard (Authentication → Users → Add user → Create new user, Auto Confirm on).

The manual way, from a computer, follows.

## 1. Backend (Supabase)

1. Create a Supabase project (region Mumbai). Note the **project ref** (in the URL: `https://<ref>.supabase.co`).
2. Install the Supabase CLI and run `supabase login` once.
3. From the repository folder run:

   ```bash
   ./scripts/deploy.sh <project-ref>
   ```

   This links the project, creates all tables and rules (`supabase db push`), sets a random
   `APP_ENCRYPTION_KEY` for stored tokens (only the first time: never change it later, or saved keys become
   unreadable and must be entered again) and deploys the seven Edge Functions.
4. In the Supabase dashboard:
   - **Authentication → Users → Add user**: your email and a strong password. The first user is the owner;
     nobody else can ever use the app.
   - **Authentication → Sign In / Providers → Email**: turn off **Allow new users to sign up**.
   - **Database → Extensions**: check that **pg_cron** and **pg_net** are on (the scheduler needs them).

## 2. App (Netlify)

1. Netlify → **Add new project** (older screens: **Add new site**) **→ Import an existing project** → pick
   this GitHub repository.
   The `netlify.toml` at the root already says: base `app`, build `npm ci && npm run build`, publish `dist`.
2. **Site settings → Environment variables**:
   - `VITE_SUPABASE_URL` = `https://<ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = Supabase → Project Settings → API → the anon (publishable) key.
     It's safe in the app: every table is locked to the owner by row-level security.
   Never put the service role (secret) key in Netlify or the app.
3. Deploy. Open the site, sign in, and the app remembers its own address for notifications and sign-in
   links.
4. The security headers allow the app to talk to `*.supabase.co` only. If you put Supabase behind a custom
   domain, add it to `connect-src` in `netlify.toml`.

## 3. Phone

- **Android (Chrome)**: open the site → menu → **Add to Home screen / Install app**.
- **iPhone (Safari)**: Share → **Add to Home Screen**, then open SUTRA from the home screen (iOS only allows
  notifications for home-screen apps).
- Then **Settings → Notifications → Turn on notifications on this device**, and send a test.

## 4. First-time setup in the app

**Settings → Setup** lists every step with a tick:

1. **Sending domains**: add the second domain; add your main domain too, with **It's my main website
   domain** ticked (it's never used for cold email). In your DNS provider add SPF, DKIM (from
   Google/Microsoft) and DMARC (`v=DMARC1; p=none; rua=mailto:you@yourdomain`), then **Check DNS**.
2. **Mailboxes**:
   - Google: Google Cloud Console → create an OAuth client (Web application), add the **Redirect URI** shown
     in the app, enable the Gmail API, and add your Workspace as an internal app. Paste the client ID and
     secret in the app.
   - Microsoft: Entra admin center → App registrations → new app, redirect URI from the app, API permissions
     `Mail.Send`, `Mail.ReadWrite`, `offline_access`, `User.Read`; create a client secret. Paste both in the app.
   - Then connect each mailbox (**Connect a mailbox → Google Workspace / Microsoft 365**). Keep **Cold
     sending** off while it warms up (about 2 weeks).
3. **Email checking**: nothing to do. The free built-in check runs by itself; a MillionVerifier key is optional.
4. **Start the scheduler** (one tap). It sends, checks inboxes every 2 minutes, verifies emails and sends
   the 9 pm summary.
5. **Claude Duet**: create the agent key and connect Duet (see `duet/README.md`).
6. **Backup when Duet stops**: get a free Google Gemini key at aistudio.google.com/apikey (sign in with
   Google, Create API key; no card), paste it here and keep the mode on **Auto**. A free Groq key
   (console.groq.com/keys) is an optional second key. If Duet's plan limit is reached, the free backup
   drafts replies until Duet is back (see `duet/README.md`).
7. **WhatsApp**: keep **Manual** mode (the app prepares each message and you send it from the phone), or
   register the new SIM's number on WhatsApp Cloud API and fill in the IDs, token, app secret and
   verify token. Webhook URL is shown in the app. The first message to a store must be an approved
   template; free text works only within 24 hours of their last message.
8. **Instagram**: connect @sutra.jewelry (professional account) to the Meta app for incoming DMs; webhook
   URL is in the app. New DMs are sent by hand from the DM queue.
9. **Email details**: check the footer (address and opt-out line) and set your wholesale link.

Then: **Stores** fills up as Duet researches, **Push** sends completed stores to outreach, and
**Campaigns → New** sets up the sequence. Nothing goes out until you tap **Approve & launch**.

## How it stays safe

- Only the owner account can sign in; sign-ups are off. Every table has row-level security.
- Tokens and API keys are encrypted in the database and readable only by the Edge Functions.
- The agent key is stored as a hash, rate-limited (60 calls a minute) and can be revoked in one tap.
- Duet can't launch campaigns, can't send without your approval of the exact text, can't approve
  suspicious stores and can't undo do-not-contact.
- The backup AI only drafts: nothing it writes is sent without your tap.
- Every send, pause and agent call is logged in `events`.
- Bounce or complaint spikes pause a mailbox or domain automatically; the kill switch stops everything.

## Known limits (by design)

- Inboxes are polled every 2 minutes; Gmail/Microsoft push subscriptions aren't used.
- Email goes through the Gmail and Microsoft Graph APIs (OAuth). Plain SMTP/IMAP isn't possible from
  Supabase Edge Functions.
- Instagram's API only allows replying within 24 hours of the store's message, so first DMs are manual
  (you or Duet in the browser), inside a safe daily cap.
- Google Sheet sync isn't built: use **Stores → Export** (Excel with 3 sheets, or CSV).
- The build prompt's `daily_quota` and `lead_sources` tables are covered by the dispatch logic and
  `import_batches` instead.

## Local testing (for developers)

`dev/start-local.sh` starts a throwaway stack (Postgres 16, PostgREST and a small gateway that runs the
Edge Functions with simulated email/WhatsApp/Instagram), and `deno run -A dev/e2e.ts` runs the end-to-end
test (security, connector, stores, campaigns, sending, replies, webhooks, the backup when Duet stops).
In that test mode the free AI keys `mock-ok` give canned answers, `mock-quota` acts like a key that reached
its daily limit, `mock-bad-key` like a rejected key, and `mock-new-models` makes the app find a new model. `dev/test-logic.sql` tests the
database rules. Point the app at it with `app/.env.local` (`VITE_SUPABASE_URL=http://127.0.0.1:54321`,
the anon key from `dev/.local-keys.json`, `VITE_DISABLE_REALTIME=1`).
