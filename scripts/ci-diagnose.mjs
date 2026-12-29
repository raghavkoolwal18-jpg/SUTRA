// Read-only health check of the outreach scheduler, run by hand from GitHub Actions (diagnose.yml).
// The repository is public, so this prints only counts, times and status codes: no store names or text.
const ref = (process.env.SUPABASE_PROJECT_REF || "zohwsxblklgptcjjewlx").trim();
async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const t = await res.text();
  if (!res.ok) return `error ${res.status}: ${t.slice(0, 200)}`;
  return JSON.parse(t);
}
const checks = {
  schedule_runs: `select status, start_time, end_time - start_time as took, left(return_message, 80) as msg
    from cron.job_run_details d join cron.job j on j.jobid = d.jobid
    where j.jobname = 'sutra-schedule' order by start_time desc limit 8`,
  function_responses: `select created, status_code, timed_out, left(error_msg, 80) as error,
    case when content ~ '"queued"' then substring(content from '"queued":[0-9]+,"skipped":[0-9]+')
         when content ~ '^\\{"(ok|email)' then left(content, 60) else '(hidden)' end as body
    from net._http_response where created > now() - interval '30 minutes' and (status_code <> 200 or timed_out or content ~ '"queued"') order by created desc limit 15`,
  enrollments: `select e.next_step_no, (e.next_due_at is null) as no_due_time, (e.next_due_at <= now()) as due_now, count(*)
    from enrollments e where e.status = 'active' group by 1, 2, 3 order by 1, 2, 3`,
  stuck_waiting_without_message: `select count(*) from enrollments e where e.status = 'active' and e.next_due_at is null
    and e.next_step_no is not null and not exists (select 1 from messages m where m.enrollment_id = e.id
    and m.step_no = e.next_step_no and m.direction = 'out' and m.status in ('queued', 'sending'))`,
  tracks: `select e.email_step, (e.email_due_at is null) as email_waiting, (e.email_due_at <= now()) as email_due_now,
    e.chat_step, (e.chat_due_at is null) as chat_waiting, (e.chat_due_at <= now()) as chat_due_now, count(*)
    from enrollments e where e.status = 'active' group by 1, 2, 3, 4, 5, 6 order by 7 desc limit 20`,
  chat_followups_next_days: `select (chat_due_at at time zone 'Asia/Kolkata')::date as day, count(*) from enrollments
    where status = 'active' and chat_step = 4 and chat_due_at is not null group by 1 order by 1 limit 15`,
  queued_by_kind: `select channel, kind, count(*) from messages where direction = 'out' and status = 'queued' group by 1, 2 order by 1, 2`,
  mailbox_today: `select email, paused, today_cap, new_sent_today, followup_cap_today, followup_sent_today from sender_stats`,
  line_sheet_link: `select (value #>> '{}') like '%drive.google.com/file/d/%' as drive_link, (value #>> '{}') like '%1FsN9JZz%' as new_sheet
    from settings where key = 'wholesale_link'`,
  links_to_stores: `select (select count(*) from messages where direction = 'out' and status in ('queued','sending') and body ~* '(https?://|www\\.|wholesale_link)') as waiting_messages,
    (select count(*) from drafts where status in ('waiting','approved','failed') and body ~* '(https?://|www\\.)') as waiting_drafts,
    (select count(*) from sequence_steps where body_template ~* '(https?://|www\\.|wholesale_link)') as campaign_steps,
    (select count(*) from settings where key in ('reply_templates','footer_text') and value::text ~* '(https?://|www\\.|wholesale_link)') as templates_footer,
    (select count(*) from senders where signature ~* '(https?://|www\\.)') as signatures`,
  trial_wording: `select (select count(*) from sequence_steps s join campaigns c on c.id = s.campaign_id where c.status = 'running' and s.channel = 'email' and s.body_template ilike '%trial%') as running_email_steps,
    (select count(*) from sequence_steps s join campaigns c on c.id = s.campaign_id where c.status = 'running' and s.channel <> 'email' and s.body_template ilike '%trial%') as running_other_steps,
    (select count(*) from messages where status = 'queued' and channel = 'email' and body ilike '%trial%') as waiting_emails,
    (select count(*) from messages where status = 'queued' and channel = 'whatsapp' and body ilike '%trial%') as waiting_whatsapp,
    (select count(*) from messages where status = 'queued' and channel = 'email' and body like '%one last idea for%') as waiting_new_wording,
    (select count(*) from messages where status = 'queued' and channel = 'whatsapp' and (body like '%the royal Jaipur look%' or body like '%not the price of gold%')) as whatsapp_new_wording,
    (select count(*) from settings where key = 'ai' and value::text ~* '(low minimum trial|small trial)') as ai_notes_with_trial,
    (select count(*) from drafts where status in ('waiting','approved') and body ilike '%trial%') as drafts_with_trial,
    (select count(*) from messages where direction = 'out' and status = 'queued' and body ~* '27 new') + (select count(*) from sequence_steps where body_template ~* '27 new') as ring_count_left,
    (select count(*) from messages where direction = 'out' and status = 'queued' and body like '%130 designs%') as with_130_designs,
    (select count(*) from messages where direction = 'out' and status = 'queued' and body ~ '(122 designs|current silver designs|these pieces are made)') + (select count(*) from sequence_steps where body_template ~ '(122 designs|these pieces are made)') + (select count(*) from drafts where status = 'waiting' and body ~ '(122 designs|current silver designs)') as old_wording_left,
    (select value->>'brand_brief' like '%22kt gold collection%' from settings where key = 'ai') as ai_notes_know_gold`,
  discount_line: `select (select count(*) from sequence_steps where body_template ~* '(40 ?%|retail)') as steps, (select count(*) from messages where direction = 'out' and status = 'queued' and body ~* '(40 ?%|retail)') as waiting,
    (select count(*) from messages where direction = 'out' and status = 'queued' and body like '%each with its wholesale price%') as waiting_new,
    (select count(*) from drafts where status in ('waiting','approved','failed') and body ~* '(40 ?%|retail)') as drafts,
    (select count(*) from settings where key in ('ai','reply_templates') and value::text ~* '(40 ?%|below retail|off retail)') as settings`,
  cron_jobs: `select jobname, schedule from cron.job where jobname like 'sutra-%' order by 1`,
  cap_ramp: `select value from settings where key in ('cap_ramp', 'wa_daily_cap')`,
  live_counts: `select live_counts() as v`,
  plan_backlog: `select plan_backlog(14) as v`,
  watchdog: `select created, substring(content from '"watch":\\{[^}]*\\}') as v from net._http_response where content ~ '"watch"' order by created desc limit 2`,
  bounced: `select split_part(error, ' ', 1) as kind, count(*) from messages where status = 'bounced' group by 1`,
  bounce_codes: `select (sent_at at time zone 'Asia/Kolkata')::date as sent, step_no,
    substring(error from '[45]\\.[0-9]+\\.[0-9]+') as code, case when error ~* 'not (exist|found)|unknown|no such|invalid|unavailable|disabled' then 'address problem'
    when error ~* 'full|quota' then 'inbox full' when error ~* 'denied|policy|block|spam|reject' then 'refused' else 'other' end as reason
    from messages where channel = 'email' and status = 'bounced' order by sent_at desc limit 8`,
  sending_domain: `select spf_ok, dkim_ok, dmarc_ok, mx_ok, last_dns_check_at, dns_details->>'dkim_selector' as dkim, substring(dns_details->>'dmarc' from 'p=[a-z]+') as dmarc_policy,
    dns_details->>'dmarc' ~ 'rua=' as dmarc_reports, dns_details->>'spf' ~ 'include:spf.protection.outlook.com' as spf_microsoft, right(dns_details->>'spf', 4) as spf_end from domains`,
  written_again_after_bounce: `select (select count(*) from messages b where b.channel = 'email' and b.status = 'bounced') as bounced,
    (select count(*) from messages b where b.channel = 'email' and b.status = 'bounced' and exists (select 1 from messages a where a.channel = 'email' and a.status = 'bounced' and lower(a.to_address) = lower(b.to_address) and a.sent_at < b.sent_at)) as second_bounce_same_address,
    (select count(*) from messages q join leads l on l.id = q.lead_id where q.channel = 'email' and q.status = 'queued' and l.email_status in ('ok','catch_all') and exists (select 1 from messages a where a.channel = 'email' and a.status = 'bounced' and lower(a.to_address) = lower(q.to_address))) as waiting_to_bounced_address,
    (select count(*) from messages where channel = 'email' and direction = 'out' and sent_at > now() - interval '30 days' and body like '%{sender_%') as sent_with_blank_name`,
  gap_next: `select value from settings where key = 'warmup_gap_next'`,
  nudges: `select kind, status, count(*) from drafts group by 1, 2 order by 1, 2`,
  queued: `select channel, step_no, count(*) from messages where direction = 'out' and status = 'queued' group by 1, 2 order by 1, 2`,
  ai_state: `select value from settings where key = 'ai_state'`,
  mailbox_ramp: `select warmup_start_date, ramp_start_date, base_cap, ramp_step, ramp_every_days, max_cap, min_gap_minutes, max_gap_minutes, cold_enabled from senders where email like 'customercare@%'`,
};
for (const [name, q] of Object.entries(checks)) {
  console.log(`\n== ${name}`);
  console.log(JSON.stringify(await sql(q), null, 1));
}

