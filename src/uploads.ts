// The person's uploads and the agent's generated images as one session source, so the agent finds them; kept in Cache
// Storage as `agentic-design-editor-upload:<id>`.

import type {
  AssetDefinition,
  AssetQueryData,
  AssetResult
} from '@cesdk/cesdk-js';
import type { UploadFileOptions } from '@imgly/codesign-sdk';
import type { EnginePlugin } from '@cesdk/cesdk-js';
import { UPLOAD_SOURCE_ID as UPLOAD_SOURCE } from '../shared/src/editor-modal/assets.js';

import { labelWithFacts, photoFacts, type PhotoFacts } from './photo-facts.js';

const factsOf = async (blob: Blob): Promise<PhotoFacts> =>
  photoFacts(new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer()));
const keptFacts = (meta: AssetDefinition['meta']): PhotoFacts => ({
  ...(typeof meta?.taken === 'string' ? { taken: meta.taken } : {}),
  ...(typeof meta?.lat === 'number' && typeof meta?.lon === 'number'
    ? { lat: meta.lat, lon: meta.lon }
    : {})
});

export const UPLOAD_SCHEME = 'agentic-design-editor-upload';
export const UPLOADS_PLUGIN = 'ly.img.codesign.agentic-design-editor-uploads';

const CACHE = 'agentic-design-editor-uploads';
const INDEX = '/uploads.json';
const keyOf = (id: string) => `/uploads/${encodeURIComponent(id)}`;
const own = (id: string) => `${UPLOAD_SCHEME}:${encodeURIComponent(id)}`;

const words = (a: AssetDefinition, locale: string): string =>
  [
    a.label?.[locale] ?? Object.values(a.label ?? {})[0] ?? '',
    ...(a.tags?.[locale] ?? Object.values(a.tags ?? {})[0] ?? []),
    a.meta?.filename ?? ''
  ]
    .join(' ')
    .toLowerCase();

