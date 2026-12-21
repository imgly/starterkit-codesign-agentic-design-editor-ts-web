// CE.SDK's editor, whose engine the agent's tools share; a scene swap is counted and fades back in, fitted.

import CreativeEditorSDK from '@cesdk/cesdk-js';
import { ENGINE_BASE_URL } from '../shared/src/config.js';
import { addEditorAssets } from '../shared/src/editor-modal/assets.js';
import { DesignEditorConfig } from '../shared/src/editor-modal/design-editor/plugin.js';

import { configureEditor, type EditorHost } from './editor-chrome.js';
import { themeEditor } from './editor-theme.js';
import { IMAGE_SOURCE } from './session.js';

const SWAPS = [
  'loadFromString',
  'loadFromArchiveURL',
  'loadFromURL',
  'create',
  'createFromImage'
] as const;

export interface Editor {
  cesdk: CreativeEditorSDK;
  /** Scene replacements since the page loaded. */
  sceneLoads(): number;
  fit(): void;
  /** Gives the top bar its title, File and Save, once the design is open. */
  connect(page: EditorHost): void;
}

export async function createEditor(
  host: HTMLDivElement,
  license: string
): Promise<Editor> {
  const cesdk = await CreativeEditorSDK.create(host, {
    license,
    baseURL: ENGINE_BASE_URL,
    // The export Worker refuses an upload's own scheme and drops the resolver behind it, so exports render on the main thread.
    featureFlags: { exportWorker: false },
    ui: {
      baseURL: `https://cdn.img.ly/packages/imgly/cesdk-js/${CreativeEditorSDK.version}/assets/ui/`
    }
  });
  // The executor asks whether video encodes; still designs only, so it asks without CE.SDK's dialog.
  const encodes = cesdk.actions.get('video.encode.checkSupport');
  if (encodes !== undefined)
    cesdk.actions.register('video.encode.checkSupport', () =>
      encodes({ dialog: false })
    );
  // First, so a kept Dark never shows the editor light while its libraries load.
  await themeEditor(cesdk, host);
  await cesdk.addPlugin(new DesignEditorConfig());
  // No "Undo" and "Redo" toasts beside the calm chat.
  cesdk.feature.disable([
    'ly.img.notifications.undo',
    'ly.img.notifications.redo'
  ]);
  // The agent's session registers the photos (session.ts), so its asset_search sees what this panel shows.
  await addEditorAssets(cesdk, { libraries: { images: [IMAGE_SOURCE] } });
  const connect = await configureEditor(cesdk, host);

  const fit = () => {
    void cesdk.actions
      .run('zoom.toPage', { page: 'first', autoFit: true })
      .catch(() => undefined);
  };

  let loads = 0;
  let settling: number | undefined;
  /** Hide the canvas at once, then fit and fade it back in after the scene settled. */
  const swapped = () => {
    loads += 1;
    host.classList.add('swapping');
    window.clearTimeout(settling);
    settling = window.setTimeout(() => {
      fit();
      requestAnimationFrame(() => host.classList.remove('swapping'));
    }, 60);
  };
  /** A load may start its new undo history before it resolves (a scene from a new image): watch from the call on. */
  const watchHistory = () => {
    let restarted = false;
    let done: (() => void) | undefined;
    const editor = cesdk.engine.editor;
    // An earlier edit's late event leaves something to undo; the new history has nothing.
    const stop = editor.onHistoryUpdatedWithKind(() => {
      if (editor.canUndo() || editor.canRedo()) return;
      restarted = true;
      done?.();
    });
    const wait = () =>
      new Promise<void>((resolve) => {
        // A guard, not a wait: the event comes within milliseconds.
        const cap = window.setTimeout(() => done?.(), 1000);
        done = () => {
          stop();
          window.clearTimeout(cap);
          resolve();
        };
        if (restarted) done();
      });
    return { wait, stop };
  };
  const scene = cesdk.engine.scene as unknown as Record<
    string,
    (...a: unknown[]) => unknown
  >;
  for (const fn of SWAPS) {
    const original = scene[fn]?.bind(cesdk.engine.scene);
    if (original === undefined) continue;
    scene[fn] = (...args: unknown[]) => {
      swapped();
      const history = watchHistory();
      let result: unknown;
      try {
        result = original(...args);
      } catch (err) {
        history.stop();
        throw err;
      }
      if (!(result instanceof Promise)) {
        history.stop();
        return result;
      }
      return result.then(
        async (value: unknown) => {
          await history.wait();
          return value;
        },
        (err: unknown) => {
          history.stop();
          throw err;
        }
      );
    };
  }

  return { cesdk, sceneLoads: () => loads, fit, connect };
}
