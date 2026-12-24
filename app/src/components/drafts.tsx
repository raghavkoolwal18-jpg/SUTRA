import { useEffect, useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, ExternalLink, Paperclip, Pencil, Send, Undo2 } from "lucide-react";
import { api } from "../lib/api";
import { CHANNEL_LABEL, errorText } from "../lib/format";
import { Badge, Button, ChannelIcon, Confirm, cx, Notice, useToast } from "./ui";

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

const small = "-my-2 ml-auto inline-flex min-h-10 items-center gap-1 rounded-lg px-1 text-[13px] font-medium text-maroon hover:underline";
const linkBtn = "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm font-medium transition duration-150 active:scale-[0.98] lg:h-10";

/** A drafted answer the owner can edit, then approve (nothing goes without his tap) or skip. */
export function DraftEditor({ d, store, phone, onDone, onDirty }: {
  d: DraftLite; store: string; phone?: string | null; onDone: () => void;
  /** Told when this draft has edits that are not saved yet, and when they are gone. */
  onDirty?: (draftId: string, dirty: boolean) => void;
}) {
  const toast = useToast();
  const id = useId();
  const [body, setBody] = useState(d.body);
  const [subject, setSubject] = useState(d.subject ?? "");
  const [ask, setAsk] = useState(false);
  const [handLink, setHandLink] = useState<string | null>(null);
  const undo = () => { setBody(d.body); setSubject(d.subject ?? ""); };
  useEffect(() => { setBody(d.body); setSubject(d.subject ?? ""); }, [d.id, d.body, d.subject]);
  useEffect(() => setHandLink(null), [d.id]);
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
  const edited = body !== d.body || subject !== (d.subject ?? "");
  const dirty = edited || attach !== !!d.attach_line_sheet || toggle.isPending;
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
  const nudge = d.kind === "nudge";
  const email = d.channel === "email";
  const what = nudge ? "Nudge" : "Answer";
  const who = d.by === "agent" ? "Written by Duet" : d.by === "auto" ? `Ready-made ${what.toLowerCase()}` : d.by === "ai" ? (nudge ? "Automatic nudge" : "Written by the backup AI") : `Your ${what.toLowerCase()}`;
  const byHand = (approved || !!handLink) && d.channel === "whatsapp";
  return (
    <div className="space-y-3">
      {d.status === "failed" && <Notice tone="bad" title="This was not sent">{(d.error || "Something went wrong").replace(/[.\s]+$/, "")}. Check it and send again.</Notice>}
      <div className="ml-auto w-full max-w-[42rem] sm:w-[94%]">
        <div className="mb-1.5 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-muted">
          <ChannelIcon channel={d.channel} className="size-3.5" />
          <span>{who} · {email ? "same email thread" : CHANNEL_LABEL[d.channel] ?? d.channel}</span>
          {approved && <Badge tone="ok"><Check className="size-3" />Approved</Badge>}
          {edited ? <button type="button" onClick={undo} className={small}><Undo2 className="size-3.5" />Undo<span className="hidden sm:inline"> my changes</span></button>
            : !approved && <button type="button" onClick={() => document.getElementById(`${id}t`)?.focus()} className={small}><Pencil className="size-3.5" />Edit</button>}
        </div>
        <div className="rounded-2xl rounded-br-md border border-maroon/20 bg-maroon-soft transition focus-within:border-maroon focus-within:ring-3 focus-within:ring-maroon/15">
          {email && (
            <div className="flex border-b border-maroon/15">
              <label htmlFor={`${id}s`} className="shrink-0 pl-4 pt-3 text-[13px] leading-[26px] text-muted lg:leading-[23px]">Subject</label>
              <GrowText id={`${id}s`} readOnly={approved} label="Subject" value={subject} onChange={(v) => setSubject(v.replace(/\s*\n\s*/g, " "))} className="min-w-0 flex-1 font-medium" pad="pl-2 pr-4" />
            </div>
          )}
          <GrowText id={`${id}t`} readOnly={approved} label={`${what} to ${store}`} value={body} onChange={setBody} className="min-h-14" />
          {d.channel !== "instagram" && (
            <label className={cx("flex min-h-11 items-center gap-2.5 border-t border-maroon/15 px-4 py-2 text-[13px]", approved ? "opacity-70" : "cursor-pointer")}>
              <input type="checkbox" className="size-[18px] shrink-0 accent-maroon" checked={attach} disabled={approved || toggle.isPending} onChange={(e) => toggle.mutate(e.target.checked)} />
              <Paperclip className={cx("size-4 shrink-0", attach ? "text-maroon" : "text-muted")} />
              <span className="leading-snug">{email ? "Attach the line sheet PDF" : <>Line sheet PDF{attach && <span className="text-muted">: attach it by hand in the chat, with this text as its caption</span>}</>}</span>
            </label>
          )}
        </div>
        {approved && <p className="mt-2 px-1 text-[13px] text-muted">Not sent yet. It waits to be sent from WhatsApp by Duet or you.</p>}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" className="text-muted" onClick={() => skip.mutate()} loading={skip.isPending}>Skip</Button>
          {approved && d.channel === "whatsapp" && d.message_id && <Button onClick={() => markSent.mutate()} loading={markSent.isPending}><Check className="size-4" />I sent it</Button>}
          {byHand && link && <a className={cx(linkBtn, "order-first w-full bg-maroon text-white shadow-card hover:bg-maroon-dark sm:order-none sm:w-auto")} href={link} target="_blank" rel="noreferrer"><ExternalLink className="size-4" />Open WhatsApp</a>}
          {!approved && !handLink && <Button variant="primary" className="flex-1 sm:min-w-44 sm:flex-none" onClick={() => setAsk(true)} disabled={!body.trim()}><Send className="size-4" />{nudge ? "Send nudge" : "Send reply"}</Button>}
        </div>
      </div>
      <Confirm open={ask} onClose={() => setAsk(false)} title={nudge ? "Send this nudge?" : "Send this reply?"} confirmLabel={d.channel === "whatsapp" ? "Yes, approve" : "Yes, send now"} loading={send.isPending} onConfirm={() => send.mutate()}
        body={email
          ? <>It goes to <b>{store}</b> by email now, in the same thread, with your signature{attach ? " and the line sheet PDF attached" : ""}.</>
          : d.channel === "instagram" ? <>It goes to <b>{store}</b> on Instagram now.</>
          : <>It goes to <b>{store}</b> on WhatsApp, first in the WhatsApp queue. {attach ? "Duet will ask you to attach the line sheet in their chat, then adds this text as the caption and sends it." : "Duet (or you) sends it from WhatsApp and marks it sent."}</>} />
    </div>
  );
}

/** A text box as tall as its text. The hidden copy behind it sets the height, so it is also right when it was drawn hidden. */
function GrowText({ id, readOnly, value, onChange, label, className, pad = "px-4" }: { className?: string; pad?: string; id: string; readOnly: boolean; value: string; onChange: (v: string) => void; label: string }) {
  const same = cx(pad, "col-start-1 row-start-1 min-w-0 py-3 text-base leading-relaxed lg:text-sm lg:leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]");
  return (
    <div className={cx("grid grid-cols-[minmax(0,1fr)]", className)}>
      <div aria-hidden="true" className={cx(same, "invisible")}>{`${value} `}</div>
      <textarea id={id} readOnly={readOnly} aria-label={label} rows={1} value={value} onChange={(e) => onChange(e.target.value)} className={cx(same, "h-full w-full resize-none overflow-hidden bg-transparent outline-none")} />
    </div>
  );
}
