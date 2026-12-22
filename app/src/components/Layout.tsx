import { type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Inbox, LayoutDashboard, ListChecks, Megaphone, MessageSquareReply, Repeat, Settings as Cog, Store, Users, OctagonAlert } from "lucide-react";
import { repliesWaiting, useAppBadge, useCounts, useLiveInbox, useSettings } from "../lib/hooks";
import { cx } from "./ui";

type BadgeKey = "replies" | "nudges" | "needsAction";
type Tab = { to: string; label: string; icon: typeof Inbox; end?: boolean; badge?: BadgeKey; mobile?: boolean };
// The phone's bottom bar holds the daily ones; Stores and Campaigns open from Home (and the sidebar).
const TABS: Tab[] = [
  { to: "/", label: "Home", icon: LayoutDashboard, end: true, mobile: true },
  { to: "/replies", label: "Replies", icon: MessageSquareReply, badge: "replies", mobile: true },
  { to: "/followups", label: "Follow-ups", icon: Repeat, badge: "nudges", mobile: true },
  { to: "/inbox", label: "Inbox", icon: Inbox, badge: "needsAction", mobile: true },
  { to: "/queues", label: "Queues", icon: ListChecks, mobile: true },
  { to: "/leads", label: "Leads", icon: Users, mobile: true },
  { to: "/stores", label: "Stores", icon: Store },
  { to: "/campaigns", label: "Campaigns", icon: Megaphone },
  { to: "/settings", label: "Settings", icon: Cog, mobile: true },
];

export function Layout({ children }: { children: ReactNode }) {
  useLiveInbox();
  const counts = useCounts();
  const settings = useSettings();
  const loc = useLocation();
  const killed = settings.data?.kill_switch === true;
  const live = counts.data?.live;
  const badges: Record<BadgeKey, number> = { replies: repliesWaiting(live), nudges: live?.nudge_drafts ?? 0, needsAction: counts.data?.needsAction ?? 0 };
  const badge = (k?: BadgeKey) => (k ? badges[k] : 0);
  useAppBadge(live && badges.replies + badges.nudges);

  return (
    <div className="min-h-full lg:flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:border-r lg:border-line lg:bg-paper lg:fixed lg:inset-y-0">
        <div className="px-5 py-5">
          <div className="font-serif text-2xl tracking-[0.25em] text-maroon">SUTRA</div>
          <div className="text-[11px] uppercase tracking-widest text-muted">B2B Command Center</div>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end ?? false}
              className={({ isActive }) => cx("flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium", isActive ? "bg-maroon-soft text-maroon" : "text-ink/75 hover:bg-sand/60")}>
              <t.icon className="size-[18px]" />
              <span className="flex-1">{t.label}</span>
              {badge(t.badge) > 0 && <span className="rounded-full bg-maroon px-2 text-[11px] text-white">{badge(t.badge)}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="p-4 text-[11px] text-muted">Johari Bazar · Jaipur</div>
      </aside>

      <div className="flex min-h-full flex-1 flex-col lg:pl-60">
        {killed && (
          <NavLink to="/settings" className="sticky top-0 z-30 flex items-center justify-center gap-2 bg-bad px-3 py-2 text-sm font-medium text-white safe-top">
            <OctagonAlert className="size-4" /> Kill switch is ON: nothing is being sent. Tap to manage.
          </NavLink>
        )}
        <main key={loc.pathname.split("/")[1]} className="flex-1 pb-24 lg:pb-8">{children}</main>
      </div>

      {/* Mobile bottom tabs */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper/95 backdrop-blur lg:hidden safe-bottom">
        <div className="grid grid-cols-7">
          {TABS.filter((t) => t.mobile).map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end}
              className={({ isActive }) => cx("relative flex flex-col items-center gap-0.5 py-2 text-[9.5px] font-medium leading-tight", isActive ? "text-maroon" : "text-ink/55")}>
              <t.icon className="size-[21px]" strokeWidth={1.8} />
              {t.label}
              {badge(t.badge) > 0 && (
                <span className="absolute right-[calc(50%-20px)] top-1 min-w-4 rounded-full bg-maroon px-1 text-center text-[10px] leading-4 text-white">{badge(t.badge)}</span>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

export function PageHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="sticky top-0 z-20 border-b border-line bg-ivory/95 backdrop-blur safe-top lg:static lg:border-none lg:bg-transparent">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 lg:px-8 lg:pt-7">
        <div className="min-w-0">
          <div className="font-serif text-[11px] tracking-[0.3em] text-maroon lg:hidden">SUTRA</div>
          <h1 className="truncate text-xl font-semibold lg:text-2xl">{title}</h1>
          {sub && <p className="text-xs text-muted">{sub}</p>}
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </div>
    </div>
  );
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("mx-auto max-w-6xl px-4 py-4 lg:px-8", className)}>{children}</div>;
}
