"use client";

import { useCallback, useEffect, useState } from "react";
import { THEME_KEY } from "@/lib/theme-script";
import { IconButton, type IconName } from "./ui";

/**
 * Theme preference: "system" (follow the OS), "light" or "dark", kept in localStorage.
 * The resolved theme lives on <html data-theme>, set by THEME_SCRIPT before first paint
 * (see layout.tsx and lib/theme-script.ts), so there is no flash and no hydration mismatch.
 */
export type ThemePref = "system" | "light" | "dark";

const ORDER: ThemePref[] = ["system", "light", "dark"];
const META: Record<ThemePref, { icon: IconName; label: string }> = {
  system: { icon: "monitor", label: "System" },
  light: { icon: "sun", label: "Light" },
  dark: { icon: "moon", label: "Dark" },
};

function readPref(): ThemePref {
  try {
    const p = window.localStorage.getItem(THEME_KEY);
    return p === "light" || p === "dark" ? p : "system";
  } catch {
    return "system";
  }
}

function apply(pref: ThemePref) {
  const dark = pref === "dark" || (pref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
}

export function useTheme() {
  // "system" on the server and first client render; corrected right after mount
  const [pref, setPrefState] = useState<ThemePref>("system");
  useEffect(() => {
    const t = setTimeout(() => setPrefState(readPref()), 0);
    const onStorage = (e: StorageEvent) => e.key === THEME_KEY && setPrefState(readPref());
    window.addEventListener("storage", onStorage);
    return () => {
      clearTimeout(t);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const setPref = useCallback((p: ThemePref) => {
    try {
      if (p === "system") window.localStorage.removeItem(THEME_KEY);
      else window.localStorage.setItem(THEME_KEY, p);
    } catch {
      /* storage blocked: the choice still applies to this page */
    }
    apply(p);
    setPrefState(p);
  }, []);
  return { pref, setPref };
}

/** Icon button that cycles System → Light → Dark. */
export function ThemeToggle({ className }: { className?: string }) {
  const { pref, setPref } = useTheme();
  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length];
  return (
    <IconButton
      icon={META[pref].icon}
      label={`Theme: ${META[pref].label} (switch to ${META[next].label.toLowerCase()})`}
      onClick={() => setPref(next)}
      className={className}
    />
  );
}
