// Deploys the SUTRA B2B Command Center from GitHub Actions (see .github/workflows/deploy.yml):
// 1. Supabase: database migrations, the encryption key, the seven functions, sign-ups off.
// 2. Netlify: builds the app with this project's URL and public key and publishes it.
// Safe to run again: applied migrations are skipped and an existing encryption key is kept.
// The repository is public, so nothing secret is ever printed.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";

const SB = "https://api.supabase.com/v1";
const NL = "https://api.netlify.com/api/v1";
const FUNCTIONS = ["app-api", "agent", "mcp", "cron", "oauth", "whatsapp-webhook", "instagram-webhook"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function notice(title, msg) {
  console.log(`::notice title=${title}::${msg}`);
}
function fail(msg) {
  console.log(`::error title=Deploy stopped::${msg}`);
  process.exit(1);
}
function summary(line) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function call(base, token, path, { method = "GET", body, contentType } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  let payload;
  if (body !== undefined) {
    if (contentType) {
      headers["Content-Type"] = contentType;
      payload = body;
    } else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const res = await fetch(base + path, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const detail = typeof data === "string" ? data : JSON.stringify(data);
    const err = new Error(`${method} ${path.split("?")[0]} → ${res.status}: ${(detail ?? "").slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
const sb = (path, opts) => call(SB, process.env.SUPABASE_ACCESS_TOKEN, path, opts);
const nl = (path, opts) => call(NL, process.env.NETLIFY_AUTH_TOKEN, path, opts);
const sql = (ref, query) => sb(`/projects/${ref}/database/query`, { method: "POST", body: { query } });
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// ---------------------------------------------------------------------------
// Supabase project
// ---------------------------------------------------------------------------

async function findProject() {
  const wanted = (process.env.SUPABASE_PROJECT_REF || "").trim();
  let projects;
  try {
    projects = await sb("/projects");
  } catch (e) {
    if (wanted) return await sb(`/projects/${wanted}`);
    fail(`The Supabase token was refused (${e.message}). Make a new token and save it again as SUPABASE_ACCESS_TOKEN.`);
  }
  const refOf = (p) => p.ref ?? p.id;
  const project = wanted ? projects.find((p) => refOf(p) === wanted) : projects.length === 1 ? projects[0] : null;
  if (!project) {
    fail(projects.length
      ? `The token sees ${projects.length} Supabase projects. Add a repository variable SUPABASE_PROJECT_REF with the one to use.`
      : "The Supabase token can't see any project. Create a project, or give the token access to it.");
  }
  return { ...project, ref: refOf(project) };
}

async function waitHealthy(project) {
  let p = project;
  for (let i = 0; i < 60 && p.status !== "ACTIVE_HEALTHY"; i++) {
    if (/INACTIVE|PAUSED/.test(p.status ?? "")) fail("The Supabase project is paused. Open it in the Supabase dashboard, restore it, then run the deploy again.");
    console.log(`Project status: ${p.status}; waiting…`);
    await sleep(10_000);
    p = { ...(await sb(`/projects/${project.ref}`)), ref: project.ref };
  }
  if (p.status !== "ACTIVE_HEALTHY") fail(`The Supabase project isn't ready (status ${p.status}). Try again in a few minutes.`);
  return p;
}

async function migrate(ref) {
  await sql(ref, `create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;`);
  const rows = await sql(ref, "select version from supabase_migrations.schema_migrations");
  const done = new Set((rows ?? []).map((r) => r.version));
  const files = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort();
  let applied = 0;
  for (const file of files) {
    const [version, ...name] = file.replace(/\.sql$/, "").split("_");
    if (done.has(version)) continue;
    try {
      await sql(ref, readFileSync(`supabase/migrations/${file}`, "utf8"));
    } catch (e) {
      fail(`Database change ${file} failed: ${e.message}`);
    }
    await sql(ref, `insert into supabase_migrations.schema_migrations (version, name) values (${quote(version)}, ${quote(name.join("_"))}) on conflict do nothing`);
    console.log(`Applied ${file}`);
    applied++;
  }
  return applied;
}

/** The scheduler needs pg_cron and pg_net (Supabase offers both; the migration only notes it if creating them failed). */
async function ensureExtensions(ref) {
  const have = async () => new Set(((await sql(ref, "select extname from pg_extension where extname in ('pg_cron', 'pg_net')")) ?? []).map((e) => e.extname));
  let ext = await have();
  if (!ext.has("pg_cron")) await sql(ref, "create extension if not exists pg_cron with schema pg_catalog").catch((e) => console.log(`pg_cron: ${e.message}`));
  if (!ext.has("pg_net")) await sql(ref, "create extension if not exists pg_net with schema extensions").catch((e) => console.log(`pg_net: ${e.message}`));
  ext = await have();
  if (!ext.has("pg_cron") || !ext.has("pg_net")) {
    fail("The scheduler needs the pg_cron and pg_net extensions. Turn them on in Supabase → Database → Extensions, then run the deploy again.");
  }
  console.log("Extensions: pg_cron and pg_net are on");
}

/** Function secrets: a random encryption key for stored tokens (kept once set), and the server key if legacy keys are off. */
async function setSecrets(ref, keys) {
  const existing = new Set(((await sb(`/projects/${ref}/secrets`)) ?? []).map((s) => s.name));
  const add = [];
  if (!existing.has("APP_ENCRYPTION_KEY")) {
    const key = randomBytes(48).toString("base64");
    console.log(`::add-mask::${key}`);
    add.push({ name: "APP_ENCRYPTION_KEY", value: key });
  }
  if (keys.legacyOff) {
    const revealed = await sb(`/projects/${ref}/api-keys?reveal=true`);
    const secret = (revealed ?? []).find((k) => k.type === "secret" && k.api_key && !k.api_key.includes("•"));
    if (secret) {
      console.log(`::add-mask::${secret.api_key}`);
      add.push({ name: "SB_SECRET_KEY", value: secret.api_key });
    }
  }
  if (add.length) await sb(`/projects/${ref}/secrets`, { method: "POST", body: add });
  return add.map((s) => s.name);
}

async function apiKeys(ref) {
  const list = (await sb(`/projects/${ref}/api-keys?reveal=false`)) ?? [];
  let legacyOff = false;
  try {
    const legacy = await sb(`/projects/${ref}/api-keys/legacy`);
    legacyOff = legacy?.enabled === false;
  } catch {
    // older API: legacy keys are on
  }
  const publishable = list.find((k) => k.type === "publishable")?.api_key;
  const anon = list.find((k) => k.name === "anon" && k.type !== "secret")?.api_key;
  const pub = publishable ?? (legacyOff ? undefined : anon);
  if (!pub) fail("Couldn't find the project's publishable (anon) key.");
  return { pub, legacyOff };
}

function deployFunctions(ref) {
  for (const fn of FUNCTIONS) {
    console.log(`Deploying function ${fn}`);
    try {
      execFileSync("supabase", ["functions", "deploy", fn, "--project-ref", ref, "--no-verify-jwt", "--use-api", "--yes"], { stdio: "inherit" });
    } catch {
      fail(`Deploying the ${fn} function failed (see the log above).`);
    }
  }
}

// ---------------------------------------------------------------------------
// Netlify
// ---------------------------------------------------------------------------

async function findOrCreateSite(ref) {
  const base = (process.env.NETLIFY_SITE_NAME || "").trim() || `sutra-b2b-${ref.slice(0, 6)}`;
  const sites = (await nl(`/sites?filter=all&per_page=100&name=${encodeURIComponent(base)}`)) ?? [];
  const found = sites.find((s) => s.name === base) ?? sites.find((s) => s.name.startsWith(`${base}-`));
  if (found) return found;
  for (const name of [base, `${base}-${randomBytes(2).toString("hex")}`]) {
    try {
      return await nl("/sites", { method: "POST", body: { name } });
    } catch (e) {
      if (e.status !== 422) throw e;
    }
  }
  fail("Couldn't create the Netlify site (the name is taken). Add a repository variable NETLIFY_SITE_NAME with another name.");
}

/** netlify.toml's redirects and headers as _redirects and _headers files (a zip deploy doesn't read netlify.toml). */
function netlifyFiles() {
  const lines = readFileSync("netlify.toml", "utf8").split("\n");
  const redirects = [];
  const headers = [];
  let cur = null;
  let inValues = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "[[redirects]]") { cur = { kind: "r" }; redirects.push(cur); inValues = false; continue; }
    if (line === "[[headers]]") { cur = { kind: "h", values: {} }; headers.push(cur); inValues = false; continue; }
    if (line === "[headers.values]") { inValues = true; continue; }
    if (line.startsWith("[")) { cur = null; continue; }
    const m = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(?:"(.*)"|(\d+))$/);
    if (!m || !cur) continue;
    const value = m[2] ?? m[3];
    if (cur.kind === "h" && inValues) cur.values[m[1]] = value.replace(/\\"/g, '"');
    else cur[m[1]] = value;
  }
  const r = redirects.map((x) => `${x.from} ${x.to} ${x.status ?? 301}`).join("\n") + "\n";
  const h = headers.map((x) => [x.for, ...Object.entries(x.values).map(([k, v]) => `  ${k}: ${v}`)].join("\n")).join("\n") + "\n";
  return { redirects: r, headers: h };
}

/** Cloudflare Pages: create the project the first time, then upload the built site. */
async function publishCloudflare(project) {
  const files = netlifyFiles();
  writeFileSync("app/dist/_redirects", files.redirects);
  writeFileSync("app/dist/_headers", files.headers);
  const run = (args, allowFail = false) => {
    try {
      execFileSync("npx", ["--yes", "wrangler@4", ...args], { stdio: "inherit", env: process.env });
      return true;
    } catch (e) {
      if (allowFail) return false;
      throw e;
    }
  };
  // Creating a project that already exists fails; that is fine.
  run(["pages", "project", "create", project, "--production-branch", "main"], true);
  try {
    run(["pages", "deploy", "app/dist", "--project-name", project, "--branch", "main", "--commit-dirty", "true"]);
  } catch {
    fail(`Cloudflare Pages refused the upload of project "${project}" (see the wrangler error above). If it mentions authentication, check that CLOUDFLARE_API_TOKEN has the Cloudflare Pages: Edit permission and that CLOUDFLARE_ACCOUNT_ID is right.`);
  }
}

async function publish(site) {
  const files = netlifyFiles();
  writeFileSync("app/dist/_redirects", files.redirects);
  writeFileSync("app/dist/_headers", files.headers);
  execFileSync("zip", ["-qr", "../../site.zip", "."], { cwd: "app/dist" });
  let deploy = await nl(`/sites/${site.id}/deploys`, { method: "POST", body: readFileSync("site.zip"), contentType: "application/zip" });
  for (let i = 0; i < 60 && !["ready", "error"].includes(deploy.state); i++) {
    await sleep(5_000);
    deploy = await nl(`/deploys/${deploy.id}`);
  }
  if (deploy.state !== "ready") fail(`Netlify didn't publish the app (state ${deploy.state}${deploy.error_message ? `: ${deploy.error_message}` : ""}).`);
}

// ---------------------------------------------------------------------------

async function main() {
  const project = await waitHealthy(await findProject());
  const ref = project.ref;
  const supabaseUrl = `https://${ref}.supabase.co`;
  notice("Supabase project", `${project.name} (${ref}), region ${project.region}`);

  const applied = await migrate(ref);
  console.log(`Database: ${applied} change(s) applied`);
  // The app and the functions need these; new Supabase projects don't grant them by themselves.
  const rights = await sql(ref, `select has_table_privilege('authenticated', 'public.settings', 'select,insert,update') as owner_ok,
  has_table_privilege('service_role', 'public.settings', 'select,insert,update') as server_ok,
  has_table_privilege('authenticated', 'public.app_secrets', 'select') as secrets_exposed`);
  const r = rights?.[0] ?? {};
  if (!r.owner_ok || !r.server_ok || r.secrets_exposed) fail(`Database access rights are wrong: ${JSON.stringify(r)}`);
  await ensureExtensions(ref);

  const keys = await apiKeys(ref);
  const added = await setSecrets(ref, keys);
  if (added.length) console.log(`Function secrets set: ${added.join(", ")}`);

  deployFunctions(ref);

  const siteChanged = (process.env.SITE_CHANGED ?? "yes") !== "no";
  // Cloudflare Pages when its two secrets are set, otherwise Netlify.
  const onCloudflare = !!(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID);
  // An unset GitHub variable arrives as "", not undefined, so ?? would keep the empty name.
  const cfProject = (process.env.CLOUDFLARE_PROJECT || "sutra-b2b").trim();
  const site = onCloudflare ? null : await findOrCreateSite(ref);
  const appUrl = onCloudflare
    ? `https://${cfProject}.pages.dev`
    : (site.ssl_url || site.url || `https://${site.name}.netlify.app`).replace(/^http:/, "https:").replace(/\/$/, "");
  notice("Hosting", onCloudflare ? `Cloudflare Pages (${cfProject})` : "Netlify");

  // The app's own address: allowed origin for the functions, sign-in redirects, links in notifications.
  await sql(ref, `insert into public.settings (key, value) values ('app_url', to_jsonb(${quote(appUrl)}::text))
on conflict (key) do update set value = excluded.value, updated_at = now()`);
  // The line-sheet link lives in a repository secret, not in this public code. Set only when given.
  const lineSheet = (process.env.WHOLESALE_LINK || "").trim();
  if (/^https:\/\/\S+$/.test(lineSheet)) {
    await sql(ref, `insert into public.settings (key, value) values ('wholesale_link', to_jsonb(${quote(lineSheet)}::text))
on conflict (key) do update set value = excluded.value, updated_at = now()`);
    console.log("Line-sheet link saved in Settings.");
  }
  await sb(`/projects/${ref}/config/auth`, {
    method: "PATCH",
    body: { disable_signup: true, site_url: appUrl, uri_allow_list: `${appUrl}/**` },
  });

  if (siteChanged) {
    console.log("Building the app");
    const env = { ...process.env, VITE_SUPABASE_URL: supabaseUrl, VITE_SUPABASE_ANON_KEY: keys.pub };
    execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: "app", stdio: "inherit", env });
    execFileSync("npm", ["run", "build"], { cwd: "app", stdio: "inherit", env });
    if (onCloudflare) await publishCloudflare(cfProject);
    else await publish(site);
  } else {
    console.log("The site did not change: keeping the published build (saves Netlify credits)");
  }

  // Smoke test: the functions answer (401 without a sign-in is the right answer).
  const res = await fetch(`${supabaseUrl}/functions/v1/app-api`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  console.log(`app-api answered ${res.status}`);
  if (res.status >= 500 || res.status === 404) fail(`The app-api function answered ${res.status}; see the function logs in Supabase.`);

  const owner = await sql(ref, "select count(*)::int as n from auth.users");
  const hasOwner = (owner?.[0]?.n ?? 0) > 0;
  notice("App link", appUrl);
  notice("Sign-in", hasOwner ? "The owner account exists: sign in with it." : "No account yet: Supabase dashboard → Authentication → Users → Add user → Create new user (your email and a password, Auto Confirm on).");
  summary(`## Deployed\n\n- Hosting: ${onCloudflare ? "Cloudflare Pages" : "Netlify"}\n- Site: ${siteChanged ? "rebuilt and republished" : "unchanged, not republished"}\n- App: ${appUrl}\n- Supabase project: ${project.name} (${project.region})\n- Owner account: ${hasOwner ? "exists" : "not created yet"}`);
}

main().catch((e) => fail(e.message));
