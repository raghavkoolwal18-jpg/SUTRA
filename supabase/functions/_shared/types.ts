// Row shapes used across the functions (subset of the database columns).

export interface Lead {
  id: string;
  store_id: string | null;
  store_name: string;
  contact_name: string | null;
  segment: string | null;
  region: "india" | "international";
  country: string | null;
  city: string | null;
  timezone: string;
  email: string | null;
  email_status: string;
  phone_e164: string | null;
  whatsapp_ok: boolean;
  published_whatsapp: boolean;
  instagram_handle: string | null;
  instagram_igsid: string | null;
  website: string | null;
  fit_score: number | null;
  fit_reason: string | null;
  custom_line: string | null;
  stage: string;
  do_not_contact: boolean;
  notes: string | null;
  last_touch_at: string | null;
}

export interface Sender {
  id: string;
  email: string;
  provider: "gmail" | "microsoft365" | "mock";
  display_name: string | null;
  signature: string | null;
  min_gap_minutes: number;
  max_gap_minutes: number;
  paused: boolean;
  domain_id: string | null;
  token_status: string;
  last_polled_at: string | null;
  created_at: string;
}

export interface Message {
  id: string;
  lead_id: string;
  thread_id: string | null;
  channel: "email" | "whatsapp" | "instagram";
  direction: "out" | "in";
  campaign_id: string | null;
  enrollment_id: string | null;
  step_no: number | null;
  sender_id: string | null;
  to_address: string | null;
  from_address: string | null;
  subject: string | null;
  body: string | null;
  wa_template: { name: string; lang: string; params: string[] } | null;
  status: string;
  external_id: string | null;
  thread_key: string | null;
  rfc_message_id: string | null;
  in_reply_to: string | null;
  scheduled_for: string;
  sent_at: string | null;
  received_at: string | null;
  error: string | null;
  classification: string | null;
  actor: "owner" | "agent" | "system";
  is_manual: boolean;
  attempts: number;
}

export interface Step {
  id: string;
  campaign_id: string;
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

export interface Thread {
  id: string;
  lead_id: string;
  channel: "email" | "whatsapp" | "instagram";
  thread_key: string | null;
  sender_id: string | null;
  subject: string | null;
  last_message_at: string | null;
  last_inbound_at: string | null;
  status: string;
  needs_action: boolean;
}

export interface Draft {
  id: string;
  thread_id: string | null;
  lead_id: string;
  channel: "email" | "whatsapp" | "instagram";
  subject: string | null;
  body: string;
  created_by: string;
  status: string;
}
