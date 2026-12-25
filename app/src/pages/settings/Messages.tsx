// Messages: email details, quick replies, email checking, do-not-contact list.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, MessageSquareText, Plus, Search, Trash2, UserX } from "lucide-react";
import { q, supabase } from "../../lib/supabase";
import { errorText, num } from "../../lib/format";
import { Badge, Button, Card, Empty, Field, IconButton, Input, Select, SkeletonList, Textarea, Toggle, cx } from "../../components/ui";
import { Group, LoadError, SecretField, Section, TextSetting, type Any, useSettingsActions } from "./shared";

export function Content({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const s = st.settings;
  return (
    <Section title="Email details" sub="Added to every cold email. A real address and an easy opt-out keep you legal and out of spam.">
      <Group title="In the email" className="space-y-4 py-4">
        <TextSetting label="Your name (signs the emails)" value={s.owner_name} onSave={(v) => put("owner_name", v.trim())} />
        <TextSetting label="Footer" area rows={4} value={s.footer_text} onSave={(v) => put("footer_text", v)} />
        <TextSetting label="Line sheet PDF (Google Drive link)" value={s.wholesale_link} onSave={(v) => put("wholesale_link", v.trim())} placeholder="https://…" hint="The app takes the PDF from here and attaches it. The link itself is never sent to a store." />
      </Group>
      <Group title="Behind the scenes" className="divide-y divide-line">
        <div className="py-4"><TextSetting label="One-click unsubscribe address" value={s.unsubscribe_mailto} onSave={(v) => put("unsubscribe_mailto", v.trim())} placeholder="mailto:optout@sutrajewels.in?subject=unsubscribe" hint="Mail apps show an unsubscribe button with it. Must start with mailto:" /></div>
        <div className="py-1"><Toggle checked={!!s.email_capture_unknown} onChange={(v) => put("email_capture_unknown", v)} label="Save emails from unknown senders as new leads" sub="Off: mail from addresses that aren't leads is ignored." /></div>
      </Group>
    </Section>
  );
}

type Template = { id: string; label: string; body: string };
const Code = ({ children }: { children: string }) => <code className="rounded bg-sand px-1 text-[13px]">{children}</code>;

export function QuickReplies({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const [fresh, setFresh] = useState<string | null>(null);
  const list = (st.settings.reply_templates ?? []) as Template[];
  const save = (next: Template[], msg = "Saved") => put("reply_templates", next, msg);
  const add = () => {
    const id = crypto.randomUUID().slice(0, 8);
    setFresh(id);
    save([...list, { id, label: "New reply", body: "Hi {first_name}, " }], "Added");
  };
  return (
    <Section title="Quick replies" sub="Ready answers. One tap fills the reply box in the Inbox."
      more={<>Useful when Duet and the backup are both off. <Code>{"{first_name}"}</Code>, <Code>{"{store}"}</Code> and <Code>{"{city}"}</Code> are filled in for you.</>}>
      {list.length === 0
        ? <Card><Empty icon={<MessageSquareText className="size-6" />} title="No quick replies yet" sub="Save the answers you type most often." action={<Button variant="primary" onClick={add}><Plus className="size-4" />Add a quick reply</Button>} /></Card>
        : <>
          <Card className="divide-y divide-line">
            {list.map((t, i) => (
              <TemplateRow key={t.id} t={t} startOpen={t.id === fresh}
                onSave={(nt) => save(list.map((x, j) => (j === i ? nt : x)))}
                onDelete={() => save(list.filter((_, j) => j !== i), "Removed")} />
            ))}
          </Card>
          <Button className="w-full sm:w-auto" onClick={add}><Plus className="size-4" />Add a quick reply</Button>
        </>}
    </Section>
  );
}

function TemplateRow({ t, startOpen, onSave, onDelete }: { t: Template; startOpen: boolean; onSave: (t: Template) => void; onDelete: () => void }) {
  const [open, setOpen] = useState(startOpen);
  const [label, setLabel] = useState(t.label);
  const [body, setBody] = useState(t.body);
  useEffect(() => { setLabel(t.label); setBody(t.body); }, [t.label, t.body]);
  const changed = label !== t.label || body !== t.body;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left sm:px-5">
        <span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-[15px] font-medium">{t.label}{changed && !open && <Badge tone="warn">Not saved</Badge>}</span>
          {!open && <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted">{t.body}</span>}</span>
        <ChevronDown className={cx("size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4 animate-fade sm:px-5">
          <Field label="Name"><Input value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
          <Field label="Text"><Textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" disabled={!changed || !label.trim() || !body.trim()} onClick={() => onSave({ ...t, label: label.trim(), body: body.trim() })}>Save</Button>
            {changed && <Button size="sm" variant="ghost" onClick={() => { setLabel(t.label); setBody(t.body); }}>Undo</Button>}
            <Button size="sm" variant="ghost" className="ml-auto text-bad!" onClick={onDelete}><Trash2 className="size-3.5" />Remove</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Verifier({ st }: { st: Any }) {
  const { call } = useSettingsActions();
  return (
    <Section title="Email checking" sub="Every address is checked before its first email. Bad ones are never sent to."
      more="The free built-in check looks at the address shape, throwaway domains and the domain's mail servers. It runs when no key is saved. Catch-all addresses can't be fully checked, so they are limited. A MillionVerifier key is optional: it also spots dead mailboxes on a live domain.">
      <Group className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
        <p className="flex-1 text-sm">New addresses are checked by themselves in the background.</p>
        <Button size="sm" loading={call.isPending && call.variables?.action === "verify_now"} onClick={() => call.mutate({ action: "verify_now", ok: "Checked the waiting addresses" })}>Check waiting addresses now</Button>
      </Group>
      <Group title="Stronger check" sub="Optional, paid. The free check works without it." className="py-4"><SecretField st={st} name="millionverifier_api_key" label="MillionVerifier API key" /></Group>
    </Section>
  );
}

const KIND: Record<string, string> = { email: "Email", domain: "Domain", phone: "Phone", instagram: "Instagram" };
export const useDnc = () => useQuery({ queryKey: ["dnc"], queryFn: () => q<{ id: string; kind: string; value: string; reason: string | null; created_at: string }[]>(supabase.from("dnc_list").select("*").order("created_at", { ascending: false }).limit(300)) });

export function Dnc() {
  const { toast, qc } = useSettingsActions();
  const list = useDnc();
  const [kind, setKind] = useState("email");
  const [value, setValue] = useState("");
  const [find, setFind] = useState("");
  const add = useMutation({
    mutationFn: () => q(supabase.from("dnc_list").insert({ kind, value: value.trim(), reason: "Added by owner" })),
    onSuccess: () => { setValue(""); qc.invalidateQueries({ queryKey: ["dnc"] }); toast.ok("Added: they won't be contacted"); },
    onError: (e) => toast.bad(errorText(e).includes("duplicate") ? "Already on the list" : errorText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => q(supabase.from("dnc_list").delete().eq("id", id)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["dnc"] }); toast.ok("Removed from the list"); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const all = list.data ?? [];
  const shown = all.filter((d) => `${d.value} ${d.reason ?? ""}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <Section title="Do not contact" sub="These people are never contacted, on any channel."
      more="Anyone who says no, unsubscribes or bounces lands here automatically. Matching leads and stores are never contacted.">
      <Group title="Add someone" className="py-4">
        <div className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[9rem_1fr_auto]">
          <Select aria-label="Type" className="col-span-2 sm:col-span-1" value={kind} onChange={(e) => setKind(e.target.value)} options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} />
          <Input aria-label={`${KIND[kind]} to block`} autoCapitalize="none" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && value.trim() && !add.isPending) add.mutate(); }} placeholder={kind === "domain" ? "example.com" : kind === "phone" ? "+91…" : kind === "instagram" ? "handle" : "name@store.com"} />
          <Button disabled={!value.trim()} loading={add.isPending} onClick={() => add.mutate()}><Plus className="size-4" />Add</Button>
        </div>
      </Group>
      <LoadError query={list} />
      {list.isLoading ? <Card><SkeletonList rows={3} /></Card> : list.data && (
        <Group title={all.length ? `On the list (${num(all.length)}${all.length === 300 ? ", newest" : ""})` : "On the list"} plain>
          <Card>
            {all.length > 8 && <div className="relative border-b border-line p-3"><Search className="pointer-events-none absolute left-6 top-1/2 size-4 -translate-y-1/2 text-muted" /><Input className="pl-9!" aria-label="Find on the list" placeholder="Find on the list" value={find} onChange={(e) => setFind(e.target.value)} /></div>}
            {all.length === 0 && <Empty icon={<UserX className="size-6" />} title="Nobody yet" sub="People who say no or unsubscribe are added by themselves." />}
            {all.length > 0 && shown.length === 0 && <p className="p-5 text-sm text-muted">Nobody matches "{find}".</p>}
            <div className="max-h-[28rem] divide-y divide-line overflow-y-auto scroll-thin">
              {shown.map((d) => (
                <div key={d.id} className="flex items-center gap-3 py-2 pl-4 pr-2 sm:pl-5">
                  <span className="min-w-0 flex-1"><span className="block break-all text-sm font-medium">{d.value}</span><span className="block text-xs text-muted">{KIND[d.kind] ?? d.kind}{d.reason ? `. ${d.reason}` : ""}</span></span>
                  <IconButton label={`Remove ${d.value}`} className="hover:text-bad" disabled={remove.isPending} onClick={() => remove.mutate(d.id)}><Trash2 className="size-4" /></IconButton>
                </div>
              ))}
            </div>
          </Card>
        </Group>
      )}
    </Section>
  );
}
