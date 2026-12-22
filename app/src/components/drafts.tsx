import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bot, ExternalLink, Paperclip, Send, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { CHANNEL_LABEL, errorText } from "../lib/format";
import { Badge, Button, ChannelIcon, Confirm, Input, Textarea, useToast } from "./ui";

export interface DraftLite {
  id: string;
  channel: string;
  subject: string | null;
  body: string;
  by?: string;
  kind?: string;
  status?: string;
  error?: string | null;
  /** The queued WhatsApp message of an approved draft. */
  message_id?: string | null;
  /** The line-sheet PDF goes with it. */
  attach_line_sheet?: boolean;
}

interface SendResult { message_id: string; queued_for_hand?: boolean; wa_link?: string }

/** A drafted answer the owner can edit, then approve (nothing goes without his tap) or skip. */
export function DraftEditor({ d, store, phone, onDone, onDirty }: {
  d: DraftLite; store: string; phone?: string | null; onDone: () => void;
  /** Told when this draft has edits that are not saved yet, and when they are gone. */
  onDirty?: (draftId: string, dirty: boolean) => void;
}) {
  const toast = useToast();
  const [body, setBody] = useState(d.body);
  const [subject, setSubject] = useState(d.subject ?? "");
  const [ask, setAsk] = useState(false);
  const [handLink, setHandLink] = useState<string | null>(null);
  useEffect(() => { setBody(d.body); setSubject(d.subject ?? ""); }, [d.id, d.body, d.subject]);
  const send = useMutation({
    mutationFn: () => api<SendResult>("send_draft", { draft_id: d.id, body: body !== d.body ? body : undefined, subject: subject !== (d.subject ?? "") ? subject : undefined }),
    onSuccess: (r) => {
      setAsk(false);
      if (r.queued_for_hand) {
        toast.ok("Approved: it's first in the WhatsApp queue");
        setHandLink(r.wa_link ?? null);
      } else toast.ok("Sent");
      onDone();
    },
    onError: (e) => { toast.bad(errorText(e)); setAsk(false); onDone(); },
  });
  const skip = useMutation({
    mutationFn: () => api("skip_draft", { draft_id: d.id }),
    onSuccess: () => { toast.info("Skipped: nothing was sent"); onDone(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const approved = d.status === "approved";
  const [attach, setAttach] = useState(!!d.attach_line_sheet);
  useEffect(() => setAttach(!!d.attach_line_sheet), [d.id, d.attach_line_sheet]);
  const toggle = useMutation({
    mutationFn: (v: boolean) => api("set_draft_line_sheet", { draft_id: d.id, attach: v }),
    onMutate: (v) => setAttach(v),
    onSuccess: () => onDone(),
    onError: (e) => { toast.bad(errorText(e)); setAttach(!!d.attach_line_sheet); },
  });
  const dirty = body !== d.body || subject !== (d.subject ?? "") || attach !== !!d.attach_line_sheet || toggle.isPending;
  const dirtyCb = useRef(onDirty);
  useEffect(() => { dirtyCb.current = onDirty; });
  useEffect(() => {
    if (!dirty) return;
    dirtyCb.current?.(d.id, true);
    return () => dirtyCb.current?.(d.id, false);
  }, [d.id, dirty]);
  const link = handLink ?? (phone ? `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(d.body)}` : null);
  const markSent = useMutation({
    mutationFn: () => api("log_touch", { message_id: d.message_id, channel: "whatsapp" }),
    onSuccess: () => { toast.ok("Marked as sent"); onDone(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const who = d.by === "agent" ? <><Bot className="size-3" />Duet</> : d.by === "auto" ? <><Sparkles className="size-3" />Ready-made</> : d.by === "ai" ? <><Sparkles className="size-3" />{d.kind === "nudge" ? "Follow-up" : "Backup AI"}</> : "You";
  return (
    <div className="rounded-2xl border border-maroon/30 bg-maroon-soft/40 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <Badge tone="maroon">{who}</Badge>
        {d.kind === "nudge" && <Badge tone="gold">Nudge</Badge>}
        <ChannelIcon channel={d.channel} className="size-3.5" /><span className="text-muted">{d.channel === "email" ? "Email, same thread" : CHANNEL_LABEL[d.channel]}</span>
        {approved && <Badge tone="ok">Approved · waiting to be sent from WhatsApp</Badge>}
        {d.status === "failed" && <Badge tone="bad">Failed: {d.error}</Badge>}
      </div>
      {d.channel === "email" && <Input className="mb-2 h-9" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />}
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={Math.min(10, Math.max(3, Math.ceil(body.length / 60)))} />
      {d.channel !== "instagram" && (
        <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[#6B1E2E]" checked={attach} disabled={approved || toggle.isPending}
            onChange={(e) => toggle.mutate(e.target.checked)} />
          <Paperclip className="size-4 text-maroon" />
          <span>Line sheet PDF {d.channel === "email" ? "attached" : "(attach it in the chat; this text is its caption)"}</span>
        </label>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {!approved && <Button variant="primary" className="flex-1" onClick={() => setAsk(true)} disabled={!body.trim()}><Send className="size-4" />Yes, send</Button>}
        {(approved || handLink) && d.channel === "whatsapp" && link && (
          <a className="flex-1" href={link} target="_blank" rel="noreferrer">
            <Button className="w-full"><ExternalLink className="size-4" />Open WhatsApp</Button>
          </a>
        )}
        {approved && d.channel === "whatsapp" && d.message_id && (
          <Button onClick={() => markSent.mutate()} loading={markSent.isPending}>I sent it</Button>
        )}
        <Button onClick={() => skip.mutate()} loading={skip.isPending}>Skip</Button>
      </div>
      <Confirm open={ask} onClose={() => setAsk(false)} title="Send this?" confirmLabel={d.channel === "whatsapp" ? "Yes, approve" : "Yes, send now"} loading={send.isPending} onConfirm={() => send.mutate()}
        body={d.channel === "email"
          ? <>It goes to <b>{store}</b> by email now, in the same thread, with your signature{attach ? " and the line sheet PDF attached" : ""}.</>
          : <>It goes to <b>{store}</b> on WhatsApp, first in the WhatsApp queue. {attach ? "Duet will ask you to attach the line sheet in their chat, then adds this text as the caption and sends it." : "Duet (or you) sends it from WhatsApp and marks it sent."}</>} />
    </div>
  );
}
