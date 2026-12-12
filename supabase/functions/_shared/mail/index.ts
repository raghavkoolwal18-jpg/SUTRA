// One interface over every mailbox provider (Gmail, Microsoft 365, and a local mock).
import { db, maybe } from "../db.ts";
import { MOCK_PROVIDERS } from "../env.ts";
import { getSettings, setSetting } from "../settings.ts";
import { getAccessToken } from "./oauth.ts";
import { gmailListInbox, gmailSend } from "./gmail.ts";
import { graphListInbox, graphSend } from "./graph.ts";
import type { InboundMail, SendRequest, SentInfo } from "./types.ts";

export interface MailboxRef {
  id: string;
  email: string;
  provider: "gmail" | "microsoft365" | "mock";
  display_name: string | null;
}

export async function sendEmail(sender: MailboxRef, req: SendRequest): Promise<SentInfo> {
  if (sender.provider === "mock" || MOCK_PROVIDERS) {
    const id = `mock-${crypto.randomUUID()}`;
    return { externalId: id, threadKey: req.threadKey ?? `mock-thread-${crypto.randomUUID()}`, rfcMessageId: `<${id}@mock.test>` };
  }
  const token = await getAccessToken(sender);
  if (sender.provider === "gmail") {
    return await gmailSend(token, { email: sender.email, name: sender.display_name }, req);
  }
  return await graphSend(token, req);
}

async function knownIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await maybe<{ external_id: string }[]>(
    db().from("messages").select("external_id").eq("channel", "email").in("external_id", ids),
  );
  return new Set((rows ?? []).map((r) => r.external_id));
}

/** New inbox messages since a time (deduplicated against stored messages). */
export async function listInbox(sender: MailboxRef, sinceMs: number): Promise<InboundMail[]> {
  if (sender.provider === "mock" || MOCK_PROVIDERS) {
    // Local tests put fake inbound mail in the "mock_inbox" setting.
    const s = await getSettings();
    const all = (s.mock_inbox as (Partial<InboundMail> & { externalId: string; to?: string })[] | undefined) ?? [];
    const mine = all.filter((m) => !m.to || m.to === sender.email);
    await setSetting("mock_inbox", all.filter((m) => !mine.includes(m)));
    const known = await knownIds(mine.map((m) => m.externalId));
    return mine.filter((m) => !known.has(m.externalId)).map((m) => ({ headers: {}, isReport: false, references: null, ...m }) as InboundMail);
  }
  const token = await getAccessToken(sender);
  if (sender.provider === "gmail") return await gmailListInbox(token, sinceMs, knownIds);
  return await graphListInbox(token, sinceMs, knownIds);
}

export type { InboundMail, SendRequest, SentInfo } from "./types.ts";
export { MailAuthError, MailSendError } from "./types.ts";
