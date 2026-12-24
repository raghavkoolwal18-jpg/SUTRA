import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, CheckCircle2, ChevronDown, ChevronRight, Copy, Info, Loader2, Mail, MessageCircle, OctagonAlert, X, type LucideProps } from "lucide-react";
import type { Channel } from "../lib/types";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "gold";
export function Button({ variant = "secondary", size = "md", loading, className, children, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md" | "lg"; loading?: boolean }) {
  const v: Record<BtnVariant, string> = {
    primary: "bg-maroon text-white hover:bg-maroon-dark border border-transparent shadow-card",
    secondary: "bg-paper text-ink border border-line shadow-card hover:border-muted/50 hover:bg-sand/50",
    ghost: "bg-transparent text-ink hover:bg-sand/70 border border-transparent",
    danger: "bg-bad text-white border border-bad hover:opacity-90",
    gold: "bg-gold text-white border border-gold hover:opacity-90",
  };
  const s = { sm: "h-9 px-3 text-[13px] gap-1.5 lg:h-8", md: "h-11 px-4 text-sm gap-2 lg:h-10", lg: "h-12 px-5 text-base gap-2" }[size];
  return (
    <button {...rest} disabled={rest.disabled || loading}
      className={cx("inline-flex items-center justify-center rounded-xl font-medium transition duration-150 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap", v[variant], s, className)}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={cx("bg-paper border border-line rounded-2xl shadow-card", className)}>{children}</div>;
}

export function CardHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 sm:px-5 sm:pt-5">
      <div className="min-w-0">
        <h3 className="font-semibold text-[15px] leading-tight tracking-tight">{title}</h3>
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
    gold: "bg-gold-soft text-gold",
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    bad: "bg-bad-soft text-bad",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", t[tone], className)}>{children}</span>;
}

export const inputCls = "w-full rounded-xl border border-line bg-paper px-3 py-2 outline-none focus:border-maroon transition focus:ring-3 focus:ring-maroon/15 placeholder:text-muted/70";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, "h-11 lg:h-10", props.className)} />;
}
export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(inputCls, "min-h-24 leading-relaxed", props.className)} />;
}
export function Select({ options, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  return (
    <select {...props} className={cx(inputCls, "h-11 pr-8 lg:h-10", props.className)}>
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
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 py-2.5 text-left disabled:opacity-50">
      {(label || sub) && (
        <span className="min-w-0">
          {label && <span className="block text-sm">{label}</span>}
          {sub && <span className="block text-xs text-muted leading-snug">{sub}</span>}
        </span>
      )}
      <span className={cx("relative inline-flex h-6 w-11 shrink-0 rounded-full transition", checked ? "bg-ok" : "bg-muted/40")}>
        <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow transition", checked ? "left-[22px]" : "left-0.5")} />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; className?: string }) {
  return (
    <div className={cx("flex gap-1 overflow-x-auto no-bar rounded-xl bg-sand p-1", className)}>
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)} aria-pressed={value === o.value}
          className={cx("flex-1 min-w-fit rounded-lg px-2.5 py-2 text-sm font-medium transition whitespace-nowrap sm:px-3 lg:py-1.5", value === o.value ? "bg-paper text-ink shadow-card dark:bg-muted/30" : "text-ink/70 hover:text-ink")}>
          {o.label}
          {o.count !== undefined && o.count > 0 && <span className="ml-1.5 inline-block rounded-full bg-maroon px-1.5 text-[10px] leading-4 text-white">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Escape closes, the page behind stays still, focus moves in and goes back when it closes. */
function useDialog(open: boolean, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // Only the dialog on top reacts.
      const all = document.querySelectorAll("[data-dialog]");
      if (all[all.length - 1] !== box.current) return;
      if (e.key === "Escape") { e.stopPropagation(); close.current(); }
      if (e.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled), select, textarea, [tabindex='0']")].filter((x) => x.offsetParent !== null);
      if (!items.length) return;
      const at = document.activeElement;
      if (e.shiftKey && (at === items[0] || at === box.current)) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && at === items[items.length - 1]) { e.preventDefault(); items[0].focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, [open]);
  return box;
}

/** A panel from the right (full screen on a phone). */
export function Sheet({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const box = useDialog(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/50 animate-fade" onClick={onClose} />
      <div ref={box} data-dialog tabIndex={-1} role="dialog" aria-modal="true" className={cx("relative flex h-full w-full flex-col bg-ivory shadow-pop outline-none safe-top animate-slide-in", wide ? "lg:max-w-3xl" : "lg:max-w-xl")}>
        <div className="flex items-center gap-2 border-b border-line bg-paper px-3 py-2.5">
          <IconButton label="Close" onClick={onClose}><X className="size-5" /></IconButton>
          <div className="min-w-0 flex-1 truncate font-semibold tracking-tight">{title}</div>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain scroll-thin">{children}</div>
        {footer && <div className="border-t border-line bg-paper p-3"><div className="safe-bottom">{footer}</div></div>}
      </div>
    </div>,
    document.body,
  );
}

/** A small dialog: from the bottom on a phone, centred on a computer. */
export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const box = useDialog(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/50 animate-fade" onClick={onClose} />
      <div ref={box} data-dialog tabIndex={-1} role="dialog" aria-modal="true" className="relative flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-3xl bg-paper shadow-pop outline-none animate-sheet-up sm:rounded-3xl">
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
          <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
          <IconButton label="Close" onClick={onClose} className="-mr-2"><X className="size-5" /></IconButton>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pb-5 scroll-thin">{children}</div>
        {footer && <div className="border-t border-line px-5 py-3"><div className="flex justify-end gap-2 safe-bottom">{footer}</div></div>}
      </div>
    </div>,
    document.body,
  );
}

/** A square button that holds only an icon. `label` is what a screen reader says and the hover text. */
export function IconButton({ label, className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" {...rest} aria-label={label} title={label} className={cx("inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-ink/70 transition hover:bg-sand hover:text-ink disabled:opacity-40", className)}>{children}</button>;
}

const AVATAR = ["bg-[#7a1f33]", "bg-[#1f5c57]", "bg-[#8a5a12]", "bg-[#3b3f7a]", "bg-[#6d2f6b]", "bg-[#2a6c40]", "bg-[#8c3d22]", "bg-[#2c5a80]"];
/** A store's initials on a jewel colour that is always the same for that store. Optional channel mark in the corner. */
export function StoreAvatar({ name, size = "md", channel }: { name: string | null | undefined; size?: "sm" | "md" | "lg"; channel?: string }) {
  const words = (name ?? "").replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  const text = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
  let h = 0;
  for (const c of name ?? "") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span aria-hidden="true" className="relative inline-flex shrink-0">
      <span className={cx("inline-flex items-center justify-center rounded-full font-semibold tracking-wide text-white", AVATAR[h % AVATAR.length], { sm: "size-8 text-[11px]", md: "size-10 text-[13px]", lg: "size-14 text-lg" }[size])}>{text}</span>
      {channel && <span className="absolute -bottom-0.5 -right-1 flex size-[18px] items-center justify-center rounded-full bg-paper ring-1 ring-line"><ChannelIcon channel={channel} className="size-3" /></span>}
    </span>
  );
}

/** A heading for a group of cards. */
export function SectionTitle({ children, sub, right, className }: { children: ReactNode; sub?: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex flex-wrap items-end justify-between gap-x-4 gap-y-2", className)}>
      <div className="min-w-0"><h2 className="text-lg font-semibold tracking-tight">{children}</h2>{sub && <p className="text-[13px] text-muted">{sub}</p>}</div>
      {right}
    </div>
  );
}

/** A message inside the page: something to know (info), to do (warn), broken (bad) or fine (ok). */
export function Notice({ tone = "info", title, children, action, className }: { tone?: "info" | "warn" | "bad" | "ok"; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const t = {
    info: { box: "bg-sand/60 border-line", icon: <Info className="size-5 text-muted" /> },
    warn: { box: "bg-warn-soft border-warn/25", icon: <AlertTriangle className="size-5 text-warn" /> },
    bad: { box: "bg-bad-soft border-bad/25", icon: <OctagonAlert className="size-5 text-bad" /> },
    ok: { box: "bg-ok-soft border-ok/20", icon: <CheckCircle2 className="size-5 text-ok" /> },
  }[tone];
  return (
    <div className={cx("flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm", t.box, className)}>
      <span className="shrink-0">{t.icon}</span>
      <div className="min-w-0 flex-1">{title && <div className="font-semibold">{title}</div>}{children && <div className={cx("leading-relaxed text-ink/80", !!title && "mt-0.5")}>{children}</div>}</div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}

/** Filter chips: one choice, a short word each, with a count. Scrolls sideways on a phone. */
export function Chips<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; className?: string }) {
  return (
    <div className={cx("no-bar -mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 sm:mx-0 sm:flex-wrap sm:px-0", className)}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
          className={cx("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium transition", value === o.value ? "border-transparent bg-ink text-ivory" : "border-line bg-paper text-ink/75 hover:border-muted/60 hover:text-ink")}>
          {o.label}{o.count !== undefined && <span className={cx("tabular-nums", value === o.value ? "text-ivory/70" : "text-muted")}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** A card whose content opens on a tap. Closed by default. */
export function Disclosure({ title, sub, icon, right, defaultOpen, children, id }: { title: ReactNode; sub?: ReactNode; icon?: ReactNode; right?: ReactNode; defaultOpen?: boolean; children: ReactNode; id?: string }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <Card id={id}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 rounded-2xl p-4 text-left sm:px-5">
        {icon && <span className="shrink-0 text-maroon">{icon}</span>}
        <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold leading-tight tracking-tight">{title}</span>{sub && <span className="mt-0.5 block text-[13px] text-muted">{sub}</span>}</span>
        {right}
        <ChevronDown className={cx("size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="border-t border-line p-4 sm:px-5 animate-fade">{children}</div>}
    </Card>
  );
}

/** Grey shapes in the place of content that is still loading. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx("animate-pulse rounded-lg bg-sand", className)} />;
}
export function SkeletonList({ rows = 5 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="divide-y divide-line">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5"><Skeleton className="size-10 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-3 w-3/5" /></div></div>
      ))}
    </div>
  );
}

/** Part of a whole as a circle, with the number in the middle. */
export function Ring({ value, max, size = 64, tone = "maroon", children, label }: { value: number; max: number; size?: number; tone?: "maroon" | "gold" | "ok" | "champagne"; children?: ReactNode; label?: string }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const p = max > 0 ? Math.min(1, value / max) : 0;
  const stroke = { maroon: "stroke-maroon", gold: "stroke-gold", ok: "stroke-ok", champagne: "stroke-champagne" }[tone];
  return (
    <span role="img" aria-label={label ?? `${value} of ${max}`} className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90"><circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={6} className={tone === "champagne" ? "stroke-white/15" : "stroke-sand"} />
        {p > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={6} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - p)} className={cx("transition-[stroke-dashoffset] duration-700", stroke)} />}</svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold tabular-nums">{children}</span>
    </span>
  );
}

/** A chevron row that opens something: use inside a divided Card. */
export function RowChevron() {
  return <ChevronRight className="size-4 shrink-0 text-muted" />;
}

export function Empty({ icon, title, sub, action }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon && <div className="mb-4 flex size-14 items-center justify-center rounded-full bg-sand text-muted">{icon}</div>}
      <div className="font-semibold tracking-tight">{title}</div>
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
      <div className="text-[13px] text-muted">{label}</div>
      <div className="mt-1.5 text-[28px] font-semibold leading-none tracking-tight tabular-nums text-ink">{value}</div>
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
  if (channel === "instagram") return <Instagram className={cx(c, "text-insta")} />;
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
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-3 z-[100] flex flex-col items-center gap-2 px-3 safe-top">
        {items.map((t) => (
          <div key={t.id} className={cx("pointer-events-auto flex max-w-md items-start gap-2.5 whitespace-pre-line rounded-2xl px-4 py-3 text-sm font-medium text-white shadow-pop animate-rise",
            t.tone === "bad" ? "bg-bad" : "bg-garnet")}>
            {t.tone === "bad" ? <OctagonAlert className="mt-0.5 size-4 shrink-0" /> : t.tone === "info" ? <Info className="mt-0.5 size-4 shrink-0 text-champagne" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-champagne" />}
            <span className="min-w-0">{t.text}</span></div>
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