/** The SDK refuses an image asset without its pixel size. */
async function sizeOf(
  blob: Blob,
  meta: AssetDefinition['meta']
): Promise<{ width: number; height: number }> {
  if (Number(meta?.width) > 0 && Number(meta?.height) > 0) {
    return { width: Number(meta!.width), height: Number(meta!.height) };
  }
  // An <img> also decodes SVG, which createImageBitmap refuses.
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The editor resolves a kept upload's uri from the first load on, before the session adds its sources: a reloaded design's photos. */
export function uploadSchemePlugin(): EnginePlugin {
  return {
    name: `${UPLOADS_PLUGIN}.scheme`,
    version: '1',
    async initialize({ engine }) {
      const cache = await caches.open(CACHE);
      const prefix = `${UPLOAD_SCHEME}:`;
      engine.editor.setURIResolverAsync(async (uri, fallback) => {
        if (!uri.startsWith(prefix)) return fallback(uri);
        const kept = await cache.match(
          keyOf(decodeURIComponent(uri.slice(prefix.length)))
        );
        return kept === undefined
          ? fallback(uri)
          : URL.createObjectURL(await kept.blob());
      });
    }
  };
}

/** The source each engine got: a second session on that engine adds the same one again, so the session sees it. */
const added = new WeakMap<object, object>();

export interface ChatUploads {
  attach(file: File): Promise<AssetDefinition>;
  resolve(uri: string): Promise<string | undefined>;
  /** The date and position kept for an upload's uri; none for any other uri. */
  facts(uri: string): Promise<PhotoFacts>;
  getSupportedMimeTypes(): string[];
  /** Keeps a file a design needs (an opened archive's image or font) without listing it; answers its uri. */
  keepFile(bytes: Uint8Array, mimeType: string): Promise<string>;
}

/** The plugin, and the page's own door to the library it set up; none until it ran. */
export function uploadsPlugin(): EnginePlugin & {
  library(): ChatUploads | undefined;
} {
  let library: ChatUploads | undefined;
  return {
    library: () => library,
    name: UPLOADS_PLUGIN,
    version: '1',
    async initialize({ engine }) {
      const asset = engine.asset;
      const first = added.get(engine);
      if (first !== undefined) {
        if (asset.findAllSources().includes(UPLOAD_SOURCE))
          asset.removeSource(UPLOAD_SOURCE);
        asset.addSource(first as Parameters<typeof asset.addSource>[0]);
        library = first as ChatUploads;
        return;
      }

      const cache = await caches.open(CACHE);
      const urls = new Map<string, string>();
      const urlOf = async (id: string): Promise<string | undefined> => {
        const known = urls.get(id);
        if (known !== undefined) return known;
        const res = await cache.match(keyOf(id));
        if (res === undefined) return undefined;
        const url = URL.createObjectURL(await res.blob());
        urls.set(id, url);
        return url;
      };
      const kept: AssetDefinition[] =
        (await (await cache.match(INDEX))?.json().catch(() => [])) ?? [];
      for (const a of kept) {
        const thumb = await urlOf(a.id);
        if (thumb !== undefined) a.meta = { ...a.meta, thumbUri: thumb };
      }
      // Newest first; a search waits for an upload still being kept.
      let assets: Promise<AssetDefinition | undefined>[] = kept.map((a) =>
        Promise.resolve(a)
      );
      const list = async () =>
        (await Promise.all(assets)).filter(
          (a): a is AssetDefinition => a !== undefined
        );
      const saveIndex = async () =>
        cache.put(INDEX, new Response(JSON.stringify(await list())));

      const keep = async (
        definition: AssetDefinition
      ): Promise<AssetDefinition | undefined> => {
        const from = definition.meta?.uri;
        if (typeof from !== 'string') return undefined;
        try {
          const blob = await (await fetch(from)).blob();
          const size = await sizeOf(blob, definition.meta);
          const facts = await factsOf(blob);
          await cache.put(keyOf(definition.id), new Response(blob));
          urls.set(definition.id, from);
          return {
            ...definition,
            meta: {
              ...definition.meta,
              ...size,
              ...facts,
              uri: own(definition.id),
              thumbUri: from
            }
          };
        } catch (err) {
          console.warn('agentic design editor: an upload was not kept', err);
          return undefined;
        }
      };
      /** CE.SDK places a fresh upload (a drop, Replace) by its `blob:` url, which no saved design may keep. */
      const durable = async (a: AssetResult): Promise<AssetResult> => {
        if (a.meta?.uri?.startsWith(`${UPLOAD_SCHEME}:`)) return a;
        const done = (await list()).find((k) => k.id === a.id);
        return done === undefined
          ? a
          : { ...a, meta: { ...a.meta, ...done.meta } };
      };

      const store = async (
        file: File,
        id: string,
        name: string,
        meta?: AssetDefinition['meta']
      ): Promise<AssetDefinition> => {
        const size = await sizeOf(file, meta);
        const facts = await factsOf(file);
        await cache.put(keyOf(id), new Response(file));
        const thumb = URL.createObjectURL(file);
        urls.set(id, thumb);
        const definition: AssetDefinition = {
          id,
          label: { en: name },
          meta: {
            uri: own(id),
            thumbUri: thumb,
            mimeType: file.type,
            filename: file.name,
            ...size,
            ...facts
          }
        };
        assets = [Promise.resolve(definition), ...assets];
        await saveIndex();
        asset.assetSourceContentsChanged(UPLOAD_SOURCE);
        return definition;
      };

      const mimeTypes = asset.findAllSources().includes(UPLOAD_SOURCE)
        ? asset.getSupportedMimeTypes(UPLOAD_SOURCE)
        : ['image/jpeg', 'image/png', 'image/webp'];
      // Only now: a failure above leaves the editor's own upload source in place.
      if (asset.findAllSources().includes(UPLOAD_SOURCE)) {
        asset.removeSource(UPLOAD_SOURCE);
      }
      const source = {
        id: UPLOAD_SOURCE,
        getSupportedMimeTypes: () => mimeTypes,
        async findAssets(q: AssetQueryData) {
          const locale = q.locale ?? 'en';
          const asked = (q.query ?? '')
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter((w) => w.length > 1);
          const all = await list();
          const shown =
            asked.length === 0
              ? all
              : all.filter((a) =>
                  asked.some((w) => words(a, locale).includes(w))
                );
          const start = q.page * q.perPage;
          return {
            assets: shown.slice(start, start + q.perPage).map((a) => ({
              ...a,
              label: labelWithFacts(
                a.label?.[locale] ?? a.meta?.filename ?? '',
                keptFacts(a.meta)
              ),
              tags: a.tags?.[locale]
            })),
            currentPage: q.page,
            total: shown.length,
            ...(start + q.perPage < shown.length
              ? { nextPage: q.page + 1 }
              : {})
          };
        },
        addAsset(definition: AssetDefinition) {
          const done = keep(definition);
          assets = [done, ...assets];
          void done.then(async () => {
            await saveIndex();
            asset.assetSourceContentsChanged(UPLOAD_SOURCE);
          });
        },
        // The bytes stay: a saved design may still show the photo.
        removeAsset(id: string) {
          assets = assets.map((p) =>
            p.then((a) => (a?.id === id ? undefined : a))
          );
          void saveIndex().then(() =>
            asset.assetSourceContentsChanged(UPLOAD_SOURCE)
          );
        },
        applyAsset: async (a) => asset.defaultApplyAsset(await durable(a)),
        applyAssetToBlock: async (a, block) =>
          asset.defaultApplyAssetToBlock(await durable(a), block),
        /** A file the agent generated: kept like an upload, so it survives a reload and the editor's Uploads show it. */
        uploadFile: (file: File, opts: UploadFileOptions) =>
          store(
            file,
            `generated-${crypto.randomUUID()}`,
            opts.label ?? file.name,
            {
              width: opts.width,
              height: opts.height
            }
          ),
        async keepFile(bytes: Uint8Array, mimeType: string) {
          const id = `file-${crypto.randomUUID()}`;
          await cache.put(
            keyOf(id),
            new Response(new Blob([bytes as BlobPart], { type: mimeType }))
          );
          return own(id);
        },
        /** An image attached in the chat: kept like an upload. */
        attach: (file: File) =>
          store(file, `chat-${crypto.randomUUID()}`, file.name),
        async facts(uri: string) {
          return keptFacts(
            (await list()).find((a) => a.meta?.uri === uri)?.meta
          );
        },
        async resolve(uri: string) {
          const prefix = `${UPLOAD_SCHEME}:`;
          if (!uri.startsWith(prefix)) return undefined;
          return urlOf(decodeURIComponent(uri.slice(prefix.length)));
        }
      } as Parameters<typeof asset.addSource>[0] & ChatUploads;
      added.set(engine, source);
      asset.addSource(source);
      library = source;
    }
  };
}
