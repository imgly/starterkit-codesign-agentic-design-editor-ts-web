// CE.SDK's editor in the CoDesign app's colours: its own variables take the page's --shell-* tones (styles.css), and
// its theme, canvas ground and colour scheme follow the chat's light or dark.

import type CreativeEditorSDK from '@cesdk/cesdk-js';
import type { EnginePlugin } from '@cesdk/cesdk-js';

import { onTheme } from './theme.js';

/** Inside the editor's shadow root, after CE.SDK's own sheet: same selectors, so these win. */
const EDITOR_CSS = `
  [class*="UBQ_Theme-module__block"],
  [id^="ubq-portal-container"] {
    --ubq-canvas: var(--shell-base);
    --ubq-elevation-1: var(--shell-surface);
    --ubq-elevation-2: var(--shell-surface);
    --ubq-elevation-3: var(--shell-raised);
    --ubq-elevation-1-blur: color-mix(in srgb, var(--shell-surface) 88%, transparent);
    --ubq-elevation-2-blur: color-mix(in srgb, var(--shell-surface) 88%, transparent);
    --ubq-elevation-3-blur: color-mix(in srgb, var(--shell-raised) 88%, transparent);
    --ubq-interactive-default: var(--shell-raised);
    --ubq-interactive-hover: var(--shell-bubble);
    --ubq-input-default: var(--shell-raised);
    --ubq-input-hover: var(--shell-bubble);
    --ubq-foreground-default: var(--shell-text);
    --ubq-foreground-light: var(--shell-muted);
    --ubq-stroke-contrast-1: var(--shell-border);
  }
  /* The top bar and an open panel: the surface at 88 % over the canvas, blurred, as in the app. */
  [data-cy="navigation-bar"],
  [class*="UBQ_Panel-module__block"] {
    background: color-mix(in srgb, var(--shell-surface) 88%, transparent) !important;
    backdrop-filter: blur(16px);
    --ubq-elevation-3: var(--shell-surface);
    --ubq-elevation-3-blur: color-mix(in srgb, var(--shell-surface) 88%, transparent);
  }
  [class*="UBQ_Panel-module__block"] [class*="UBQ_Panel-module__block"],
  [class*="UBQ_Panel-module__header"],
  [class*="UBQ_Panel-module__panelContent"] {
    background: transparent !important;
    backdrop-filter: none !important;
  }
  /* The dock's open library is marked like the app's selected row, not with the SDK's accent. */
  [class*="UBQ_Dock-module__button"][class*="ubq-state_selected"] {
    background: color-mix(in srgb, var(--shell-text) 7%, transparent) !important;
    color: var(--shell-text) !important;
    border-color: transparent !important;
    box-shadow: none !important;
  }
`;

/** Adds `css` to the editor's shadow root once, under `name`. */
export function addEditorStyle(
  host: HTMLElement,
  name: string,
  css: string
): void {
  const root = host.querySelector('.ubq-public')?.shadowRoot;
  if (
    !root ||
    root.querySelector(`style[data-agentic-design-editor="${name}"]`)
  )
    return;
  const style = document.createElement('style');
  style.dataset.agenticDesignEditor = name;
  style.textContent = css;
  root.appendChild(style);
}

/** Takes the style `name` out of the editor's shadow root again. */
export function removeEditorStyle(host: HTMLElement, name: string): void {
  host
    .querySelector('.ubq-public')
    ?.shadowRoot?.querySelector(`style[data-agentic-design-editor="${name}"]`)
    ?.remove();
}

/** `--shell-base` of each theme, as styles.css states it (a test holds them equal); not read from the page's styles, which may not have applied. */
export const SHELL_BASE = { light: '#faf8f7', dark: '#24221e' } as const;

const rgba = (hex: string) => {
  const h = hex.replace('#', '');
  const at = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: at(0), g: at(2), b: at(4), a: 1 };
};

/** The canvas around the page is the engine's own clear colour: the scheme's base, kept in step with the theme. */
export const canvasGroundPlugin = (): EnginePlugin => ({
  name: 'ly.img.codesign.agentic-design-editor.ground',
  version: '1.0.0',
  initialize({ engine }) {
    onTheme((theme) =>
      engine.editor.setSetting('clearColor', rgba(SHELL_BASE[theme]))
    );
  }
});

export async function themeEditor(
  cesdk: CreativeEditorSDK,
  host: HTMLElement
): Promise<void> {
  addEditorStyle(host, 'theme', EDITOR_CSS);
  await cesdk.engine.addPlugin(canvasGroundPlugin());
  onTheme((theme) => cesdk.ui.setTheme(theme));
}
