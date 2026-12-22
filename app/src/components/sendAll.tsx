import { useState } from "react";
import { CheckCircle2, Paperclip, Send } from "lucide-react";
import { api } from "../lib/api";
import { CHANNEL_LABEL, errorText, flag } from "../lib/format";
import type { DraftLite } from "./drafts";
import { Button, ChannelIcon, Confirm, Modal, Progress, useToast } from "./ui";

export interface SendAllItem { store: string; country: string | null; receivedAt: string; draft: DraftLite }
interface Run { total: number; done: number; sent: number; queued: number; failed: { store: string; error: string }[]; current: string | null }

const answers = (n: number) => `${n} answer${n === 1 ? "" : "s"}`;

/** True when the owner read exactly this draft, and the store hasn't written again since. */
function unchanged(a: SendAllItem, b: SendAllItem | undefined): boolean {
  return !!b && a.receivedAt === b.receivedAt && a.draft.channel === b.draft.channel && a.draft.body === b.draft.body
    && (a.draft.subject ?? "") === (b.draft.subject ?? "") && !!a.draft.attach_line_sheet === !!b.draft.attach_line_sheet;
}

function resultText(r: Run): string {
  return [
    r.sent > 0 && `${answers(r.sent)} sent.`,
    r.queued > 0 && `${r.queued} WhatsApp answer${r.queued === 1 ? " is" : "s are"} approved but not sent yet: ${r.queued === 1 ? "it is" : "they are"} first in the WhatsApp queue, to be sent by hand.`,
    r.failed.length > 0 && `${r.failed.length} not sent.`,
  ].filter(Boolean).join(" ");
}

/** Approve every waiting answer in one go. Nothing is sent before the owner has seen the full list and said yes. */
export function SendAll({ items, loadReady, hasUnsaved, onDone }: {
  items: SendAllItem[];
  /** The waiting answers as they are now on the server. */
  loadReady: () => Promise<SendAllItem[]>;
  hasUnsaved: boolean;
  onDone: () => void;
}) {
  const toast = useToast();
  // The list is fixed when the dialog opens: the page behind it keeps refreshing.
  const [list, setList] = useState<SendAllItem[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const running = !!run && run.done < run.total;

  const start = async (confirmed: SendAllItem[]) => {
    setChecking(true);
    let fresh: Map<string, SendAllItem>;
    try {
      fresh = new Map((await loadReady()).map((x) => [x.draft.id, x]));
    } catch (e) {
      toast.bad(`Nothing was sent. ${errorText(e)}`);
      return;
    } finally {
      setChecking(false);
    }
    let r: Run = { total: confirmed.length, done: 0, sent: 0, queued: 0, failed: [], current: null };
    setList(null);
    for (const x of confirmed) {
      setRun({ ...r, current: x.store });
      try {
        if (!unchanged(x, fresh.get(x.draft.id))) throw new Error("Something changed since you opened the list. Check it again below.");
        const res = await api<{ queued_for_hand?: boolean }>("send_draft", { draft_id: x.draft.id, body: x.draft.body, subject: x.draft.subject || undefined });
        r = res.queued_for_hand ? { ...r, queued: r.queued + 1 } : { ...r, sent: r.sent + 1 };
      } catch (e) {
        r = { ...r, failed: [...r.failed, { store: x.store, error: errorText(e) }] };
      }
      r = { ...r, done: r.done + 1 };
    }
    setRun(r);
    // Also a message on top, in case the owner moved to another page meanwhile.
    (r.failed.length ? toast.bad : toast.ok)(resultText(r));
    onDone();
  };

  const wa = list?.filter((x) => x.draft.channel === "whatsapp").length ?? 0;
  const now = (list?.length ?? 0) - wa;
  return (
    <>
      {items.length >= 2 && (
        <div>
          <Button variant="primary" size="lg" className="w-full" disabled={hasUnsaved || !!run} onClick={() => setList(items)}><Send className="size-4" />Send all {items.length} answers</Button>
          <p className="mt-1 text-center text-xs text-muted">{hasUnsaved ? "You changed an answer below. Send or undo that one first." : "You see every message before anything goes."}</p>
        </div>
      )}
      <Confirm open={!!list} title={`Send these ${answers(list?.length ?? 0)}?`} confirmLabel={`Yes, send all ${list?.length ?? 0}`} loading={checking}
        onClose={() => { if (!checking) setList(null); }} onConfirm={() => { if (list && !checking) void start(list); }}
        body={(
          <div className="space-y-3">
            <p>
              {now > 0 && <>{now} go{now === 1 ? "es" : ""} out now. </>}
              {wa > 0 && <>{wa} WhatsApp answer{wa === 1 ? " goes" : "s go"} to the top of the WhatsApp queue, for Duet or you to send by hand.</>}
            </p>
            {list?.map((x) => (
              <div key={x.draft.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-ink">{x.store} {flag(x.country)}</span>
                  <span className="inline-flex items-center gap-1 text-xs text-muted"><ChannelIcon channel={x.draft.channel} className="size-3.5" />{CHANNEL_LABEL[x.draft.channel] ?? x.draft.channel}</span>
                </div>
                {x.draft.channel !== "instagram" && (
                  <div className="mt-1 flex items-center gap-1 text-xs text-muted"><Paperclip className="size-3.5" />
                    {!x.draft.attach_line_sheet ? "No line sheet PDF" : x.draft.channel === "whatsapp" ? "Line sheet PDF: to be attached by hand in the chat" : "Line sheet PDF attached"}
                  </div>
                )}
                {x.draft.channel === "email" && x.draft.subject && <div className="mt-2 font-medium text-ink">{x.draft.subject}</div>}
                <div className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-sand/50 p-3 text-ink">{x.draft.body}</div>
              </div>
            ))}
          </div>
        )} />
      <Modal open={!!run} onClose={() => { if (!running) setRun(null); }} title={running ? "Sending…" : "Done"}
        footer={!running && <Button variant="primary" onClick={() => setRun(null)}>Close</Button>}>
        {run && (
          <div className="space-y-3 text-sm" role="status">
            <Progress value={run.done} max={run.total} label="Answers handled" />
            {running
              ? <p>{run.done + 1} of {run.total}: {run.current}. Keep the app open.</p>
              : <p className="flex gap-2">{run.failed.length === 0 && <CheckCircle2 className="size-5 shrink-0 text-ok" />}<span>{resultText(run)}</span></p>}
            {run.failed.length > 0 && (
              <ul className="space-y-1.5">
                {run.failed.map((f, i) => <li key={i} className="rounded-xl bg-bad-soft/60 p-2.5"><b>{f.store}:</b> {f.error}</li>)}
              </ul>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
