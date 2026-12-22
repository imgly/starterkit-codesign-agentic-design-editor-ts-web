// The editor laid out as the CoDesign app lays out its design editor: an icon-only dock (Upload, Elements, Text,
// Shapes, then Layers at its foot), the design's title with File in the top bar (no Save: everything saves itself),
// no canvas bar, and Undo, Redo and zoom over the bottom of the canvas. The page stays one page: no Add or New Page.

import type CreativeEditorSDK from '@cesdk/cesdk-js';
import type { EnginePlugin } from '@cesdk/cesdk-js';
import type { CoDesign } from '@imgly/codesign-sdk';

import { addEditorStyle } from './editor-theme.js';
import { chargeEditorExports, downloadBytes } from './editor-exports.js';
import { fileNameFor } from './file-name.js';
import { IMAGE_SOURCE } from './session.js';

/** What the page around the editor does for its top bar; connected once the design is open. */
export interface EditorHost {
  /** The design's headline, for the bar's title (the page's one place for it) and a file's name. */
  title(): string | undefined;
  /** The design's session: its exports are made the way the agent's are. */
  codesign(): Pick<CoDesign, 'export'>;
  /** Opens a `.imgly` file the person picks as a new design. */
  openFile(): void;
}

interface ExportChoice {
  format: 'png' | 'pdf' | 'imgly';
  label: string;
  mimeType: string;
  extension: string;
}
const EXPORTS: ExportChoice[][] = [
  [
    {
      format: 'png',
      label: 'Export PNG',
      mimeType: 'image/png',
      extension: 'png'
    },
    {
      format: 'pdf',
      label: 'Export PDF',
      mimeType: 'application/pdf',
      extension: 'pdf'
    }
  ],
  [
    {
      format: 'imgly',
      label: 'Export editable file (.imgly)',
      mimeType: 'application/octet-stream',
      extension: 'imgly'
    }
  ]
];

const LAYERS_PANEL = '//ly.img.panel/layers';
const LIBRARY_PANEL = '//ly.img.panel/assetLibrary';
const UNDO = 'ly.img.navigation.undoRedo';

/** The app's engine settings for a design: the bottom controls' room, no crop by dragging the page, wheel scrolls. */
const designSettingsPlugin = (): EnginePlugin => ({
  name: 'ly.img.codesign.agentic-design-editor.settings',
  version: '1.0.0',
  initialize({ engine }) {
    engine.editor.setSafeAreaInsets({ bottom: 56 });
    engine.editor.setSetting('page/allowCropInteraction', false);
    engine.editor.setSetting('mouse/enableScroll', true);
  }
});

