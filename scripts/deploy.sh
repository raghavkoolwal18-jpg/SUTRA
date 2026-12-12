#!/usr/bin/env bash
# Deploys the SUTRA B2B Command Center backend to your Supabase project.
# Usage: ./scripts/deploy.sh <project-ref>
# Needs the Supabase CLI (https://supabase.com/docs/guides/cli) and `supabase login` done once.
set -euo pipefail
cd "$(dirname "$0")/.."

REF="${1:-}"
if [ -z "$REF" ]; then
  echo "Usage: ./scripts/deploy.sh <project-ref>   (the ref is in your project's URL: https://<ref>.supabase.co)"
  exit 1
fi
command -v supabase >/dev/null || { echo "Install the Supabase CLI first: https://supabase.com/docs/guides/cli"; exit 1; }

echo "1/4  Linking project $REF"
supabase link --project-ref "$REF"

echo "2/4  Creating the database tables, rules and functions"
supabase db push

echo "3/4  Setting the encryption key for stored tokens (only if it isn't set yet)"
if supabase secrets list --project-ref "$REF" 2>/dev/null | grep -q "APP_ENCRYPTION_KEY"; then
  echo "     APP_ENCRYPTION_KEY already set: keeping it (changing it would make saved keys unreadable)."
else
  supabase secrets set --project-ref "$REF" "APP_ENCRYPTION_KEY=$(openssl rand -base64 48 | tr -d '\n')" >/dev/null
  echo "     Set a new random APP_ENCRYPTION_KEY."
fi

echo "4/4  Deploying the Edge Functions"
for fn in app-api agent mcp cron oauth whatsapp-webhook instagram-webhook; do
  supabase functions deploy "$fn" --project-ref "$REF" --no-verify-jwt
done

cat <<NEXT

Backend deployed.

Next:
  1. Supabase dashboard → Authentication → Users → Add user: your email and a strong password.
     Then Authentication → Sign In / Providers → Email: turn OFF "Allow new users to sign up".
  2. Supabase dashboard → Database → Extensions: make sure pg_cron and pg_net are enabled.
  3. Deploy the app (folder app/) on Netlify with these environment variables:
       VITE_SUPABASE_URL=https://$REF.supabase.co
       VITE_SUPABASE_ANON_KEY=<Project Settings → API → anon / publishable key>
  4. Open the app, sign in, and follow Settings → Setup (Start the scheduler is one tap).
  5. Connect Claude Duet: see duet/README.md.
NEXT
