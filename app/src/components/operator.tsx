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

export function operatorSummary(op: OperatorInfo): { icon: ReactNode; title: string; sub: string; tone: "ok" | "gold" | "bad" | "neutral"; badge: string } {
  const waiting = op.replies_without_draft ? ` ${num(op.replies_without_draft)} ${op.replies_without_draft === 1 ? "reply has" : "replies have"} no draft yet.` : "";
  if (op.active === "duet") {
    return {
      icon: <Bot className="size-5" />,
      title: "Claude Duet is handling replies",
      sub: (op.duet_last_seen ? `Last active ${ago(op.duet_last_seen)}.` : "Duet hasn't used the connector yet.") + waiting,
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
  ok: "border-ok/30 bg-ok-soft/60 text-ok",
  gold: "border-gold/40 bg-gold-soft/70 text-gold",
  bad: "border-bad/30 bg-bad-soft/70 text-bad",
  neutral: "border-line bg-sand/50 text-ink/70",
};

/** The status box: who is active, why, and the backup AI's problem if it has one. */
export function OperatorStatus({ op, className, right }: { op: OperatorInfo; className?: string; right?: ReactNode }) {
  const s = operatorSummary(op);
  return (
    <div className={cx("flex items-start gap-3 rounded-xl border p-3", TONE[s.tone], className)}>
      <div className="mt-0.5 shrink-0">{s.icon}</div>
      <div className="min-w-0 flex-1 text-sm text-ink">
        <div className="font-semibold">{s.title}</div>
        <p className="mt-0.5 text-xs leading-relaxed text-ink/75">{s.sub}</p>
        {op.backup_error && (
          <p className="mt-1.5 text-xs leading-relaxed text-bad">
            Free backup AI is resting: {op.backup_error}
            {op.backup_retry_at ? ` It starts again at ${dateTime(op.backup_retry_at)}, or as soon as you save a new key.` : ""}
          </p>
        )}
      </div>
      {right ?? <Badge tone={s.tone === "neutral" ? "neutral" : s.tone}>{s.badge}</Badge>}
    </div>
  );
}
