import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CornerDownLeft, Search } from "lucide-react";
import { q, supabase } from "../lib/supabase";
import { errorText, place, STAGE_LABEL } from "../lib/format";
import { ALL_TABS } from "./Layout";
import { Badge, StoreAvatar, cx } from "./ui";

const OPEN = "sutra:palette";
/** Open the quick search from anywhere (also: "/" or Ctrl/Cmd + K). */
export function openPalette() {
  window.dispatchEvent(new Event(OPEN));
}

interface Hit { id: string; store_name: string; city: string | null; country: string | null; stage: string }

/** Quick search: jump to a page, or straight to one store. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      const slash = e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !document.querySelector("[data-dialog]");
      if (slash || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener(OPEN, onOpen);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(OPEN, onOpen); window.removeEventListener("keydown", onKey); };
  }, []);
  return open ? <Palette onClose={() => setOpen(false)} /> : null;
}

function Palette({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.replace(/[%,()*\\]/g, " ").trim()), 180);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const back = before.current;
    return () => { document.body.style.overflow = overflow; back?.focus?.({ preventScroll: true }); };
  }, []);

  const hits = useQuery({
    queryKey: ["palette", term],
    enabled: term.length > 1,
    placeholderData: keepPreviousData,
    queryFn: () => q<Hit[]>(supabase.from("leads").select("id, store_name, city, country, stage").or(`store_name.ilike.%${term}%,city.ilike.%${term}%,email.ilike.%${term}%`).order("last_touch_at", { ascending: false, nullsFirst: false }).limit(8)),
  });
  const word = text.trim().toLowerCase();
  const pages = ALL_TABS.filter((t) => !word || `${t.label} ${t.what}`.toLowerCase().includes(word));
  const stores = word.length > 1 ? hits.data ?? [] : [];
  const total = stores.length + pages.length;
  const cur = Math.min(at, Math.max(0, total - 1));
  const go = (i: number) => {
    const to = i < stores.length ? `/leads?lead=${stores[i].id}` : pages[i - stores.length]?.to;
    if (!to) return;
    onClose();
    nav(to);
  };
  useEffect(() => { list.current?.querySelector(`[data-i="${cur}"]`)?.scrollIntoView({ block: "nearest" }); }, [cur]);

  const row = (i: number) => ({
    "data-i": i, id: `pal-${i}`, role: "option", "aria-selected": i === cur, tabIndex: -1, type: "button" as const,
    onPointerMove: () => setAt(i), onClick: () => go(i),
    className: cx("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left", i === cur && "bg-sand"),
  });
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[max(12px,env(safe-area-inset-top))] sm:pt-[12vh]">
      <div className="absolute inset-0 bg-black/50 animate-fade" onClick={onClose} />
      <div data-dialog role="dialog" aria-modal="true" aria-label="Quick search" className="relative flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-paper shadow-pop animate-rise">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="size-5 shrink-0 text-muted" />
          <input autoFocus value={text} role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={total ? `pal-${cur}` : undefined} aria-label="Find a store or page"
            onChange={(e) => { setText(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(total - 1, cur + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(0, cur - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); go(cur); }
              else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); onClose(); }
            }}
            placeholder="Store, city, email or page" className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted lg:text-base" />
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-sand">Close</button>
        </div>
        <div ref={list} id="pal-list" role="listbox" aria-label="Results" className="scroll-thin overflow-y-auto p-2">
          {stores.length > 0 && <div className="px-3 pb-1 pt-1.5 text-xs text-muted">Stores</div>}
          {stores.map((s, i) => (
            <button key={s.id} {...row(i)}>
              <StoreAvatar name={s.store_name} size="sm" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{s.store_name}</span><span className="block truncate text-xs text-muted">{place(s.city, s.country)}</span></span>
              <Badge>{STAGE_LABEL[s.stage] ?? s.stage}</Badge>
            </button>
          ))}
          {pages.length > 0 && <div className="px-3 pb-1 pt-2 text-xs text-muted">Pages</div>}
          {pages.map((t, j) => {
            const i = stores.length + j;
            return (
              <button key={t.to} {...row(i)}>
                <span className="flex size-8 items-center justify-center rounded-lg bg-maroon-soft text-maroon"><t.icon className="size-4" /></span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{t.label}</span><span className="block truncate text-xs text-muted">{t.what}</span></span>
                {i === cur && <CornerDownLeft className="hidden size-4 text-muted sm:block" />}
              </button>
            );
          })}
          {total === 0 && <p className="px-3 py-8 text-center text-sm text-muted">{hits.error ? errorText(hits.error) : hits.isFetching ? "Looking" : "Nothing found. Try the city, or part of the name."}</p>}
        </div>
      </div>
    </div>
  );
}