// Can a browser on the app's address reach the server? (the pre-flight every browser sends first)
{
  const out = [];
  for (let i = 0; i < 5; i++) {
    const t = Date.now();
    const res = await fetch(`https://${ref}.supabase.co/functions/v1/app-api`, { method: "OPTIONS", headers: { Origin: "https://sutra-b2b.pages.dev", "Access-Control-Request-Method": "POST" } }).catch((e) => ({ status: String(e), headers: new Map() }));
    out.push({ status: res.status, allowed: res.headers.get("access-control-allow-origin") === "https://sutra-b2b.pages.dev", ms: Date.now() - t });
  }
  console.log(`\n== browser_reach\n${JSON.stringify(out)}`);
}

// The last opening-line errors from the function logs: only the error's tail, never the store name.
{
  const q = encodeURIComponent(`select timestamp, event_message from function_logs where event_message like '%opening line failed%' order by timestamp desc limit 5`);
  const now = new Date();
  const start = new Date(now.getTime() - 3600_000).toISOString();
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/analytics/endpoints/logs.all?sql=${q}&iso_timestamp_start=${start}&iso_timestamp_end=${now.toISOString()}`, {
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` },
  });
  const body = await res.json().catch(() => null);
  console.log("\n== opening_line_errors", res.status);
  for (const r of body?.result ?? []) console.log(String(r.event_message).replace(/\s+/g, " ").slice(-110));
  if (body?.error) console.log(JSON.stringify(body.error).slice(0, 200));
}

