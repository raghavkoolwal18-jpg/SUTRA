import { type ReactNode, useEffect, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ChevronRight, House, Inbox, ListChecks, Megaphone, Menu, MessageSquareReply, Monitor, Moon, OctagonAlert, Repeat, Search, Settings as Cog, Store, Sun, Users } from "lucide-react";
import { repliesWaiting, useAppBadge, useCounts, useLiveInbox, useSettings } from "../lib/hooks";
import { setTheme, useTheme, type Theme } from "../lib/theme";
import { CommandPalette, openPalette } from "./palette";
import { IconButton, Modal, Segmented, cx } from "./ui";

type BadgeKey = "replies" | "nudges" | "needsAction";
export type Tab = { to: string; label: string; what: string; icon: typeof Inbox; end?: boolean; badge?: BadgeKey };
const HOME: Tab = { to: "/", label: "Home", what: "Today's numbers and what needs you", icon: House, end: true };
const REPLIES: Tab = { to: "/replies", label: "Replies", what: "Who wrote back, with answers to approve", icon: MessageSquareReply, badge: "replies" };
const FOLLOWUPS: Tab = { to: "/followups", label: "Follow-ups", what: "Second messages, by email and WhatsApp", icon: Repeat, badge: "nudges" };
const QUEUES: Tab = { to: "/queues", label: "Queues", what: "WhatsApp messages to send by hand", icon: ListChecks };
const INBOX: Tab = { to: "/inbox", label: "Inbox", what: "Every conversation in one place", icon: Inbox, badge: "needsAction" };
const LEADS: Tab = { to: "/leads", label: "Leads", what: "Every store we contact", icon: Users };
const STORES: Tab = { to: "/stores", label: "Stores", what: "Store research", icon: Store };
const CAMPAIGNS: Tab = { to: "/campaigns", label: "Campaigns", what: "The message sequences", icon: Megaphone };
const SETTINGS: Tab = { to: "/settings", label: "Settings", what: "Mailboxes, limits and pauses", icon: Cog };

const GROUPS: { title: string; tabs: Tab[] }[] = [
  { title: "Every day", tabs: [HOME, REPLIES, FOLLOWUPS, QUEUES, INBOX] },
  { title: "Stores", tabs: [LEADS, STORES, CAMPAIGNS] },
  { title: "", tabs: [SETTINGS] },
];
export const ALL_TABS = GROUPS.flatMap((g) => g.tabs);
// The phone's bottom bar holds four daily pages. The rest open from More.
const PHONE = [HOME, REPLIES, FOLLOWUPS, QUEUES];
const MORE = [INBOX, LEADS, STORES, CAMPAIGNS, SETTINGS];

function Count({ n, className }: { n: number; className?: string }) {
  return n > 0 ? <span className={cx("min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold leading-5 tabular-nums", className)}>{n > 99 ? "99+" : n}</span> : null;
}

export function ThemePicker() {
  const theme = useTheme();
  return (
    <Segmented<Theme> value={theme} onChange={setTheme} options={[
      { value: "light", label: <span className="inline-flex items-center gap-1.5"><Sun className="size-4" />Light</span> },
      { value: "dark", label: <span className="inline-flex items-center gap-1.5"><Moon className="size-4" />Dark</span> },
      { value: "auto", label: <span className="inline-flex items-center gap-1.5"><Monitor className="size-4" />Same as phone</span> },
    ]} />
  );
}

