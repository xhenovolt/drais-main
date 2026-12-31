"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { fontChoice, normalizeRadius, type RadiusSetting } from "@/lib/theme/palette";
import type { Look } from "@/lib/theme/look";

/** The school's branding (Settings → Branding), kept here so the first paint already has it. */
export interface SchoolTheme {
  primary: string | null;
  secondary: string | null;
  accent: string | null;
  glass: boolean;
  radius: RadiusSetting | null;
  /** The whole look the school picked in Settings → Theme. Null = colours-only branding. */
  look?: Look | null;
  /** May people choose light or dark themselves? Yes unless the school turned it off. */
  personalMode?: boolean;
  /** Show the school's logo as the browser tab icon. */
  tabIcon?: string | null;
}

/**
 * Light, dark or follow-the-device: the person's own choice, else the school's, else the device.
 * "system" is also the starting value, so it only counts as a choice once someone picked it.
 */
export function effectivePreference(s: { themePreference: string; modeExplicit?: boolean; school: SchoolTheme | null }): "light" | "dark" | "system" {
  const m = s.school?.look?.mode;
  const fromSchool = m === "light" || m === "dark" ? m : "system";
  if (s.school?.look && s.school.personalMode === false) return fromSchool;
  if (s.modeExplicit || s.themePreference !== "system") return s.themePreference === "dark" ? "dark" : s.themePreference === "light" ? "light" : "system";
  return fromSchool;
}
const resolveMode = (s: { themePreference: string; modeExplicit?: boolean; school: SchoolTheme | null }): "light" | "dark" => {
  const p = effectivePreference(s);
  return p === "system" ? resolveSystemMode() : p;
};

/** The display settings the Appearance page edits as a draft and saves together. */
export interface DisplaySettings {
  themePreference: "light" | "dark" | "system";
  primary: string;
  primaryExplicit: boolean;
  glassMode: "school" | "on" | "off";
  radius: "school" | RadiusSetting;
  font: string | null;
  fontScale: number;
  layoutWidth: "full" | "boxed" | "wide";
}

