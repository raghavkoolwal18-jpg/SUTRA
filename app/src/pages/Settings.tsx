// Settings: a list of sections with their state, one section open at a time.
// The section is the #hash of the page, so links like /settings#mailboxes and the back button work.
import { type ReactNode, useEffect, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Bell, Bot, ChevronRight, Clock, Globe, LifeBuoy, ListTodo, Mail, MessageCircle, MessageSquareText, OctagonAlert, Palette, Play, SlidersHorizontal, SquarePen, UserRound, UserX, MailCheck, type LucideIcon } from "lucide-react";
import { useStatus } from "../lib/hooks";
import { useTheme } from "../lib/theme";
import { errorText, num } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { type OperatorInfo, operatorSummary } from "../components/operator";
import { Button, Card, IconButton, Instagram, Notice, Skeleton, cx } from "../components/ui";
import type { Any } from "./settings/shared";
import { Limits, PauseAll, Sending } from "./settings/Sending";
import { Domains, InstagramSection, Mailboxes, mailboxState, useDomains, useSenders, WhatsApp } from "./settings/Accounts";
import { Content, Dnc, QuickReplies, useDnc, Verifier } from "./settings/Messages";
import { Backup, Duet } from "./settings/Helpers";
import { Account, Appearance, Checklist, Notifications, Scheduler, schedulerRunning, useOwnerEmail, usePushOn } from "./settings/ThisApp";

type State = { text: string; tone?: "ok" | "warn" | "bad" };
type Item = { id: string; label: string; icon: LucideIcon | typeof Instagram; state: State; body: ReactNode; hidden?: boolean };

export default function Settings() {
  const status = useStatus();
  if (status.isLoading) return <Waiting />;
  if (!status.data) return (
    <>
      <PageHeader title="Settings" />
      <Page>
        <Notice tone="bad" title="Settings did not load" action={<Button variant="primary" size="sm" loading={status.isFetching} onClick={() => void status.refetch()}>Try again</Button>}>{status.error ? errorText(status.error) : "No connection right now."}</Notice>
      </Page>
    </>
  );
  return <Loaded st={status.data as Any} problem={status.isError ? <Notice tone="warn" title="Connection problem" className="mb-4" action={<Button size="sm" loading={status.isFetching} onClick={() => void status.refetch()}>Try again</Button>}>You see the last known settings.</Notice> : null} />;
}

