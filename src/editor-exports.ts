// Every file the editor can export is made by CoDesign, which charges it: CE.SDK's own export path is replaced.

import type CreativeEditorSDK from '@cesdk/cesdk-js';

import { fileNameFor } from './file-name.js';
import type { EditorHost } from './editor-chrome.js';

const FORMATS: Record<string, { format: string; extension: string }> = {
  'image/png': { format: 'png', extension: 'png' },
  'image/jpeg': { format: 'jpeg', extension: 'jpg' },
  'image/webp': { format: 'webp', extension: 'webp' },
  'application/pdf': { format: 'pdf', extension: 'pdf' }
};

export type Deliver = (
  bytes: Uint8Array,
  mimeType: string,
  fileName: string
) => void;

/** Hands the file to the browser as a download. */
export const downloadBytes: Deliver = (bytes, mimeType, fileName) => {
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: mimeType })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/** Call after the editor plugin: it registers `exportDesign`, `exportScene` and CE.SDK's own `saveScene` on CE.SDK's own, uncharged export. */
export function chargeEditorExports(
  cesdk: CreativeEditorSDK,
  page: () => Pick<EditorHost, 'title' | 'codesign'> | undefined,
  deliver: Deliver = downloadBytes
): void {
  const fail = (err: unknown) => {
    console.error('agentic design editor: the export failed', err);
    cesdk.ui.showNotification({
      type: 'error',
      message: 'The file could not be made. Try again.'
    });
  };
  const make = async (
    format: string,
    mimeType: string,
    extension: string
  ): Promise<void> => {
    const host = page();
    if (host === undefined) return;
    try {
      const bytes = await host.codesign().export(format as 'png');
      deliver(bytes, mimeType, fileNameFor(host.title(), extension));
    } catch (err) {
      fail(err);
    }
  };

  cesdk.actions.register(
    'exportDesign',
    async (options?: { mimeType?: string }) => {
      const choice = FORMATS[options?.mimeType ?? 'image/png'];
      if (choice === undefined) return fail(options?.mimeType);
      await make(
        choice.format,
        options?.mimeType ?? 'image/png',
        choice.extension
      );
    }
  );
  // Save (Mod+S), the scene and the archive downloads are the editable file, which CoDesign makes.
  for (const id of ['saveScene', 'exportScene'])
    cesdk.actions.register(id, () =>
      make('imgly', 'application/octet-stream', 'imgly')
    );
}
