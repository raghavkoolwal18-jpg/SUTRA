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
  return useQuery({ queryKey: ["status"], queryFn: () => api("status"), staleTime: 30_000, refetchInterval: 60_000 });
}

export function useCounts() {
  return useQuery({
    queryKey: ["counts"],
    queryFn: async () => {
      const [threads, drafts] = await Promise.all([
        supabase.from("threads").select("id", { count: "exact", head: true }).eq("needs_action", true),
        supabase.from("drafts").select("id", { count: "exact", head: true }).eq("status", "waiting"),
      ]);
      return { needsAction: threads.count ?? 0, drafts: drafts.count ?? 0 };
    },
    refetchInterval: 60_000,
  });
}

/** Live updates: refresh the given queries when messages, threads or drafts change. */
export function useLiveInbox() {
  const qc = useQueryClient();
  useEffect(() => {
    if (!REALTIME_ON) return;
    const ch = supabase.channel("inbox-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => {
        qc.invalidateQueries({ queryKey: ["threads"] });
        qc.invalidateQueries({ queryKey: ["timeline"] });
        qc.invalidateQueries({ queryKey: ["counts"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "threads" }, () => {
        qc.invalidateQueries({ queryKey: ["threads"] });
        qc.invalidateQueries({ queryKey: ["counts"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "drafts" }, () => {
        qc.invalidateQueries({ queryKey: ["drafts"] });
        qc.invalidateQueries({ queryKey: ["threads"] });
        qc.invalidateQueries({ queryKey: ["counts"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [qc]);
}
