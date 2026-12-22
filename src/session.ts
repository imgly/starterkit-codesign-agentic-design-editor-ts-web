// One design, the one in the editor: the CoDesign tools run on the editor's own engine, and every export is charged.

import type CreativeEditorSDK from '@cesdk/cesdk-js';
import {
  cesdkDemo,
  googleFonts,
  prepareCoDesign,
  type CoDesign,
  type UploadExportRequest
} from '@imgly/codesign-sdk';
import {
  browserExecutor,
  type EditScope,
  type EditIsolation
} from '@imgly/codesign-sdk/browser';
import { ENGINE_BASE_URL } from '../shared/src/config.js';
import { billingProxyURL } from '../shared/src/licence.js';
import type { GatewaySession } from '../shared/src/page/session.js';

import { UPLOADS_PLUGIN, uploadsPlugin, type ChatUploads } from './uploads.js';

/** CE.SDK's sample photos: the editor's Images panel and the agent's asset search share this one source. */
export const IMAGE_SOURCE = 'ly.img.image';

/** Plugins the page starts without, by name. */
const OPTIONAL = ['ly.img.codesign.cesdk-catalogues', UPLOADS_PLUGIN];

/** One executor and one uploads source per editor: a second open on the same engine (a retry) reuses them. */
const opened = new WeakMap<
  object,
  {
    executor: ReturnType<typeof browserExecutor>;
    uploads: ReturnType<typeof uploadsPlugin>;
  }
>();

export interface OneDesign {
  /** The canvas as the agent works on it: its tools and its billed exports. It saves the person's changes before every call. */
  codesign: CoDesign;
  /** The upload library, for images attached in the chat; none when it did not load. */
  uploads(): ChatUploads | undefined;
}

/** The agent on the design that is on the canvas now; call it after that design is loaded. */
export async function openOneDesign(
  cesdk: CreativeEditorSDK,
  onExport: (file: UploadExportRequest) => void,
  /** Where model calls, images and export charges go, and the bearer for each (`startSession`). */
  session: GatewaySession,
  /** Where the agent's edit code runs, the page functions it may call (`agenticDesignEditor.drawMap`). */
  edits: {
    isolation: EditIsolation;
    scope: EditScope;
  }
): Promise<OneDesign> {
  const held = opened.get(cesdk.engine);
  const uploads = held?.uploads ?? uploadsPlugin();
  const executor =
    held?.executor ??
    browserExecutor({
      engine: cesdk.engine,
      // Every export, the agent's and the File menu's, is claimed at the backend before it is delivered.
      metering: {
        // The billing proxy charges exports when the build names one; the Worker needs it absolute.
        baseURL: new URL(
          billingProxyURL() ?? session.meteringBaseURL,
          location.href
        ).href,
        bearer: session.getToken
      },
      isolation: edits.isolation,
      editScope: edits.scope,
      // Registered here, not by the editor: the agent searches only the sources these add.
      plugins: [
        uploads,
        googleFonts(),
        cesdkDemo({ include: [IMAGE_SOURCE], baseURL: ENGINE_BASE_URL })
      ],
      optionalPlugins: OPTIONAL
    });
  opened.set(cesdk.engine, { executor, uploads });
  const codesign = prepareCoDesign({
    conversation: 'agentic-design-editor',
    executors: executor,
    plugins: [],
    // The judge loop records its verdict: edits clear it, and `export` notes a design it does not cover.
    scorecard: true,
    // asset_generate: a generated image is kept by the uploads source, like a photo the person added.
    gateway: {
      baseURL: session.gatewayBaseURL,
      bearer: session.getToken
    },
    uploadExport: async (file) => {
      onExport(file);
      return {
        note: 'The file is in the chat as a download card for the person.'
      };
    }
  });
  // Starts the executor now, so the upload library is ready, and saves what the canvas shows as the design's first version.
  await codesign.handshake();
  return { codesign, uploads: uploads.library };
}
