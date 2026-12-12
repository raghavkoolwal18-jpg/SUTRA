import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useState } from "react";
import { Check, Copy, Loader2, Mail, MessageCircle, X, type LucideProps } from "lucide-react";
import type { Channel } from "../lib/types";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "gold";
export function Button({ variant = "secondary", size = "md", loading, className, children, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md" | "lg"; loading?: boolean }) {
  const v: Record<BtnVariant, string> = {
    primary: "bg-maroon text-white hover:bg-maroon-dark border border-maroon",
    secondary: "bg-paper text-ink border border-line hover:bg-sand/60",
    ghost: "bg-transparent text-ink hover:bg-sand/70 border border-transparent",
    danger: "bg-bad text-white border border-bad hover:opacity-90",
    gold: "bg-gold text-white border border-gold hover:opacity-90",
  };
  const s = { sm: "h-8 px-3 text-sm gap-1.5", md: "h-10 px-4 text-sm gap-2", lg: "h-12 px-5 text-base gap-2" }[size];
  return (
    <button {...rest} disabled={rest.disabled || loading}
      className={cx("inline-flex items-center justify-center rounded-xl font-medium transition disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap", v[variant], s, className)}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={cx("bg-paper border border-line rounded-2xl", className)}>{children}</div>;
}

export function CardHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-2">
      <div className="min-w-0">
        <h3 className="font-semibold text-[15px] leading-tight">{title}</h3>
        {sub && <p className="text-xs text-muted mt-0.5">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

type Tone = "neutral" | "maroon" | "gold" | "ok" | "warn" | "bad";
export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  const t: Record<Tone, string> = {
    neutral: "bg-sand text-ink/80",
    maroon: "bg-maroon-soft text-maroon",
    gold: "bg-gold-soft text-[#7d5a1d]",
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    bad: "bg-bad-soft text-bad",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", t[tone], className)}>{children}</span>;
}

export const inputCls = "w-full rounded-xl border border-line bg-paper px-3 py-2 outline-none focus:border-maroon focus:ring-2 focus:ring-maroon/15 placeholder:text-muted/70";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, "h-10", props.className)} />;
}
export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(inputCls, "min-h-24 leading-relaxed", props.className)} />;
}
export function Select({ options, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  return (
    <select {...props} className={cx(inputCls, "h-10 pr-8", props.className)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/**
 * A caption above one input. Use `group` when the content is a set of buttons: a <label>
 * would pass a tap on its caption to the first button inside it.
 */
export function Field({ label, hint, children, className, group }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string; group?: boolean }) {
  const id = useId();
  const caption = <span id={id} className="block text-xs font-medium text-muted mb-1">{label}</span>;
  const note = hint && <span className="block text-[11px] text-muted mt-1 leading-snug">{hint}</span>;
  if (group) return <div role="group" aria-labelledby={id} className={cx("block", className)}>{caption}{children}{note}</div>;
  return <label className={cx("block", className)}>{caption}{children}{note}</label>;
}

export function Toggle({ checked, onChange, label, sub, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; sub?: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 py-2 text-left disabled:opacity-50">
      {(label || sub) && (
        <span className="min-w-0">
          {label && <span className="block text-sm">{label}</span>}
          {sub && <span className="block text-xs text-muted leading-snug">{sub}</span>}
        </span>
      )}
      <span className={cx("relative inline-flex h-6 w-11 shrink-0 rounded-full transition", checked ? "bg-maroon" : "bg-line")}>
        <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow transition", checked ? "left-[22px]" : "left-0.5")} />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; className?: string }) {
  return (
    <div className={cx("flex gap-1 overflow-x-auto scroll-thin rounded-xl bg-sand/70 p-1", className)}>
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)} aria-pressed={value === o.value}
          className={cx("flex-1 min-w-fit rounded-lg px-2.5 py-1.5 text-sm font-medium transition whitespace-nowrap sm:px-3", value === o.value ? "bg-paper shadow-sm text-maroon" : "text-ink/70 hover:text-ink")}>
          {o.label}
          {o.count !== undefined && o.count > 0 && <span className="ml-1.5 rounded-full bg-maroon px-1.5 text-[10px] text-white">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Sheet({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-ink/40" onClick={onClose} />
      <div className={cx("relative flex h-full w-full flex-col bg-ivory shadow-2xl safe-top", wide ? "lg:max-w-3xl" : "lg:max-w-xl")}>
        <div className="flex items-center gap-2 border-b border-line bg-paper px-3 py-2.5">
          <button onClick={onClose} className="rounded-lg p-2 hover:bg-sand" aria-label="Close"><X className="size-5" /></button>
          <div className="min-w-0 flex-1 font-semibold truncate">{title}</div>
        </div>
        <div className="flex-1 overflow-y-auto scroll-thin">{children}</div>
        {footer && <div className="border-t border-line bg-paper p-3 safe-bottom">{footer}</div>}
      </div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-ink/40" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-t-2xl sm:rounded-2xl bg-paper shadow-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h3 className="font-semibold">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 hover:bg-sand" aria-label="Close"><X className="size-5" /></button>
        </div>
        <div className="px-4 pb-4 overflow-y-auto scroll-thin">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line p-3 safe-bottom">{footer}</div>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, sub, action }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon && <div className="mb-3 text-gold">{icon}</div>}
      <div className="font-medium">{title}</div>
      {sub && <div className="mt-1 max-w-sm text-sm text-muted">{sub}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx("size-5 animate-spin text-maroon", className)} />;
}

export function Loading() {
  return <div className="flex justify-center py-16"><Spinner /></div>;
}

/** A meter: the fill is the accent, the track a lighter step of the same hue. */
export function Progress({ value, max, tone = "maroon", label }: { value: number; max: number; tone?: "maroon" | "gold" | "ok" | "bad"; label?: string }) {
  const p = max > 0 ? Math.min(100, (100 * value) / max) : 0;
  const c = { maroon: "bg-maroon", gold: "bg-gold", ok: "bg-ok", bad: "bg-bad" }[tone];
  const track = { maroon: "bg-maroon-soft", gold: "bg-gold-soft", ok: "bg-ok-soft", bad: "bg-bad-soft" }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className={cx("h-2 w-full overflow-hidden rounded-full", track)}>
      <div className={cx("h-full rounded-full transition-all", c)} style={{ width: `${p}%` }} />
    </div>
  );
}

export function Stat({ label, value, sub, onClick }: { label: ReactNode; value: ReactNode; sub?: ReactNode; onClick?: () => void }) {
  return (
    <Card className={cx("p-4", onClick && "cursor-pointer hover:border-maroon/40")} onClick={onClick}>
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-[28px] font-semibold leading-none tracking-tight text-ink">{value}</div>
      {sub && <div className="mt-1.5 text-xs text-muted">{sub}</div>}
    </Card>
  );
}

/** Instagram glyph drawn in the same 24px outline style as the other icons. */
export function Instagram({ className, ...rest }: LucideProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      className={cx("lucide", className)} aria-hidden="true" {...(rest as React.SVGProps<SVGSVGElement>)}>
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
    </svg>
  );
}

export function ChannelIcon({ channel, className }: { channel: Channel | "social" | string; className?: string }) {
  const c = cx("size-4 shrink-0", className);
  if (channel === "email") return <Mail className={cx(c, "text-maroon")} />;
  if (channel === "whatsapp") return <MessageCircle className={cx(c, "text-ok")} />;
  if (channel === "instagram") return <Instagram className={cx(c, "text-[#c13584]")} />;
  return <MessageCircle className={cx(c, "text-gold")} />;
}

export function CopyButton({ text, label = "Copy", size = "sm" }: { text: string; label?: string; size?: "sm" | "md" }) {
  const [done, setDone] = useState(false);
  return (
    <Button size={size} onClick={async () => {
      await navigator.clipboard.writeText(text).catch(() => {});
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    }}>
      {done ? <Check className="size-4 text-ok" /> : <Copy className="size-4" />}
      {done ? "Copied" : label}
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

interface ToastItem { id: number; text: string; tone: "ok" | "bad" | "info" }
const ToastCtx = createContext<{ show: (text: string, tone?: ToastItem["tone"]) => void }>({ show: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const show = useCallback((text: string, tone: ToastItem["tone"] = "ok") => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === "bad" ? 6000 : 3000);
  }, []);
  return (
    <ToastCtx.Provider value={{ show }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[100] flex flex-col items-center gap-2 px-3 safe-top">
        {items.map((t) => (
          <div key={t.id} className={cx("pointer-events-auto max-w-md rounded-xl px-4 py-2.5 text-sm shadow-lg whitespace-pre-line",
            t.tone === "bad" ? "bg-bad text-white" : t.tone === "info" ? "bg-ink text-white" : "bg-ok text-white")}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const { show } = useContext(ToastCtx);
  return {
    ok: (t: string) => show(t, "ok"),
    bad: (t: string) => show(t, "bad"),
    info: (t: string) => show(t, "info"),
  };
}

export function Confirm({ open, title, body, confirmLabel = "Confirm", danger, loading, onConfirm, onClose }: {
  open: boolean; title: string; body: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>{confirmLabel}</Button></>}>
      <div className="text-sm text-ink/80 leading-relaxed">{body}</div>
    </Modal>
  );
}