export function Layout({ children }: { children: ReactNode }) {
  useLiveInbox();
  const counts = useCounts();
  const settings = useSettings();
  const loc = useLocation();
  const [more, setMore] = useState(false);
  useEffect(() => { setMore(false); window.scrollTo(0, 0); }, [loc.pathname]);
  const killed = settings.data?.kill_switch === true;
  const live = counts.data?.live;
  const badges: Record<BadgeKey, number> = { replies: repliesWaiting(live), nudges: live?.nudge_drafts ?? 0, needsAction: counts.data?.needsAction ?? 0 };
  const badge = (k?: BadgeKey) => (k ? badges[k] : 0);
  useAppBadge(live && badges.replies + badges.nudges);
  const inMore = MORE.some((t) => loc.pathname.startsWith(t.to));

  return (
    <div className="min-h-full lg:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded-xl focus:bg-paper focus:px-4 focus:py-2">Skip to the page</a>
      {/* Desktop sidebar */}
      <aside className="hidden bg-garnet text-white lg:fixed lg:inset-y-0 lg:z-30 lg:flex lg:w-60 lg:flex-col">
        <Link to="/" className="px-6 pb-5 pt-7">
          <div className="font-serif text-[30px] font-medium leading-none tracking-[0.24em] text-champagne">SUTRA</div>
          <div className="mt-2 text-xs text-white/55">Wholesale command center</div>
        </Link>
        <button type="button" onClick={openPalette} className="mx-3 mb-4 flex h-10 items-center gap-2.5 rounded-xl border border-garnet-line bg-white/5 px-3 text-[13px] text-white/65 transition hover:bg-white/10 hover:text-white">
          <Search className="size-4" /><span className="flex-1 text-left">Find a store or page</span><kbd className="rounded border border-white/20 px-1.5 font-sans text-[11px]">/</kbd>
        </button>
        <nav className="scroll-thin flex-1 space-y-5 overflow-y-auto px-3" aria-label="Pages">
          {GROUPS.map((g, i) => (
            <div key={i} className="space-y-0.5">
              {g.title && <div className="px-3 pb-1 text-xs text-white/45">{g.title}</div>}
              {g.tabs.map((t) => (
                <NavLink key={t.to} to={t.to} end={t.end ?? false}
                  className={({ isActive }) => cx("flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition", isActive ? "bg-white/12 text-white" : "text-white/70 hover:bg-white/6 hover:text-white")}>
                  {({ isActive }) => <>
                    <t.icon className={cx("size-[18px]", isActive && "text-champagne")} strokeWidth={1.9} />
                    <span className="flex-1">{t.label}</span>
                    <Count n={badge(t.badge)} className="bg-champagne text-garnet" />
                  </>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="flex items-center justify-between px-6 py-4 text-xs text-white/45">Johari Bazar, Jaipur<ThemeSwitch /></div>
      </aside>

      <div className="flex min-h-full min-w-0 flex-1 flex-col lg:pl-60">
        {killed && (
          <NavLink to="/settings#sending" className="sticky top-0 z-30 flex items-center justify-center gap-2 bg-bad px-3 py-2.5 text-sm font-medium text-white safe-top">
            <OctagonAlert className="size-4 shrink-0" /> Everything is paused. Nothing is being sent. Tap to manage.
          </NavLink>
        )}
        <main id="main" key={loc.pathname.split("/")[1]} className="flex-1 pb-28 animate-fade lg:pb-12">{children}</main>
      </div>

      {/* Phone: bottom bar */}
      <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper/95 backdrop-blur-md lg:hidden safe-bottom">
        <div className="grid grid-cols-5">
          {PHONE.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => tabCls(isActive && !more)}>
              {({ isActive }) => <TabBody icon={t.icon} label={t.label} on={isActive && !more} n={badge(t.badge)} />}
            </NavLink>
          ))}
          <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog" aria-expanded={more} className={tabCls(inMore || more)}>
            <TabBody icon={Menu} label="More" on={inMore || more} n={0} />
          </button>
        </div>
      </nav>
      <Modal open={more} onClose={() => setMore(false)} title="More">
        <button type="button" onClick={() => { setMore(false); openPalette(); }} className="mb-3 flex h-12 w-full items-center gap-3 rounded-xl bg-sand px-4 text-left text-sm text-muted"><Search className="size-4" />Find a store or page</button>
        <div className="divide-y divide-line">
          {MORE.map((t) => (
            <NavLink key={t.to} to={t.to} onClick={() => setMore(false)} className="flex items-center gap-3.5 py-3">
              <span className="flex size-10 items-center justify-center rounded-xl bg-maroon-soft text-maroon"><t.icon className="size-5" /></span>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium">{t.label}</span><span className="block text-[13px] text-muted">{t.what}</span></span>
              <Count n={badge(t.badge)} className="bg-maroon text-white" />
              <ChevronRight className="size-4 text-muted" />
            </NavLink>
          ))}
        </div>
        <div className="mt-4 safe-bottom"><ThemePicker /></div>
      </Modal>
      <CommandPalette />
    </div>
  );
}

const tabCls = (on: boolean) => cx("relative flex h-[60px] flex-col items-center justify-center gap-1 text-[11px] font-medium leading-none transition", on ? "text-maroon" : "text-muted");

function TabBody({ icon: Icon, label, on, n }: { icon: typeof Inbox; label: string; on: boolean; n: number }) {
  return (
    <>
      <span className={cx("relative flex h-7 w-12 items-center justify-center rounded-full transition", on && "bg-maroon-soft")}>
        <Icon className="size-[21px]" strokeWidth={on ? 2.2 : 1.8} />
        <Count n={n} className="absolute -top-1.5 left-7 bg-maroon text-white ring-2 ring-paper" />
      </span>
      {label}
    </>
  );
}

function ThemeSwitch() {
  const theme = useTheme();
  const dark = theme === "dark";
  return <IconButton label={dark ? "Use light colours" : "Use dark colours"} onClick={() => setTheme(dark ? "light" : "dark")} className="-mr-2 size-9 text-white/60 hover:bg-white/10 hover:text-white">{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</IconButton>;
}

export function PageHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line/70 bg-ivory/90 backdrop-blur-md safe-top lg:static lg:border-none lg:bg-transparent lg:backdrop-blur-none">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 lg:px-8 lg:pb-2 lg:pt-9">
        <div className="min-w-0">
          <h1 className="truncate text-[22px] font-semibold leading-tight tracking-tight lg:text-[30px]">{title}</h1>
          {sub && <p className="mt-0.5 text-[13px] text-muted lg:text-sm">{sub}</p>}
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </div>
    </header>
  );
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("mx-auto max-w-6xl px-4 py-4 lg:px-8", className)}>{children}</div>;
}