export async function configureEditor(
  cesdk: CreativeEditorSDK,
  host: HTMLElement
): Promise<(connect: EditorHost) => void> {
  const { ui, engine } = cesdk;
  let page: EditorHost | undefined;

  chargeEditorExports(cesdk, () => page);
  await engine.addPlugin(designSettingsPlugin());
  cesdk.features.configure({
    'ly.img.dock': { hideLabels: true, iconSize: 'normal' }
  });
  cesdk.feature.disable([
    'ly.img.page.add',
    'ly.img.page.resize',
    'ly.img.scene.layout',
    'ly.img.canvas.bar'
  ]);
  cesdk.feature.enable('ly.img.layerList');

  ui.registerComponent('agentic-design-editor.layers.dock', ({ builder }) => {
    const open = ui.isPanelOpen(LAYERS_PANEL);
    builder.Button('open-layers', {
      label: 'Layers',
      tooltip: 'Layers',
      icon: '@imgly/Layers',
      isSelected: open,
      onClick: () => {
        if (open) return ui.closePanel(LAYERS_PANEL);
        ui.closePanel(LIBRARY_PANEL);
        ui.openPanel(LAYERS_PANEL, { closableByUser: true });
      }
    });
  });
  const library = (
    key: string,
    icon: string,
    label: string,
    entries: string[]
  ) => ({ id: 'ly.img.assetLibrary.dock', key, icon, label, entries });
  ui.setComponentOrder({ in: 'ly.img.dock' }, [
    library('ly.img.upload', '@imgly/Upload', 'libraries.ly.img.upload.label', [
      'ly.img.upload'
    ]),
    // The photos the agent searches stand where the app shows a style's own images: first among the elements.
    library('ly.img.elements', '@imgly/Library', 'component.library.elements', [
      IMAGE_SOURCE,
      'ly.img.upload',
      'ly.img.text',
      'ly.img.vector.shape'
    ]),
    library('ly.img.text', '@imgly/Text', 'libraries.ly.img.text.label', [
      'ly.img.text'
    ]),
    library(
      'ly.img.vector.shape',
      '@imgly/Shapes',
      'libraries.ly.img.vector.shape.label',
      ['ly.img.vector.shape']
    ),
    'ly.img.spacer',
    'agentic-design-editor.layers.dock'
  ]);

  /** What the bar shows, kept where its components read it, so they draw again when it changes. */
  const TITLE = 'agentic-design-editor.title';
  const CONNECTED = 'agentic-design-editor.connected';
  let shown = '';
  const retitle = () => {
    const title = page?.title()?.trim() || 'Untitled design';
    if (title !== shown)
      ui.experimental.setGlobalStateValue(TITLE, (shown = title));
  };
  engine.editor.onHistoryUpdatedWithKind(retitle);

  ui.registerComponent(
    'agentic-design-editor.navigation.title',
    ({ builder, experimental }) => {
      const { value: title } = experimental.global(TITLE, 'Untitled design');
      builder.Button('filename', {
        label: title,
        variant: 'plain',
        icon: '@imgly/File'
      });
    }
  );
  ui.registerComponent(
    'agentic-design-editor.navigation.file',
    ({ builder, experimental }) => {
      const { value: connected } = experimental.global(CONNECTED, false);
      builder.Dropdown('file', {
        label: 'File',
        tooltip: 'Open or download a design',
        isDisabled: !connected,
        children: ({ close }) => {
          builder.Button('open-imgly', {
            label: 'Open .imgly file…',
            onClick: () => {
              close();
              page?.openFile();
            }
          });
          EXPORTS.forEach((group, i) => {
            builder.Separator(`export-separator-${i}`);
            for (const choice of group)
              builder.Button(`export-${choice.format}`, {
                label: choice.label,
                onClick: () => {
                  close();
                  void download(choice);
                }
              });
          });
        }
      });
    }
  );
  ui.setComponentOrder({ in: 'ly.img.navigation.bar' }, [
    'agentic-design-editor.navigation.title',
    'ly.img.spacer',
    'agentic-design-editor.navigation.file'
  ]);
  // Arranged on the canvas, as in the app: no Position in the inspector bar.
  ui.setComponentOrder(
    { in: 'ly.img.inspector.bar' },
    ui
      .getComponentOrder({ in: 'ly.img.inspector.bar' })
      .filter((c) => c.id !== 'ly.img.position.inspectorBar')
  );

  async function download(choice: ExportChoice) {
    if (page === undefined) return;
    try {
      const bytes = await page.codesign().export(choice.format);
      downloadBytes(
        bytes,
        choice.mimeType,
        fileNameFor(page.title(), choice.extension)
      );
    } catch (err) {
      console.error('agentic design editor: the export failed', err);
      cesdk.ui.showNotification({
        type: 'error',
        message: 'The file could not be made. Try again.'
      });
    }
  }

  addEditorStyle(host, 'navigation', NAVIGATION_CSS);
  mountBottomControls(cesdk, host);
  return (connect) => {
    page = connect;
    ui.experimental.setGlobalStateValue(CONNECTED, true);
    retitle();
  };
}

