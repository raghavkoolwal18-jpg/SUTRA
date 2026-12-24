// "Who handles replies right now": Claude Duet, the backup AI, or the owner.
import type { ReactNode } from "react";
import { Bot, LifeBuoy, UserRound } from "lucide-react";
import { ago, dateTime, num } from "../lib/format";
import { Badge, cx } from "./ui";

export interface OperatorInfo {
  mode: "auto" | "duet" | "backup" | "manual";
  active: "duet" | "backup" | "manual";
  reason: string;
  since: string | null;
  duet_connected: boolean;
  duet_last_seen: string | null;
  backup_key_saved: boolean;
  backup_error: string | null;
  backup_retry_at: string | null;
  backup_providers?: { id: string; label: string; saved: boolean; resting_until: string | null; error: string | null; model: string | null }[];
  replies_without_draft: number;
  overdue_replies: number;
  offline_after_minutes: number;
  reply_wait_minutes: number;
}

/** "12m ago", "just now" or a date. Never in the future: a phone's clock can be a little behind the server's. */
export function since(iso: string): string {
  if (new Date(iso).getTime() > Date.now() - 60_000) return "just now";
  return ago(iso).replace(/^\d+[mhd]$/, "$& ago");
}

export function operatorSummary(op: OperatorInfo): { icon: ReactNode; title: string; sub: string; tone: "ok" | "gold" | "bad" | "neutral"; badge: string } {
  const waiting = op.replies_without_draft ? ` ${num(op.replies_without_draft)} ${op.replies_without_draft === 1 ? "reply has" : "replies have"} no draft yet.` : "";
  if (op.active === "duet") {
    return {
      icon: <Bot className="size-5" />,
      title: "Claude Duet is handling replies",
      sub: (op.duet_last_seen ? `Last active ${since(op.duet_last_seen)}.` : "Duet hasn't used the connector yet.") + waiting,
      tone: "ok",
      badge: "Duet",
    };
  }
  if (op.active === "backup") {
    return {
      icon: <LifeBuoy className="size-5" />,
      title: "Free backup AI is handling replies",
      sub: `${op.mode === "backup" ? "You chose the backup AI." : op.reason} Its drafts wait for your OK.${waiting}`,
      tone: "gold",
      badge: "Backup AI",
    };
  }
  return {
    icon: <UserRound className="size-5" />,
    title: op.mode === "manual" ? "You handle replies yourself" : "Replies are waiting for you",
    sub: `${op.reason}${waiting}`,
    tone: op.mode === "manual" ? "neutral" : "bad",
    badge: "You",
  };
}

const TONE: Record<string, string> = {
  ok: "bg-ok-soft text-ok",
  gold: "bg-gold-soft text-gold",
  bad: "bg-bad-soft text-bad",
  neutral: "bg-sand text-ink/70",
};

/** Who is active, why, and the backup AI's problem if it has one. A plain row: the card around it is the page's. */
export function OperatorStatus({ op, className, right }: { op: OperatorInfo; className?: string; right?: ReactNode }) {
  const s = operatorSummary(op);
  return (
    <div className={cx("flex items-start gap-3", className)}>
      <span className={cx("flex size-10 shrink-0 items-center justify-center rounded-xl", TONE[s.tone])}>{s.icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium leading-snug">{s.title}</div>
        <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{s.sub}</p>
        {op.backup_error && (
          <p className="mt-1 text-[13px] leading-relaxed text-bad">
            Free backup AI is resting: {op.backup_error}
            {op.backup_retry_at ? ` It starts again at ${dateTime(op.backup_retry_at)}, or as soon as you save a new key.` : ""}
          </p>
        )}
      </div>
      {right ?? <Badge tone={s.tone === "neutral" ? "neutral" : s.tone}>{s.badge}</Badge>}
    </div>
  );
}
