/**
 * 1Go theme palettes.
 *
 * `themes.electricAzure` remains a backwards-compatible active-theme accessor.
 * Existing screens that use themes.electricAzure.light/dark will therefore
 * receive the user's selected palette after the app theme changes. New screens
 * should use `useAppTheme()` from AuthProvider for reactive theme state.
 */

const themePalettes = {
  electricAzure: {
    light: {
      background: "#F7F9FC",
      surface: "#FFFFFF",
      card: "#FFFFFF",
      inputBackground: "#FFFFFF",
      primary: "#2563EB",
      primaryPressed: "#1D4ED8",
      accent: "#06B6D4",
      accentPressed: "#0891B2",
      recipient: "#0891B2",
      online: "#16A34A",
      warning: "#D97706",
      textPrimary: "#101828",
      textSecondary: "#667085",
      border: "#D0D5DD",
      divider: "#E4E7EC",
      inputBorder: "#D0D5DD",
      disabledBackground: "#EAECF0",
      disabledText: "#98A2B3",
    },
    dark: {
      background: "#0B1020",
      surface: "#141A2D",
      card: "#141A2D",
      inputBackground: "#141A2D",
      primary: "#2563EB",
      primaryPressed: "#1D4ED8",
      accent: "#06B6D4",
      accentPressed: "#0891B2",
      recipient: "#0891B2",
      online: "#22C55E",
      warning: "#F59E0B",
      textPrimary: "#FFFFFF",
      textSecondary: "#A7B0C0",
      border: "#2A3550",
      divider: "#25304A",
      inputBorder: "#344054",
      disabledBackground: "#202A40",
      disabledText: "#667085",
    },
  },
  deepTeal: {
    light: {
      background: "#F5FAF9",
      surface: "#FFFFFF",
      card: "#FFFFFF",
      inputBackground: "#FFFFFF",
      primary: "#0F766E",
      primaryPressed: "#115E59",
      accent: "#2DD4BF",
      accentPressed: "#14B8A6",
      recipient: "#14B8A6",
      online: "#16A34A",
      warning: "#D97706",
      textPrimary: "#101828",
      textSecondary: "#667085",
      border: "#D0D5DD",
      divider: "#E1ECEA",
      inputBorder: "#D0D5DD",
      disabledBackground: "#EAECF0",
      disabledText: "#98A2B3",
    },
    dark: {
      background: "#071514",
      surface: "#112321",
      card: "#112321",
      inputBackground: "#112321",
      primary: "#0F766E",
      primaryPressed: "#115E59",
      accent: "#2DD4BF",
      accentPressed: "#14B8A6",
      recipient: "#14B8A6",
      online: "#22C55E",
      warning: "#F59E0B",
      textPrimary: "#FFFFFF",
      textSecondary: "#A7B0C0",
      border: "#263C39",
      divider: "#213734",
      inputBorder: "#344C48",
      disabledBackground: "#1B302D",
      disabledText: "#71817E",
    },
  },
  royalViolet: {
    light: {
      background: "#F8F7FC",
      surface: "#FFFFFF",
      card: "#FFFFFF",
      inputBackground: "#FFFFFF",
      primary: "#6D28D9",
      primaryPressed: "#5B21B6",
      accent: "#A78BFA",
      accentPressed: "#8B5CF6",
      recipient: "#8B5CF6",
      online: "#16A34A",
      warning: "#D97706",
      textPrimary: "#101828",
      textSecondary: "#667085",
      border: "#D0D5DD",
      divider: "#E8E5F0",
      inputBorder: "#D0D5DD",
      disabledBackground: "#EAECF0",
      disabledText: "#98A2B3",
    },
    dark: {
      background: "#110B1C",
      surface: "#1B1428",
      card: "#1B1428",
      inputBackground: "#1B1428",
      primary: "#6D28D9",
      primaryPressed: "#5B21B6",
      accent: "#A78BFA",
      accentPressed: "#8B5CF6",
      recipient: "#8B5CF6",
      online: "#22C55E",
      warning: "#F59E0B",
      textPrimary: "#FFFFFF",
      textSecondary: "#B7ADC7",
      border: "#3A2D4D",
      divider: "#302440",
      inputBorder: "#47385B",
      disabledBackground: "#29203A",
      disabledText: "#766B84",
    },
  },
  coralEnergy: {
    light: {
      background: "#FFF8F9",
      surface: "#FFFFFF",
      card: "#FFFFFF",
      inputBackground: "#FFFFFF",
      primary: "#E11D48",
      primaryPressed: "#BE123C",
      accent: "#FB7185",
      accentPressed: "#F43F5E",
      recipient: "#F43F5E",
      online: "#16A34A",
      warning: "#D97706",
      textPrimary: "#101828",
      textSecondary: "#667085",
      border: "#D0D5DD",
      divider: "#F1E3E6",
      inputBorder: "#D0D5DD",
      disabledBackground: "#EAECF0",
      disabledText: "#98A2B3",
    },
    dark: {
      background: "#1B0B11",
      surface: "#2A151C",
      card: "#2A151C",
      inputBackground: "#2A151C",
      primary: "#E11D48",
      primaryPressed: "#BE123C",
      accent: "#FB7185",
      accentPressed: "#F43F5E",
      recipient: "#F43F5E",
      online: "#22C55E",
      warning: "#F59E0B",
      textPrimary: "#FFFFFF",
      textSecondary: "#BFA9AF",
      border: "#493039",
      divider: "#40242D",
      inputBorder: "#59404A",
      disabledBackground: "#38242B",
      disabledText: "#806B72",
    },
  },
  emeraldCurrent: {
    light: {
      background: "#F5FAF8",
      surface: "#FFFFFF",
      card: "#FFFFFF",
      inputBackground: "#FFFFFF",
      primary: "#059669",
      primaryPressed: "#047857",
      accent: "#34D399",
      accentPressed: "#10B981",
      recipient: "#10B981",
      online: "#16A34A",
      warning: "#D97706",
      textPrimary: "#101828",
      textSecondary: "#667085",
      border: "#D0D5DD",
      divider: "#E1ECE7",
      inputBorder: "#D0D5DD",
      disabledBackground: "#EAECF0",
      disabledText: "#98A2B3",
    },
    dark: {
      background: "#071510",
      surface: "#11241C",
      card: "#11241C",
      inputBackground: "#11241C",
      primary: "#059669",
      primaryPressed: "#047857",
      accent: "#34D399",
      accentPressed: "#10B981",
      recipient: "#10B981",
      online: "#22C55E",
      warning: "#F59E0B",
      textPrimary: "#FFFFFF",
      textSecondary: "#A8B8AF",
      border: "#294136",
      divider: "#22372E",
      inputBorder: "#385047",
      disabledBackground: "#1C3027",
      disabledText: "#6F8278",
    },
  },
} as const;