/** The app's top bar: 44 px high, 28 px controls, the title small and semibold, cut short when long. */
const NAVIGATION_CSS = `
  [data-cy="navigation-bar"] { height: 44px; min-height: 44px; padding: 0 12px !important; box-sizing: border-box;
    align-items: center; }
  [data-cy="navigation-bar"] > [class*="scrollableContent"] { padding-top: 0; padding-bottom: 0; align-items: center; }
  [data-cy="navigation-bar"] button { min-height: 28px; }
  [data-cy="NavigationBarBuilder-Button-filename"] { font-size: 12px; font-weight: 600; line-height: 1.3;
    max-width: min(360px, 34vw); overflow: hidden; }
  [data-cy="NavigationBarBuilder-Button-filename"] > span { display: inline-flex; align-items: center; min-width: 0;
    max-width: 100%; }
  [data-cy="NavigationBarBuilder-Button-filename"] > span > span { display: block; min-width: 0; overflow: hidden;
    white-space: nowrap; text-overflow: ellipsis; }
`;

const svg = (path: string) =>
  `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const UNDO_ICON = svg(
  '<path d="M5.5 3.5L2.5 6.5l3 3"/><path d="M2.5 6.5h7a4 4 0 010 8h-2"/>'
);
const REDO_ICON = svg(
  '<path d="M10.5 3.5l3 3-3 3"/><path d="M13.5 6.5h-7a4 4 0 000 8h2"/>'
);
const CHEVRON = svg('<path d="M4.5 6.5L8 10l3.5-3.5"/>');

const CONTROLS_CSS = `
  .lc-controls { position: absolute; inset: 0; z-index: 5; pointer-events: none;
    color: var(--shell-text); font: 500 12px/16px var(--ubq-typography-font_family, sans-serif); letter-spacing: 0.24px; }
  .lc-slot { position: absolute; bottom: 12px; display: flex; pointer-events: auto; }
  .lc-left { left: var(--ubq-margin-s, 8px); gap: 1px; }
  .lc-right { right: var(--ubq-margin-s, 8px); }
  .lc-button { display: inline-flex; align-items: center; gap: 4px; box-sizing: border-box; height: 32px; margin: 0;
    padding: 8px; border: 0; border-radius: 8px; background: var(--shell-raised); box-shadow: var(--ubq-effect-shadow);
    color: inherit; font: inherit; letter-spacing: inherit; white-space: nowrap; cursor: pointer; }
  .lc-left .lc-button:first-child { border-radius: 8px 0 0 8px; }
  .lc-left .lc-button:last-child { border-radius: 0 8px 8px 0; }
  .lc-button:hover:not(:disabled) { background: var(--shell-bubble); }
  .lc-button:disabled { color: var(--shell-muted); cursor: default; opacity: 0.6; }
  .lc-button:focus-visible { outline: 2px solid var(--ubq-focus-outline, var(--shell-muted)); outline-offset: 1px; }
  .lc-menu { position: absolute; right: 0; bottom: calc(100% + 6px); min-width: 160px; padding: 4px; display: flex;
    flex-direction: column; border-radius: 10px; background: var(--shell-raised); box-shadow: var(--ubq-effect-shadow); }
  .lc-menu[hidden] { display: none; }
  .lc-menu button { text-align: left; padding: 6px 8px; border: 0; border-radius: 6px; background: transparent;
    color: inherit; font: inherit; cursor: pointer; }
  .lc-menu button:hover { background: var(--shell-bubble); }
  .lc-menu hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--shell-border); }
  .lc-note { padding: 4px 8px; color: var(--shell-muted); }
