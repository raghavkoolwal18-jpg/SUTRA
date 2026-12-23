import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { q, REALTIME_ON, supabase } from "./supabase";

// deno-lint-ignore no-explicit-any
export type Settings = Record<string, any>;

export function useSettings() {
  return useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const rows = await q<{ key: string; value: unknown }[]>(supabase.from("settings").select("key, value"));
      return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Settings;
    },
    staleTime: 10_000,
  });
}

export function useSaveSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, value }: { key: string; value: unknown }) => {
      await q(supabase.from("settings").upsert({ key, value, updated_at: new Date().toISOString() }));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["status"] });
    },
  });
}

// deno-lint-ignore no-explicit-any
export function useStatus() {
  return useQuery({ queryKey: ["status"], queryFn: () => api("status"), staleTime: 30_000, refetchOnReconnect: "always", refetchInterval: 60_000 });
}

export interface LiveCounts {
  replies_today: number; replies_week: number; to_answer: number; reply_drafts: number; nudge_drafts: number;
  /** Sent today, by channel and type. */
  email_new: number; email_followup: number; email_reply: number; wa_new: number; wa_followup: number; wa_reply: number;
  mailbox_paused: number; last_reply_at: string | null;
}

export function useCounts() {
  return useQuery({
    queryKey: ["counts"],
    queryFn: async () => {
      const live = await q<LiveCounts>(supabase.rpc("live_counts"));
      return { needsAction: live.to_answer, drafts: live.reply_drafts + live.nudge_drafts, live };
    },
    refetchInterval: 15_000,
    refetchOnWindowFocus: "always",
  });
}

/** Replies that need the owner. A store with a drafted answer is in both numbers, so take the larger, not the sum. */
export function repliesWaiting(c: LiveCounts | undefined): number {
  return c ? Math.max(c.to_answer, c.reply_drafts) : 0;
}

type BadgeNavigator = { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

/** The number on the app's icon on the phone's home screen. Pass undefined while it isn't known yet. */
export function useAppBadge(n: number | undefined) {
  useEffect(() => {
    if (n === undefined) return;
    const nav = navigator as unknown as BadgeNavigator;
    try {
      (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {});
    } catch { /* not allowed here: the badge is only an extra */ }
  }, [n]);
}

const LIVE_KEYS = ["counts", "threads", "timeline", "drafts", "replies", "followups", "plan", "dashboard", "queue"];
const LIVE_THROTTLE_MS = 1500;

/**
 * Live updates: refresh the open page when messages, threads or drafts change. The first change refreshes at
 * once; a burst (a batch being sent) then causes at most one round every 1.5 s, the last one after it ends.
 * If the live channel fails, each query's own polling keeps it fresh.
 */
export function useLiveInbox() {
  const qc = useQueryClient();
  useEffect(() => {
    if (!REALTIME_ON) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let again = false;
    const refresh = () => {
      for (const k of LIVE_KEYS) qc.invalidateQueries({ queryKey: [k] });
      timer = setTimeout(() => {
        timer = undefined;
        if (again) { again = false; refresh(); }
      }, LIVE_THROTTLE_MS);
    };
    const onChange = () => { if (timer) again = true; else refresh(); };
    const ch = supabase.channel("inbox-live");
    for (const table of ["messages", "threads", "drafts"]) ch.on("postgres_changes", { event: "*", schema: "public", table }, onChange);
    ch.subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(ch);
    };
  }, [qc]);
}