function useGroups(st: Any): { title: string; items: Item[] }[] {
  const senders = useSenders();
  const domains = useDomains();
  const dnc = useDnc();
  const push = usePushOn();
  const theme = useTheme();
  const email = useOwnerEmail();
  const s = st.settings;
  const paused = ["email", "whatsapp", "instagram"].filter((c) => s.channel_paused?.[c]);
  const left = (st.checklist as { done: boolean }[]).filter((i) => !i.done).length;
  const count = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
  const wait: State = { text: "" };

  const mail = (): State => {
    const list = senders.data;
    if (!list) return wait;
    if (!list.length) return { text: "Not connected", tone: "warn" };
    const n = count(list.length, "mailbox", "mailboxes");
    const bad = list.map(mailboxState).find((x) => x.tone === "bad");
    if (bad) return { text: `${n}, ${bad.label.toLowerCase()}`, tone: "bad" };
    return list.some((m) => m.cold_enabled) ? { text: `${n}, ${s.kill_switch || s.channel_paused?.email ? "paused" : "sending"}`, tone: s.kill_switch || s.channel_paused?.email ? "warn" : "ok" } : { text: `${n}, replies only` };
  };
  const dom = (): State => {
    const list = domains.data;
    if (!list) return wait;
    if (!list.length) return { text: "None yet", tone: "warn" };
    if (list.some((d) => d.paused)) return { text: "Paused", tone: "bad" };
    if (list.some((d) => !d.is_primary && [d.spf_ok, d.dkim_ok, d.dmarc_ok, d.mx_ok].includes(false))) return { text: "Check failed", tone: "bad" };
    return { text: count(list.length, "domain", "domains") };
  };
  const op = st.operator as OperatorInfo;
  const running = schedulerRunning(st.cron);
  const wa = s.whatsapp;
  const dmOn = (s.dm_daily_cap ?? 0) > 0;

  return [
    { title: "", items: [{ id: "setup", label: "Finish the setup", icon: ListTodo, state: { text: left ? count(left, "step left", "steps left") : "Complete", tone: left ? "warn" : "ok" }, hidden: !left, body: <Checklist st={st} /> }] },
    { title: "Sending", items: [
      { id: "sending", label: "Pause and resume", icon: s.kill_switch ? OctagonAlert : Play, state: s.kill_switch ? { text: "All paused", tone: "bad" } : paused.length ? { text: `${count(paused.length, "channel", "channels")} paused`, tone: "warn" } : { text: "Sending is on", tone: "ok" }, body: <Sending st={st} /> },
      { id: "limits", label: "Limits and hours", icon: SlidersHorizontal, state: { text: `Up to ${count(s.global_email_cap ?? 0, "email", "emails")}` }, body: <Limits st={st} /> },
    ] },
    { title: "Accounts", items: [
      { id: "mailboxes", label: "Mailboxes", icon: Mail, state: mail(), body: <Mailboxes st={st} /> },
      { id: "domains", label: "Sending domains", icon: Globe, state: dom(), body: <Domains /> },
      { id: "whatsapp", label: "WhatsApp", icon: MessageCircle, state: { text: wa.send_mode === "api" ? (wa.quality_rating === "RED" ? "Quality is red" : "Cloud API") : "By hand", tone: wa.send_mode === "api" && wa.quality_rating === "RED" ? "bad" : undefined }, body: <WhatsApp st={st} /> },
      // Instagram is out of the list while DMs are off (limit 0), but a direct link still opens it.
      { id: "instagram", label: "Instagram", icon: Instagram, hidden: !dmOn, state: st.secrets.includes("ig_access_token") || st.env_secrets.includes("ig_access_token") ? { text: "Connected", tone: "ok" } : { text: "Not connected" }, body: <InstagramSection st={st} /> },
    ] },
    { title: "Messages", items: [
      { id: "content", label: "Email details", icon: SquarePen, state: s.footer_text?.trim() ? { text: "Footer set" } : { text: "Footer missing", tone: "warn" }, body: <Content st={st} /> },
      { id: "quick-replies", label: "Quick replies", icon: MessageSquareText, state: { text: `${num((s.reply_templates ?? []).length)} saved` }, body: <QuickReplies st={st} /> },
      { id: "verifier", label: "Email checking", icon: MailCheck, state: { text: st.secrets.includes("millionverifier_api_key") || st.env_secrets.includes("millionverifier_api_key") ? "MillionVerifier" : "Free check" }, body: <Verifier st={st} /> },
      { id: "dnc", label: "Do not contact", icon: UserX, state: dnc.data ? { text: dnc.data.length ? `${num(dnc.data.length)}${dnc.data.length === 300 ? "+" : ""} on the list` : "Nobody" } : wait, body: <Dnc /> },
    ] },
    { title: "Helpers", items: [
      { id: "duet", label: "Claude Duet", icon: Bot, state: st.connector.has_key ? { text: "Connected", tone: "ok" } : { text: "Not connected", tone: "warn" }, body: <Duet st={st} /> },
      { id: "backup", label: "Backup helper", icon: LifeBuoy, state: op.active === "duet" ? { text: op.backup_key_saved ? "Ready" : "No key yet", tone: op.backup_key_saved ? undefined : "warn" } : { text: op.active === "backup" ? "Working now" : operatorSummary(op).tone === "bad" ? "Replies wait" : "Only you", tone: operatorSummary(op).tone === "bad" ? "bad" : undefined }, body: <Backup st={st} /> },
    ] },
    { title: "This app", items: [
      { id: "notifications", label: "Notifications", icon: Bell, state: push.isLoading ? wait : push.data ? { text: "On", tone: "ok" } : { text: "Off here" }, body: <Notifications st={st} /> },
      { id: "appearance", label: "Appearance", icon: Palette, state: { text: theme === "light" ? "Light" : theme === "dark" ? "Dark" : "Automatic" }, body: <Appearance /> },
      { id: "scheduler", label: "Scheduler", icon: Clock, state: running ? { text: "Running", tone: "ok" } : { text: "Not started", tone: "warn" }, body: <Scheduler st={st} /> },
      { id: "account", label: "Account", icon: UserRound, state: { text: email }, body: <Account email={email} /> },
    ] },
  ];
}

