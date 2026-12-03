export const THEME_IDS = [
  "auto",
  "paper",
  "graphite",
  "midnight",
  "solarized-light",
  "solarized-dark",
  "vscode-light",
  "vscode-dark",
] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const THEMES = {
  paper: { name: "柔白 · Codex", mode: "light" },
  "solarized-light": { name: "Solarized Light", mode: "light" },
  "vscode-light": { name: "VS Code Light+", mode: "light" },
  graphite: { name: "石墨 · Studio", mode: "dark" },
  midnight: { name: "深蓝 · Terminal", mode: "dark" },
  "solarized-dark": { name: "Solarized Dark", mode: "dark" },
  "vscode-dark": { name: "VS Code Dark+", mode: "dark" },
} as const;
export function resolveTheme(theme: ThemeId = "auto", hostTheme = "light") {
  return theme === "auto"
    ? hostTheme === "dark"
      ? "graphite"
      : "paper"
    : theme;
}
