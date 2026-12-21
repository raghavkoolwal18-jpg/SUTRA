export interface SendRequest {
  to: string;
  subject: string;
  text: string;
  /** Thread to continue (Gmail threadId / Graph conversationId). */
  threadKey?: string | null;
  /** RFC Message-ID we are replying to. */
  inReplyTo?: string | null;
  /** Provider id of the message we are replying to (Graph createReply). */
  replyToExternalId?: string | null;
  listUnsubscribe?: string | null;
  /** Files to attach (the line-sheet PDF). */
  attachments?: MailAttachment[];
}

export interface MailAttachment {
  name: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface SentInfo {
  externalId: string;
  threadKey: string | null;
  rfcMessageId: string | null;
}

export interface InboundMail {
  externalId: string;
  threadKey: string | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string | null;
  fromEmail: string;
  fromName: string | null;
  subject: string;
  text: string;
  receivedAt: string;
  headers: Record<string, string>;
  isReport: boolean;
}

export class MailAuthError extends Error {}
export class MailSendError extends Error {
  constructor(message: string, public permanent = false, public smtpCode: string | null = null) {
    super(message);
  }
}