function Loaded({ st, problem }: { st: Any; problem: ReactNode }) {
  const loc = useLocation();
  const nav = useNavigate();
  const groups = useGroups(st);
  const items = groups.flatMap((g) => g.items);
  const asked = items.find((i) => i.id === loc.hash.slice(1));
  // Without a section a computer shows the first one that matters; a phone shows only the list.
  const open = asked ?? items.find((i) => !i.hidden)!;
  const killed = !!st.settings.kill_switch;

  // Sections stay alive once opened, so text you typed but did not save is still there when you come back.
  const seen = useRef(new Set<string>());
  seen.current.add(open.id);

  // A new section starts at the top. Back on the phone's list, you are where you left it.
  const listAt = useRef(0);
  const was = useRef(asked?.id);
  useEffect(() => {
    const before = was.current;
    was.current = asked?.id;
    if (before === asked?.id) return;
    window.scrollTo(0, asked ? 0 : listAt.current);
  }, [asked?.id]);

  const from = (loc.state as { from?: string } | null)?.from;
  const back = () => (from ? nav(-1) : nav("/settings", { replace: true }));

  return (
    <>
      <PageHeader
        title={<>
          <span className={cx("lg:hidden", asked ? "flex items-center gap-1" : "block")}>{asked && <IconButton label="Back" className="-ml-2.5" onClick={back}><ArrowLeft className="size-5" /></IconButton>}<span className={cx("truncate", asked && "text-lg")}>{asked ? asked.label : "Settings"}</span></span>
          <span className="hidden lg:block">Settings</span>
        </>}
        right={<span className={cx(asked && "hidden", open.id === "sending" ? "lg:hidden" : "lg:block")}><PauseAll st={st} size="sm" /></span>} />
      <Page>
        {problem}
        {st.mock_providers && <Notice tone="warn" className={cx("mb-4", asked && "hidden lg:flex")}>Test mode: emails, WhatsApp and Instagram are simulated. Nothing leaves this server.</Notice>}
        <div className="lg:grid lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-10">
          <nav aria-label="Settings sections" className={cx("space-y-5 lg:sticky lg:block lg:max-h-[calc(100dvh-3rem)] lg:space-y-3.5 lg:self-start lg:overflow-y-auto lg:pb-6 scroll-thin", killed ? "lg:top-14" : "lg:top-6", asked && "hidden")}>
            {groups.map((g) => {
              const shown = g.items.filter((i) => !i.hidden);
              if (!shown.length) return null;
              return (
                <div key={g.title}>
                  {g.title && <h2 className="mb-1.5 px-1 text-[13px] font-medium text-muted lg:mb-1 lg:px-3">{g.title}</h2>}
                  <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-paper shadow-card lg:space-y-0.5 lg:divide-y-0 lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent lg:shadow-none">
                    {shown.map((i) => <Row key={i.id} item={i} on={i.id === open.id} onOpen={() => { listAt.current = window.scrollY; }} />)}
                  </div>
                </div>
              );
            })}
          </nav>
          <div className={cx("min-w-0 max-w-3xl", !asked && "hidden lg:block")}>
            {items.filter((i) => seen.current.has(i.id)).map((i) => (
              <section key={i.id} id={i.id} hidden={i.id !== open.id} aria-label={i.label} className="animate-rise">{i.body}</section>
            ))}
          </div>
        </div>
      </Page>
    </>
  );
}

function Row({ item, on, onOpen }: { item: Item; on: boolean; onOpen: () => void }) {
  const tone = { ok: "text-ok", warn: "text-warn", bad: "text-bad" };
  return (
    <Link to={`#${item.id}`} state={{ from: "list" }} onClick={onOpen} aria-current={on ? "page" : undefined}
      className={cx("flex min-h-[60px] items-center gap-3.5 px-4 py-2.5 transition active:bg-sand/60 lg:min-h-9 lg:gap-2.5 lg:rounded-xl lg:px-3 lg:py-1.5", on ? "lg:bg-paper lg:shadow-card" : "lg:hover:bg-sand/60")}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-maroon-soft text-maroon lg:size-auto lg:bg-transparent"><item.icon className={cx("size-[18px] lg:size-4", !on && "lg:text-muted")} /></span>
      <span className="min-w-0 flex-1 lg:flex lg:items-center lg:gap-2">
        <span className={cx("block text-[15px] font-medium leading-tight lg:flex-1 lg:whitespace-nowrap lg:text-sm", on ? "lg:font-semibold" : "lg:font-normal")}>{item.label}</span>
        <span className={cx("mt-0.5 block truncate text-[13px] lg:mt-0 lg:max-w-[60%] lg:text-xs", item.state.tone ? tone[item.state.tone] : "text-muted")}>{item.state.text || "\u00a0"}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted lg:hidden" />
    </Link>
  );
}

function Waiting() {
  return (
    <>
      <PageHeader title="Settings" />
      <Page>
        <div role="status" aria-label="Loading" className="lg:grid lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-10">
          <div className="space-y-5">{[2, 4, 4].map((n, i) => <Card key={i} className="divide-y divide-line lg:border-0 lg:bg-transparent lg:shadow-none">{Array.from({ length: n }, (_, j) => <div key={j} className="flex items-center gap-3 px-4 py-3"><Skeleton className="size-9 rounded-xl" /><Skeleton className="h-3.5 w-1/2" /></div>)}</Card>)}</div>
          <div className="hidden max-w-3xl space-y-4 lg:block"><Skeleton className="h-6 w-48" /><Skeleton className="h-28 rounded-2xl" /><Skeleton className="h-44 rounded-2xl" /></div>
        </div>
      </Page>
    </>
  );
}
