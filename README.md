# SUTRA B2B Command Center

The B2B outreach system for **SUTRA** (handcrafted 925 silver heritage jewellery, Johari Bazar, Jaipur).
One place to see and answer every email, WhatsApp and Instagram DM to jewellery stores, run mail-merge
campaigns spread through the day, research stores, and get notified on your phone. **Claude Duet** runs
the day-to-day messaging through a connector; you give the permissions. If Duet stops (for example when
your Claude plan's usage limit is reached), a free backup AI drafts replies until Duet is back.

| Folder | What's in it |
|---|---|
| `app/` | The phone app (React PWA): Today, Inbox, Queues, Leads, Stores, Campaigns, Settings |
| `supabase/` | Database (tables, rules, stats), Edge Functions: `app-api` (the app), `mcp` (Duet connector), `agent` (same tools over REST), `cron` (sending engine), `oauth`, `whatsapp-webhook`, `instagram-webhook` |
| `duet/` | How to connect Claude Duet, and its skill (`sutra-b2b-operator`) |
| `docs/GETTING_STARTED.md` | Every step from zero to the first campaign, phone first |
| `docs/DEPLOY.md` | Deployment details |
| `.github/workflows/deploy.yml` | Deploys everything (Supabase and Netlify) from GitHub on every push |
| `scripts/deploy.sh` | Deploys the backend from your own computer instead |
| `b2b/` | The B2B strategy and the original build spec |
| `dev/` | Local test stack and the end-to-end test |

Start with `docs/GETTING_STARTED.md`.
