// Small parts used by every settings section.
import { type ReactNode, useEffect, useId, useState } from "react";
import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Check, ChevronDown, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { useSaveSetting } from "../../lib/hooks";
import { errorText } from "../../lib/format";
import { Badge, Button, Card, CopyButton, Field, IconButton, Input, Notice, Textarea, cx, useToast } from "../../components/ui";

// deno-lint-ignore no-explicit-any
export type Any = any;

export function useSettingsActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const save = useSaveSetting();
  const put = (key: string, value: unknown, msg = "Saved") =>
    save.mutate({ key, value }, { onSuccess: () => toast.ok(msg), onError: (e) => toast.bad(errorText(e)) });
  const call = useMutation({
    mutationFn: ({ action, params }: { action: string; params?: Record<string, unknown>; ok?: string }) => api(action, params ?? {}),
    onSuccess: (_r, v) => { if (v.ok) toast.ok(v.ok); qc.invalidateQueries({ queryKey: ["status"] }); qc.invalidateQueries({ queryKey: ["senders"] }); qc.invalidateQueries({ queryKey: ["domains"] }); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return { put, call, toast, qc };
}

/** A whole number inside a range. */
export const whole = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));

/** One settings section: a heading, one short line, and the long explanation behind a tap. */
export function Section({ title, sub, more, right, children }: { title: string; sub?: ReactNode; more?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-3">
          <h2 className="hidden text-xl font-semibold tracking-tight lg:block">{title}</h2>
          {right}
        </div>
        {sub && <p className={cx("max-w-prose text-sm leading-relaxed text-muted lg:mt-1", !!right && "mt-1.5")}>{sub}</p>}
        {more && <More title="How this works" className="mt-1"><div className="max-w-prose text-sm leading-relaxed text-ink/80">{more}</div></More>}
      </div>
      {children}
    </div>
  );
}

/** A named group of settings in one card. */
export function Group({ title, sub, right, children, className, plain }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; plain?: boolean }) {
  return (
    <section>
      {(title || right) && (
        <div className="mb-2 flex items-end justify-between gap-3 px-1">
          <div className="min-w-0">{title && <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>}{sub && <p className="mt-0.5 text-[13px] leading-snug text-muted">{sub}</p>}</div>
          {right}
        </div>
      )}
      {plain ? children : <Card className={cx("px-4 sm:px-5", className)}>{children}</Card>}
    </section>
  );
}

/** Rare or long things, closed by default, for use inside a card or under a heading. */
export function More({ title, children, className }: { title: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex min-h-10 items-center gap-1.5 text-left text-[13px] font-medium text-maroon">
        {title}<ChevronDown className={cx("size-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="pb-2 pt-1 animate-fade">{children}</div>}
    </div>
  );
}

function useDraft(value: string | number | null | undefined) {
  const initial = value === null || value === undefined ? "" : String(value);
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  return { v, setV, changed: v !== initial, undo: () => setV(initial) };
}

export function TextSetting({ label, hint, value, onSave, type = "text", area, placeholder, rows = 4 }: {
  label: ReactNode; hint?: ReactNode; value: string | number | null | undefined; onSave: (v: string) => void; type?: string; area?: boolean; placeholder?: string; rows?: number;
}) {
  const { v, setV, changed, undo } = useDraft(value);
  return (
    <div>
      <Field label={label} hint={hint}>
        {area
          ? <Textarea rows={rows} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} />
          : <Input type={type} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && changed) onSave(v); }} />}
      </Field>
      {changed && <SaveUndo onSave={() => onSave(v)} onUndo={undo} />}
    </div>
  );
}

function SaveUndo({ onSave, onUndo, className }: { onSave: () => void; onUndo: () => void; className?: string }) {
  return <div className={cx("mt-2 flex gap-2 animate-fade", className)}><Button size="sm" variant="primary" onClick={onSave}>Save</Button><Button size="sm" variant="ghost" onClick={onUndo}>Undo</Button></div>;
}

/** A number or a time as one row: the words on the left, a small box on the right. */
export function RowSetting({ label, hint, value, onSave, type = "number", unit, min, max }: {
  label: string; hint?: ReactNode; value: string | number | null | undefined; onSave: (v: string) => void; type?: "number" | "time"; unit?: string; min?: number; max?: number;
}) {
  const { v, setV, changed, undo } = useDraft(value);
  const id = useId();
  return (
    <div className="py-3">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="block text-sm">{label}</label>
          {hint && <p id={`${id}h`} className="mt-0.5 text-xs leading-snug text-muted">{hint}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={type === "time" ? "w-36" : "w-20"}><Input id={id} aria-describedby={hint ? `${id}h` : undefined} type={type} inputMode={type === "number" ? "numeric" : undefined} min={min} max={max} value={v}
            className="text-right tabular-nums"
            onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && changed) onSave(v); }} /></span>
          {unit && <span className="w-9 text-[13px] text-muted">{unit}</span>}
        </div>
      </div>
      {changed && <SaveUndo onSave={() => onSave(v)} onUndo={undo} className="justify-end" />}
    </div>
  );
}

export function SecretField({ st, name, label, hint }: { st: Any; name: string; label: string; hint?: ReactNode }) {
  const { call } = useSettingsActions();
  const [v, setV] = useState("");
  const saved = st.secrets.includes(name);
  const env = st.env_secrets.includes(name);
  return (
    <div>
    <div className="flex items-end gap-2">
      <Field className="min-w-0 flex-1" label={<span className="flex flex-wrap items-center gap-1.5">{label}{saved ? <Badge tone="ok"><Check className="size-3" />saved</Badge> : env ? <Badge tone="ok">set on the server</Badge> : <Badge>not set</Badge>}</span>}>
        <Input type="password" autoComplete="off" spellCheck={false} placeholder={saved ? "Saved. Paste to replace" : "Paste it here"} value={v} onChange={(e) => setV(e.target.value)} />
      </Field>
      {(v.trim() || !saved) && <Button disabled={!v.trim()} loading={call.isPending && call.variables?.params?.name === name && !!call.variables?.params?.value}
        onClick={() => call.mutate({ action: "set_secret", params: { name, value: v.trim() }, ok: `${label} saved` }, { onSuccess: () => setV("") })}>Save</Button>}
      {saved && !v.trim() && <IconButton label={`Remove ${label}`} className="hover:text-bad" disabled={call.isPending} onClick={() => call.mutate({ action: "set_secret", params: { name, value: "" }, ok: `${label} removed` })}><Trash2 className="size-4" /></IconButton>}
    </div>
    {hint && <p className="mt-1.5 text-xs leading-relaxed text-muted">{hint}</p>}
    </div>
  );
}

/** Something to copy into another website. */
export function CopyField({ label, text }: { label: ReactNode; text: string }) {
  return (
    <div className="flex items-end gap-2">
      <Field label={label} className="min-w-0 flex-1"><Input readOnly value={text} onFocus={(e) => e.target.select()} /></Field>
      <CopyButton text={text} size="md" />
    </div>
  );
}

/** Says when a list could not be loaded, with a way to try again. The last list stays on the page. */
export function LoadError({ query }: { query: UseQueryResult<unknown> }) {
  if (!query.isError) return null;
  return <Notice tone="bad" title="Could not load this list" action={<Button size="sm" loading={query.isFetching} onClick={() => void query.refetch()}>Try again</Button>}>{errorText(query.error)}</Notice>;
}
