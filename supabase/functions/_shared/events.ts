import { db } from "./db.ts";

export type Actor = "owner" | "agent" | "system";

/** Audit log. Never throws: logging must not break a send. */
export async function logEvent(type: string, actor: Actor, payload: Record<string, unknown> = {}, leadId?: string | null) {
  const { error } = await db().from("events").insert({ type, actor, payload, lead_id: leadId ?? null });
  if (error) console.error("event log failed", type, error.message);
}
