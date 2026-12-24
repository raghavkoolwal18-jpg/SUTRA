import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "auto";
const KEY = "sutra-theme";
const system = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function read(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "dark" || t === "auto" ? t : "light";
  } catch { return "light"; }
}
let current = read();

function apply() {
  const dark = current === "dark" || (current === "auto" && system.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#150c0f" : "#f7f4f0");
}
apply();
system.addEventListener("change", apply);

export function setTheme(t: Theme) {
  current = t;
  try { localStorage.setItem(KEY, t); } catch { /* private mode: it lasts until the app closes */ }
  apply();
  listeners.forEach((f) => f());
}
/** Light, dark, or the same as the phone. Kept on this device. */
export function useTheme(): Theme {
  return useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => current);
}