/** Resolve the OS colour-scheme preference (SSR-safe). */
export function resolveSystemMode(): "light" | "dark" {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

interface ThemeState {
  /**
   * RESOLVED theme actually applied to the document ("light" | "dark").
   * Everything in the app reads this. When themePreference is "system" it
   * tracks the OS setting live.
   */
  mode: "light" | "dark";
  /**
   * The user's CHOICE: light, dark, or follow-system. Persisted. `mode` is
   * derived from this (identity for light/dark, OS-resolved for system).
   */
  themePreference: "light" | "dark" | "system";
  /** Did the person pick light, dark or system themselves? If not, the school's setting applies. */
  modeExplicit?: boolean;
  primary: string;
  /**
   * Has the user explicitly picked a personal brand colour? Only then does the
   * ThemeProvider override the token — otherwise the SCHOOL branding (or the
   * DRAIS default) shows through. Prevents the default primary from silently
   * clobbering a school's chosen colour for users who never customised.
   */
  primaryExplicit: boolean;
  gradientFrom: string;
  gradientTo: string;
  /** @deprecated — kept for old readers; the effective value is computed from glassMode + school. */
  glass: boolean;
  /** Personal glass choice; "school" follows Settings → Branding. */
  glassMode: "school" | "on" | "off";
  /** Personal roundness; "school" follows Settings → Branding. */
  radius: "school" | RadiusSetting;
  /** Font id (lib/theme/palette FONT_CHOICES); null = system default. */
  font: string | null;
  school: SchoolTheme | null;
  fontScale: number;
  sidebarCollapsed: boolean;
  sidebarPosition: "left" | "right";
  iconScale: number;
  language: "en" | "ar";
  /**
   * Phase 6 — has the user (or anything other than the school default
   * hydrator) explicitly set the language at least once? When false, the
   * I18nProvider is allowed to apply schools.default_locale on first
   * sign-in. When true, the user's choice always wins.
   */
  languageExplicit: boolean;
  /** The language each school was last used in, by school id. A choice made in one school never
   *  follows the person into another school (see I18nProvider). */
  langBySchool: Record<string, "en" | "ar">;
  /** One-time move of a pre-per-school choice to the first school opened afterwards. */
  langBySchoolMigrated: boolean;
  rememberSchoolLanguage: (schoolId: number | string, lng: "en" | "ar") => void;
  markLangBySchoolMigrated: () => void;
  fontFamily?: string;
  layoutWidth?: "full" | "boxed" | "wide";
  navbarStyle?: "solid" | "glass" | "transparent";
  sidebarSurface?: "glass" | "solid";
  customizerPlacement?: "float" | "navbar" | "sidebar";
  customizerOpen?: boolean;
  customizerPosX?: number;
  customizerPosY?: number;
  hydrated: boolean;
  /** Set light|dark|system. "system" resolves `mode` from the OS now and the
   *  provider keeps it in sync on OS changes. */
  setMode: (m: string) => void;
  /** Re-resolve `mode` from the OS — called by the provider on matchMedia
   *  change while themePreference === "system". */
  syncSystemMode: () => void;
  toggleMode: () => void;
  setPrimary: (c: string) => void;
  setGradient: (f: string, t: string) => void;
  toggleGlass: () => void;
  setFontScale: (n: number) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (v: boolean) => void;
  setLanguage: (lng: string) => void;
  /**
   * Phase 6 — set the language WITHOUT marking it as a user-explicit
   * choice. Used by the I18nProvider to hydrate from
   * schools.default_locale on first sign-in. Calling setLanguage()
   * directly always flips the explicit flag to true.
   */
  setLanguageFromSchoolDefault: (lng: "en" | "ar") => void;
  setSidebarPosition: (pos: "left" | "right") => void;
  setIconScale: (n: number) => void;
  setFontFamily?: (f: string) => void;
  setLayoutWidth?: (w: "full" | "boxed" | "wide") => void;
  setNavbarStyle?: (v: "solid" | "glass" | "transparent") => void;
  setSidebarSurface?: (v: "glass" | "solid") => void;
  setCustomizerPlacement?: (p: "float" | "navbar" | "sidebar") => void;
  toggleCustomizer?: () => void;
  setCustomizerPosition?: (x: number, y: number) => void;
  setHydrated: (hydrated: boolean) => void;
  setSchoolTheme: (t: SchoolTheme | null) => void;
  /** Save a whole set of display settings at once (the Appearance page's Save button). */
  saveDisplaySettings: (d: Partial<DisplaySettings>) => void;
  resetTheme: () => void;
}

const defaultState = {
  mode: "light" as const,
  themePreference: "system" as const,
  primary: "#2563eb",
  primaryExplicit: false,
  gradientFrom: "#2563eb",
  gradientTo: "#7c3aed",
  glass: false,
  glassMode: "school" as const,
  radius: "school" as const,
  font: null as string | null,
  school: null as SchoolTheme | null,
  fontScale: 1,
  sidebarCollapsed: true,
  language: "en" as const,
  languageExplicit: false,
  langBySchool: {} as Record<string, "en" | "ar">,
  langBySchoolMigrated: false,
  sidebarPosition: "left" as const,
  iconScale: 1,
  layoutWidth: "full" as const,
  navbarStyle: "glass" as const,
  sidebarSurface: "glass" as const,
  fontFamily: "Inter, system-ui, Segoe UI, Arial, sans-serif",
  customizerPlacement: "float" as const,
  customizerOpen: false,
  customizerPosX: 0,
  customizerPosY: 0,
  hydrated: false,
};

const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      ...defaultState,

      setMode: (m) => {
        const themePreference = m === "system" || m === "dark" ? m : "light";
        set((s) => ({ themePreference, modeExplicit: true, mode: resolveMode({ themePreference, modeExplicit: true, school: s.school }) }));
      },
      syncSystemMode: () => {
        if (effectivePreference(get()) === "system") set({ mode: resolveSystemMode() });
      },
      toggleMode: () =>
        set((s) => {
          if (s.school?.look && s.school.personalMode === false) return {};
          const next = s.mode === "light" ? "dark" : "light";
          return {
            modeExplicit: true,
            mode: next,
            themePreference: next,
            gradientFrom: next === "dark" ? "#0f172a" : "#f9fafb",
            gradientTo: next === "dark" ? "#172554" : "#dbeafe",
          };
        }),
      setPrimary: (c) => set({ primary: c, primaryExplicit: true }),
      setGradient: (f, t) => set({ gradientFrom: f, gradientTo: t }),
      toggleGlass: () => set((s) => ({ glass: !s.glass })),
      setFontScale: (n) => set({ fontScale: n }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),
      setLanguage: (lng) => {
        // User-explicit set — wins over school default forever after.
        const norm: 'en' | 'ar' = lng === 'ar' ? 'ar' : 'en';
        set({ language: norm, languageExplicit: true });
        // Update document direction
        if (typeof document !== "undefined") {
          document.documentElement.dir = lng === "ar" ? "rtl" : "ltr";
          document.documentElement.lang = lng;
        }
        // Set cookie for server-side rendering
        if (typeof document !== "undefined") {
          document.cookie = `lang=${lng}; path=/; max-age=31536000; SameSite=Strict`;
        }
      },
      setLanguageFromSchoolDefault: (lng) => {
        // School-default hydrator path. Does NOT flip languageExplicit,
        // so the next time the user opens the app on a different device
        // (where localStorage is empty) the school default can apply
        // again. Once they click the Topbar toggle, setLanguage above
        // takes over and the flag is sticky.
        set({ language: lng });
        if (typeof document !== "undefined") {
          document.documentElement.dir = lng === "ar" ? "rtl" : "ltr";
          document.documentElement.lang = lng;
          document.cookie = `lang=${lng}; path=/; max-age=31536000; SameSite=Strict`;
        }
      },
      rememberSchoolLanguage: (schoolId, lng) => set((s) => ({ langBySchool: { ...s.langBySchool, [String(schoolId)]: lng } })),
      markLangBySchoolMigrated: () => set({ langBySchoolMigrated: true }),
      setSidebarPosition: (pos) => set({ sidebarPosition: pos }),
      setIconScale: (n) => set({ iconScale: n }),
      setFontFamily: (f) => set({ fontFamily: f }),
      setLayoutWidth: (w) => set({ layoutWidth: w }),
      setNavbarStyle: (v) => set({ navbarStyle: v }),
      setSidebarSurface: (v) => set({ sidebarSurface: v }),
      setCustomizerPlacement: (p) => set({ customizerPlacement: p }),
      toggleCustomizer: () => set((s) => ({ customizerOpen: !s.customizerOpen })),
      setCustomizerPosition: (x, y) => set({ customizerPosX: x, customizerPosY: y }),
      setHydrated: (hydrated: boolean) => set({ hydrated }),
      setSchoolTheme: (t) => set((s) => ({ school: t, mode: resolveMode({ themePreference: s.themePreference, modeExplicit: s.modeExplicit, school: t }) })),
      saveDisplaySettings: (d) => {
        const next: Partial<ThemeState> = { ...d };
        if (d.themePreference) {
          const s = get();
          // Saving another setting must not turn the starting "system" into a choice against the school's.
          next.modeExplicit = s.modeExplicit || d.themePreference !== s.themePreference;
          next.mode = resolveMode({ themePreference: d.themePreference, modeExplicit: next.modeExplicit, school: s.school });
        }
        if (d.glassMode) next.glass = d.glassMode === "on";
        set(next);
      },
      // Keep the school's branding and the hydration flag; reset only personal choices.
      resetTheme: () => set((s) => ({ ...defaultState, modeExplicit: false, school: s.school, hydrated: s.hydrated,
        mode: resolveMode({ themePreference: "system", modeExplicit: false, school: s.school }),
        language: s.language, languageExplicit: s.languageExplicit, langBySchool: s.langBySchool, langBySchoolMigrated: s.langBySchoolMigrated })),
    }),
    {
      name: "drais-theme-store",
      version: 4,
      // v2 → v3: no themePreference existed. Preserve the user's current
      // resolved theme as an explicit choice so nobody's UI flips on upgrade.
      migrate: (persisted: any, from: number) => {
        if (persisted && from < 3 && !persisted.themePreference) {
          persisted.themePreference = persisted.mode === "dark" ? "dark" : "light";
        }
        // v3 → v4: explicit "follow the school" options, and fonts by id. Whatever
        // someone had actually picked is kept as their choice.
        if (persisted && from < 4) {
          persisted.glassMode = persisted.glass ? "on" : "school";
          persisted.radius = normalizeRadius(persisted.borderRadius) ?? "school";
          const f = fontChoice(persisted.fontFamily);
          // The old default ("Inter, system-ui…") was never loaded, so it showed the system font.
          persisted.font = f && !/^Inter, system-ui, Segoe UI, Arial/.test(String(persisted.fontFamily || "")) ? f.id : null;
          persisted.school = persisted.school ?? null;
        }
        return persisted;
      },
      onRehydrateStorage: () => (state) => {
        // If following the OS, resolve the concrete mode immediately on load.
        if (state) state.mode = resolveMode(state);
        state?.setHydrated(true);
      },
    }
  )
);

export { useThemeStore };