`;

/** The SDK's canvas area, where its own canvas bars live: between the dock and the panels. */
const CANVAS_AREA = '[class*="Canvas-module__uiElements"]';
const ZOOM_PRESETS = [25, 50, 75, 100, 150, 200];

/** Undo and Redo at the bottom left of the canvas, zoom at its bottom right; the SDK may build the area anew. */
function mountBottomControls(cesdk: CreativeEditorSDK, host: HTMLElement) {
  const { engine } = cesdk;
  addEditorStyle(host, 'controls', CONTROLS_CSS);
  const root = host.querySelector('.ubq-public')?.shadowRoot;
  if (!root) return;

  const controls = document.createElement('div');
  controls.className = 'lc-controls';
  controls.innerHTML = `
    <div class="lc-slot lc-left">
      <button class="lc-button" data-cy="agentic-design-editor-undo" aria-label="Undo" title="Undo">${UNDO_ICON}<span>Undo</span></button>
      <button class="lc-button" data-cy="agentic-design-editor-redo" aria-label="Redo" title="Redo">${REDO_ICON}</button>
    </div>
    <div class="lc-slot lc-right">
      <button class="lc-button" data-cy="agentic-design-editor-zoom" aria-haspopup="menu" aria-label="Zoom options"><span></span>${CHEVRON}</button>
      <div class="lc-menu" role="menu" aria-label="Zoom options" hidden></div>
    </div>`;
  const [undo, redo, zoom] = controls.querySelectorAll('button');
  const label = zoom.querySelector('span')!;
  const menu = controls.querySelector<HTMLElement>('.lc-menu')!;

  const history = () => {
    const allowed = cesdk.feature.isEnabled(UNDO);
    undo.disabled = !allowed || !engine.editor.canUndo();
    redo.disabled = !allowed || !engine.editor.canRedo();
    // A turn locks the editor: no menu stays open over it.
    if (!allowed) menu.hidden = true;
  };
  const zoomLabel = () => {
    const level =
      engine.scene.get() === null ? NaN : engine.scene.getZoomLevel();
    label.textContent = Number.isFinite(level)
      ? `${Math.round(level * 100)}%`
      : '—';
  };
  undo.onclick = () => {
    if (!undo.disabled) engine.editor.undo();
  };
  redo.onclick = () => {
    if (!redo.disabled) engine.editor.redo();
  };

  const item = (text: string, run: () => unknown) => {
    const b = document.createElement('button');
    b.role = 'menuitem';
    b.textContent = text;
    b.onclick = () => {
      menu.hidden = true;
      void Promise.resolve(run()).catch(() => undefined);
    };
    return b;
  };
  const fillMenu = () => {
    const note = document.createElement('span');
    note.className = 'lc-note';
    note.textContent = `Now ${label.textContent}`;
    menu.replaceChildren(
      item('Zoom in', () => cesdk.actions.run('zoom.in')),
      item('Zoom out', () => cesdk.actions.run('zoom.out')),
      item('Fit page', () =>
        cesdk.actions.run('zoom.toPage', { page: 'first', autoFit: true })
      ),
      document.createElement('hr'),
      note,
      ...ZOOM_PRESETS.map((value) =>
        item(`${value}%`, () => cesdk.actions.run('zoom.toLevel', value / 100))
      )
    );
  };
  zoom.onclick = () => {
    if (menu.hidden) fillMenu();
    menu.hidden = !menu.hidden;
  };
  const slot = zoom.parentElement!;
  // As the app's zoom menu: a press anywhere else, the chat included, or Escape closes it.
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!menu.hidden && !event.composedPath().includes(slot))
        menu.hidden = true;
    },
    true
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || menu.hidden) return;
      menu.hidden = true;
      if (event.composedPath().includes(slot)) zoom.focus();
    },
    true
  );

  engine.editor.onHistoryUpdatedWithKind(history);
  engine.scene.onZoomLevelChanged(zoomLabel);
  // The lock (lock.ts) switches the undo feature off and on: follow it.
  new MutationObserver(history).observe(host, {
    attributes: true,
    attributeFilter: ['class']
  });

  // The area may come after the editor, or be built again: keep the controls first in it, so the SDK's menus stack above.
  const place = () => {
    if (controls.parentElement?.matches(CANVAS_AREA) && controls.isConnected)
      return;
    const area = root.querySelector(CANVAS_AREA);
    if (area && controls.parentElement !== area) area.prepend(controls);
  };
  new MutationObserver(place).observe(root, { childList: true, subtree: true });
  place();
  history();
  zoomLabel();
}
