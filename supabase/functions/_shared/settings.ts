import { db, must } from "./db.ts";

type int_ = number;

export interface Settings {
  kill_switch: boolean;
  channel_paused: { email: boolean; whatsapp: boolean; instagram: boolean };
  global_email_cap: number;
  wa_daily_cap: number;
  /** WhatsApp follow-ups a day, on top of wa_daily_cap new messages. */
  wa_followup_cap: number;
  /** A store that replied, got our answer and went quiet gets a nudge drafted after this many days... */
  nudge_after_days: number;
  /** ...at most this many times. */
  nudge_max: number;
  dm_daily_cap: number;
  daily_touch_target: number;
  region_split: { india: number; international: number };
  business_hours: { start: string; end: string; india_days: number[]; intl_days: number[] };
  wa_hours: { start: string; end: string };
  catch_all_share: number;
  pause_days_after_sequence: number;
  manual_queue_expiry_days: number;
  footer_text: string;
  unsubscribe_mailto: string;
  wholesale_link: string;
  owner_name: string;
  app_url: string;
  notify: Record<string, boolean>;
  telegram_chat_id: string;
  whatsapp: {
    send_mode: "manual" | "api";
    phone_number_id: string;
    waba_id: string;
    app_id: string;
    display_phone: string;
    quality_rating: string | null;
    messaging_limit: string | null;
    graph_version: string;
  };
  instagram: { ig_user_id: string; username: string; graph_version: string };
  /** The free backup AI. A blank model name means "pick a free model automatically". */
  ai: { gemini_model: string; groq_model: string; auto_classify: boolean; auto_draft: boolean; brand_brief: string };
  google_oauth: { client_id: string };
  microsoft_oauth: { client_id: string; tenant: string };
  email_capture_unknown: boolean;
  research_target_completed: number;
  vapid_public_key: string;
  agent_send_mode: "chat" | "app_only";
  agent_can_enroll_running: boolean;
  dm_paused_until: string | null;
  warmup_filter: string[];
  /** Who handles replies: Claude Duet, the free backup AI (Gemini or Groq keys) or the owner alone. */
  operator: { mode: "auto" | "duet" | "backup" | "manual"; offline_after_minutes: number; reply_wait_minutes: number };
  /** Written by the server only. */
  operator_state: {
    failover: boolean;
    since: string | null;
    reason: string;
    last_active: "duet" | "backup" | "manual" | null;
  };
  /** Written by the server only: free keys resting after a daily limit or an error, and the model that worked last. */
  ai_state: {
    rest: Partial<Record<"gemini" | "groq", { until: string; error: string }>>;
    models: Partial<Record<"gemini" | "groq", { model: string; at: string }>>;
    down_notified: boolean;
  };
  reply_templates: { id: string; label: string; body: string }[];
  /** Weekly ramp of the WhatsApp and Instagram daily caps (email ramps per mailbox instead). */
  cap_ramp: { enabled: boolean; step: int_; max_whatsapp: int_; max_instagram: int_; last_run: string | null };
  /** Mailboxes with a temporary wider send gap while they warm up; put back to normal once their cap climbs above base_cap. */
  warmup_gap_senders: { sender_id: string; restore_min: int_; restore_max: int_ }[];
  /** The next, shorter gap for those mailboxes and the day (India) it starts; cleared once applied. */
  warmup_gap_next: { from: string | null; min: int_; max: int_ };
  channel_paused_by?: Record<string, string>;
  google_sheet_id?: string;
  last_suspicious_alert?: string;
  /** The day the owner was last warned that chat messages are waiting unsent (one warning a day). */
  last_queue_warning?: string;
  wa_next_send_at?: string;
  [key: string]: unknown;
}

export const DEFAULT_SETTINGS: Settings = {
  kill_switch: false,
  channel_paused: { email: false, whatsapp: false, instagram: false },
  global_email_cap: 450,
  wa_daily_cap: 30,
  wa_followup_cap: 15,
  nudge_after_days: 3,
  nudge_max: 2,
  dm_daily_cap: 35,
  daily_touch_target: 500,
  region_split: { india: 65, international: 35 },
  business_hours: { start: "09:30", end: "18:00", india_days: [1, 2, 3, 4, 5, 6], intl_days: [1, 2, 3, 4, 5] },
  wa_hours: { start: "10:00", end: "19:00" },
  catch_all_share: 0.1,
  pause_days_after_sequence: 60,
  manual_queue_expiry_days: 3,
  footer_text:
    "SUTRA · Handcrafted 925 silver jewellery\n2290, 2nd floor, Ram Lala Ji Ka Rasta, Johari Bazar, Jaipur 302003, India\nNot relevant? Reply 'no' and I won't write again.",
  unsubscribe_mailto: "",
  wholesale_link: "",
  owner_name: "Raghav",
  app_url: "",
  notify: {
    new_reply: true,
    interested: true,
    auto_pause: true,
    wa_quality: true,
    daily_summary: true,
    draft_ready: true,
    suspicious_stores: true,
    operator: true,
  },
  telegram_chat_id: "",
  whatsapp: {
    send_mode: "manual",
    phone_number_id: "",
    waba_id: "",
    app_id: "",
    display_phone: "",
    quality_rating: null,
    messaging_limit: null,
    graph_version: "v25.0",
  },
  instagram: { ig_user_id: "", username: "sutra.jewelry", graph_version: "v25.0" },
  ai: { gemini_model: "", groq_model: "", auto_classify: true, auto_draft: true, brand_brief: "" },
  google_oauth: { client_id: "" },
  microsoft_oauth: { client_id: "", tenant: "common" },
  email_capture_unknown: false,
  research_target_completed: 100,
  vapid_public_key: "",
  agent_send_mode: "chat",
  agent_can_enroll_running: false,
  dm_paused_until: null,
  warmup_filter: [],
  operator: { mode: "auto", offline_after_minutes: 120, reply_wait_minutes: 60 },
  operator_state: { failover: false, since: null, reason: "", last_active: null },
  ai_state: { rest: {}, models: {}, down_notified: false },
  reply_templates: [],
  cap_ramp: { enabled: true, step: 5, max_whatsapp: 30, max_instagram: 30, last_run: null },
  warmup_gap_senders: [],
  warmup_gap_next: { from: null, min: 0, max: 0 },
};

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export async function getSettings(): Promise<Settings> {
  const rows = await must<{ key: string; value: unknown }[]>(db().from("settings").select("key, value"));
  const out: Record<string, unknown> = structuredClone(DEFAULT_SETTINGS);
  for (const { key, value } of rows) {
    const def = (DEFAULT_SETTINGS as Record<string, unknown>)[key];
    out[key] = isObject(def) && isObject(value) ? { ...def, ...value } : value;
  }
  return out as Settings;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await must(db().from("settings").upsert({ key, value, updated_at: new Date().toISOString() }));
}

/** Merge fields into an object-valued setting. */
export async function patchSetting(key: string, patch: Record<string, unknown>): Promise<void> {
  const current = await getSettings();
  const base = isObject(current[key]) ? current[key] as Record<string, unknown> : {};
  await setSetting(key, { ...base, ...patch });
}