export type ThemeName = keyof typeof themePalettes;
export type ColorMode = "light" | "dark";
export type ThemeColors = (typeof themePalettes)[ThemeName][ColorMode];

export const THEME_OPTIONS: {
  name: ThemeName;
  label: string;
  primary: string;
  accent: string;
}[] = [
  {
    name: "electricAzure",
    label: "Electric Azure",
    primary: "#2563EB",
    accent: "#06B6D4",
  },
  {
    name: "deepTeal",
    label: "Deep Teal",
    primary: "#0F766E",
    accent: "#2DD4BF",
  },
  {
    name: "royalViolet",
    label: "Royal Violet",
    primary: "#6D28D9",
    accent: "#A78BFA",
  },
  {
    name: "coralEnergy",
    label: "Coral Energy",
    primary: "#E11D48",
    accent: "#FB7185",
  },
  {
    name: "emeraldCurrent",
    label: "Emerald Current",
    primary: "#059669",
    accent: "#34D399",
  },
];

let activeThemeName: ThemeName = "electricAzure";

/**
 * Backwards-compatible dynamic aliases used by older screens.
 * They follow the currently active 1Go theme instead of being fixed to one palette.
 */
export const lightColors = new Proxy(themePalettes.electricAzure.light, {
  get(target, property, receiver) {
    const activePalette = themePalettes[activeThemeName].light;
    return Reflect.get(activePalette, property, receiver);
  },
}) as typeof themePalettes.electricAzure.light;

export const darkColors = new Proxy(themePalettes.electricAzure.dark, {
  get(target, property, receiver) {
    const activePalette = themePalettes[activeThemeName].dark;
    return Reflect.get(activePalette, property, receiver);
  },
}) as typeof themePalettes.electricAzure.dark;

export function setActiveThemeName(name: ThemeName) {
  activeThemeName = name in themePalettes ? name : "electricAzure";
}

export function getActiveThemeName(): ThemeName {
  return activeThemeName;
}

export function getThemeColors(name: ThemeName, mode: ColorMode): ThemeColors {
  return themePalettes[name][mode];
}

/** Backward-compatible palette accessor for existing 1Go screens. */
export const themes = new Proxy(themePalettes, {
  get(target, property, receiver) {
    if (property === "electricAzure") {
      return target[activeThemeName];
    }
    return Reflect.get(target, property, receiver);
  },
}) as typeof themePalettes;
