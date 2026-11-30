import { afterEach, describe, expect, it, vi } from "vitest";
import { THEME_KEY, THEME_SCRIPT } from "@/lib/theme-script";

/** Runs the inline <head> script against a minimal fake browser and returns the resolved data-theme. */
function run({ stored, osDark, storageThrows = false }: { stored?: string | null; osDark: boolean; storageThrows?: boolean }) {
  const attrs: Record<string, string> = {};
  const mqListeners: (() => void)[] = [];
  const mq = { matches: osDark, addEventListener: (_: string, fn: () => void) => mqListeners.push(fn) };
  vi.stubGlobal("document", { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => {
      if (storageThrows) throw new Error("blocked");
      return k === THEME_KEY ? (stored ?? null) : null;
    },
  });
  vi.stubGlobal("window", { matchMedia: () => mq, addEventListener: () => undefined });
  new Function(THEME_SCRIPT)();
  return { theme: () => attrs["data-theme"], osChange: (dark: boolean) => ((mq.matches = dark), mqListeners.forEach((f) => f())) };
}

afterEach(() => vi.unstubAllGlobals());

describe("theme bootstrap script", () => {
  it("follows the OS when no preference is stored", () => {
    expect(run({ osDark: true }).theme()).toBe("dark");
    expect(run({ osDark: false }).theme()).toBe("light");
  });

  it("a stored preference wins over the OS", () => {
    expect(run({ stored: "light", osDark: true }).theme()).toBe("light");
    expect(run({ stored: "dark", osDark: false }).theme()).toBe("dark");
  });

  it("ignores junk values and blocked storage", () => {
    expect(run({ stored: "purple", osDark: true }).theme()).toBe("dark");
    expect(run({ osDark: false, storageThrows: true }).theme()).toBe("light");
  });

  it("tracks OS changes live, but only in system mode", () => {
    const sys = run({ osDark: false });
    sys.osChange(true);
    expect(sys.theme()).toBe("dark");
    const pinned = run({ stored: "light", osDark: false });
    pinned.osChange(true);
    expect(pinned.theme()).toBe("light");
  });
});
