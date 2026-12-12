export type Channel = "email" | "whatsapp" | "instagram";
export type Region = "india" | "international";

export interface Lead {
  id: string;
  store_id: string | null;
  store_name: string;
  contact_name: string | null;
  segment: string | null;
  region: Region;
  country: string | null;
  city: string | null;
  timezone: string;
  email: string | null;
  email_status: "unverified" | "ok" | "catch_all" | "invalid" | "unsubscribed" | "unknown";
  phone_e164: string | null;
  whatsapp_ok: boolean;
  published_whatsapp: boolean;
  instagram_handle: string | null;
  instagram_igsid: string | null;
  website: string | null;
  source: string | null;
  fit_score: number | null;
  fit_reason: string | null;
  custom_line: string | null;
  stage: string;
  do_not_contact: boolean;
  notes: string | null;
  tags: string[];
  created_at: string;
  last_touch_at: string | null;
  last_reply_at: string | null;
  next_action_at: string | null;
}

export interface Thread {
  id: string;
  lead_id: string;
  channel: Channel;
  thread_key: string | null;
  sender_id: string | null;
  subject: string | null;
  last_message_at: string | null;
  last_inbound_at: string | null;
  last_snippet: string | null;
  last_direction: "in" | "out" | null;
  unread_count: number;
  status: string;
  needs_action: boolean;
  created_at: string;
  lead?: Pick<Lead, "id" | "store_name" | "contact_name" | "city" | "country" | "region" | "segment" | "stage" | "email" | "phone_e164" | "instagram_handle" | "do_not_contact">;
}

export interface Message {
  id: string;
  lead_id: string;
  thread_id: string | null;
  channel: Channel;
  direction: "in" | "out";
  campaign_id: string | null;
  step_no: number | null;
  sender_id: string | null;
  to_address: string | null;
  from_address: string | null;
  subject: string | null;
  body: string | null;
  status: string;
  scheduled_for: string;
  sent_at: string | null;
  received_at: string | null;
  error: string | null;
  classification: string | null;
  actor: "owner" | "agent" | "system";
  is_manual: boolean;
  created_at: string;
}

export interface Draft {
  id: string;
  thread_id: string | null;
  lead_id: string;
  channel: Channel;
  subject: string | null;
  body: string;
  created_by: "agent" | "owner" | "ai";
  status: string;
  error: string | null;
  created_at: string;
}

export interface Store {
  id: string;
  name: string;
  segment: string | null;
  region: Region;
  country: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
  website: string | null;
  google_maps_url: string | null;
  instagram_handle: string | null;
  instagram_followers: number | null;
  instagram_last_post_date: string | null;
  contact_name: string | null;
  email: string | null;
  email_source_url: string | null;
  email_status: string;
  phone_e164: string | null;
  phone_type: string;
  whatsapp_status: string;
  whatsapp_source_url: string | null;
  instagram_status: string;
  legit_checks: Record<string, boolean | null>;
  legit_score: number;
  legit_status: "pending" | "legit" | "suspicious" | "rejected";
  legit_override: "approved" | "rejected" | null;
  reject_reason: string | null;
  store_type: string | null;
  sells_silver: string;
  silver_evidence_url: string | null;
  fit_notes: string | null;
  fit_score: number;
  research_status: "gathered" | "in_progress" | "completed" | "rejected";
  ready_email: boolean;
  ready_whatsapp: boolean;
  ready_dm: boolean;
  do_not_contact: boolean;
  gathered_at: string;
  completed_at: string | null;
  gathered_by: "agent" | "owner";
  batch_date: string;
  source: string | null;
  evidence_urls: string[];
  pushed_to_leads: boolean;
  lead_id: string | null;
  notes: string | null;
}

export interface Campaign {
  id: string;
  name: string;
  segment_filter: SegmentFilter;
  sender_ids: string[];
  status: "draft" | "approved" | "running" | "paused" | "done";
  created_by: "owner" | "agent";
  notes: string | null;
  created_at: string;
  launched_at: string | null;
  enrolled?: number;
  active?: number;
  replied?: number;
  sent?: number;
  queued?: number;
  bounced?: number;
  step_count?: number;
}

export interface SegmentFilter {
  regions?: Region[];
  segments?: string[];
  countries?: string[];
  cities?: string[];
  stages?: string[];
  tags?: string[];
  min_fit?: number;
  require_email?: boolean;
  require_instagram?: boolean;
  require_whatsapp?: boolean;
  include_contacted?: boolean;
}

export interface Step {
  id?: string;
  campaign_id?: string;
  step_no: number;
  channel: "email" | "whatsapp" | "instagram" | "social";
  day_offset: number;
  subject_template: string | null;
  body_template: string | null;
  wa_template_name: string | null;
  wa_template_lang: string;
  wa_template_params: string[];
  is_followup_in_thread: boolean;
}

export interface Sender {
  id: string;
  email: string;
  provider: string;
  display_name: string | null;
  signature: string | null;
  domain_id: string | null;
  domain: string | null;
  domain_paused: boolean;
  paused: boolean;
  pause_reason: string | null;
  cold_enabled: boolean;
  warmup_status: string;
  token_status: string;
  token_error: string | null;
  base_cap: number;
  max_cap: number;
  ramp_step: number;
  ramp_every_days: number;
  min_gap_minutes: number;
  max_gap_minutes: number;
  warmup_day: number;
  today_cap: number;
  sent_today: number;
  sends_last100: number;
  bounces_last100: number;
  last_polled_at: string | null;
}

export interface Domain {
  id: string;
  domain: string;
  is_primary: boolean;
  daily_cap: number;
  spf_ok: boolean | null;
  dkim_ok: boolean | null;
  dmarc_ok: boolean | null;
  mx_ok: boolean | null;
  dns_details: Record<string, unknown> | null;
  last_dns_check_at: string | null;
  paused: boolean;
  pause_reason: string | null;
}

export const STAGES = ["new", "contacted", "replied", "interested", "line_sheet_sent", "trial_order", "ordered", "reordered", "not_interested", "paused"] as const;
export const CLASSES = ["interested", "question", "not_now", "wrong_person", "unsubscribe", "auto_reply", "other"] as const;
