// System, Light or Dark, kept in this browser. index.html applies the kept choice before the first paint; this
// keeps <html data-theme> in step with the choice and the system, and tells the editor.

export type ThemeChoice = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

/** Its own key: New design forgets the design, never the look. */
const KEY = 'agentic-design-editor.theme';
const DARK = matchMedia('(prefers-color-scheme: dark)');

/** A choice the browser refused to keep (a cross-site frame, a full quota): it lasts until the page closes. */
let unkept: ThemeChoice | undefined;

export function themeChoice(): ThemeChoice {
  if (unkept !== undefined) return unkept;
  try {
    const kept = localStorage.getItem(KEY);
    return kept === 'light' || kept === 'dark' ? kept : 'system';
  } catch {
    return 'system';
  }
}

export const resolvedTheme = (): Theme =>
  document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

const listeners = new Set<(theme: Theme) => void>();

function apply(): void {
  const choice = themeChoice();
  const theme: Theme =
    choice === 'system' ? (DARK.matches ? 'dark' : 'light') : choice;
  if (document.documentElement.dataset.theme !== theme) {
    document.documentElement.dataset.theme = theme;
    for (const listener of listeners) listener(theme);
  }
}

export function chooseTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
    unkept = undefined;
  } catch {
    unkept = choice;
  }
  apply();
}

/** The header's System / Light / Dark buttons: each shows its icon, the kept choice is pressed, a press keeps a new one. */
export function bindThemeSwitch(
  group: HTMLElement,
  icons: Record<ThemeChoice, string>
): void {
  const buttons = [
    ...group.querySelectorAll<HTMLButtonElement>('button[data-theme-choice]')
  ];
  const show = () => {
    const choice = themeChoice();
    for (const b of buttons)
      b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice));
  };
  for (const b of buttons) {
    const choice = b.dataset.themeChoice as ThemeChoice;
    b.innerHTML = icons[choice];
    b.addEventListener('click', () => {
      chooseTheme(choice);
      show();
    });
  }
  show();
}

/** Calls `listener` now and on every change of the shown theme. */
export function onTheme(listener: (theme: Theme) => void): void {
  listeners.add(listener);
  listener(resolvedTheme());
}

DARK.addEventListener('change', apply);
apply();