// The sending domain's public DNS, looked up from here: is every email signed and allowed?
{
  const { promises: dns } = await import("node:dns");
  const ask = async (f, n) => { try { return await dns[f](n); } catch (e) { return e.code; } };
  const [d] = [].concat(await sql(`select domain from domains order by is_primary desc nulls last limit 1`)).map((r) => r.domain);
  const flat = (r) => (Array.isArray(r) ? r.map((x) => (Array.isArray(x) ? x.join("") : x)) : r);
  const spf = async (n, depth = 0) => {
    const rec = [].concat(flat(await ask("resolveTxt", n))).find((t) => /^v=spf1/i.test(t)) ?? "none";
    const ips = (rec.match(/ip[46]:/g) ?? []).length;
    // 40.107.* is where Microsoft 365 sends from.
    console.log(`${"  ".repeat(depth + 1)}${n}: ${rec.replace(/ip[46]:\S+ ?/g, "")}(${ips} ranges${/ip4:40\.(107|92)\./.test(rec) ? ", Microsoft 365 among them" : ""})`);
    if (depth < 9) for (const m of rec.matchAll(/(?:include:|redirect=)(\S+)/g)) await spf(m[1], depth + 1);
  };
  console.log("\n== sending_domain_dns\n SPF");
  await spf(d);
  console.log(" DMARC", String(flat(await ask("resolveTxt", `_dmarc.${d}`))).replace(/mailto:[^@;,]+@/g, "mailto:(hidden)@"));
  for (const sel of ["selector1", "selector2"]) {
    console.log(` DKIM ${sel}`, await ask("resolveCname", `${sel}._domainkey.${d}`), /p=\w/.test(String(flat(await ask("resolveTxt", `${sel}._domainkey.${d}`)))) ? "key found" : "NO KEY");
  }
  const mx = await ask("resolveMx", d);
  console.log(" MX", JSON.stringify(mx));
}
