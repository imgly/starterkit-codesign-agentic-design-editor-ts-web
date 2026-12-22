// `agenticDesignEditor.drawMap`: the photobook's map of where the photos were taken, drawn as editable shapes.

import { mapPaths, mapView, orderByTime, routePath } from './map.js';
import { TILES_PATH, type Level, type Tile } from './map-tiles.js';
import type { PhotoFacts } from './photo-facts.js';
import type { ChatUploads } from './uploads.js';

/** The part of `engine.design` a map is drawn with. */
export interface MapDesign {
  create(
    spec: { type: string; name?: string; props: Record<string, unknown> },
    opts: { parent: number }
  ): Promise<number>;
  group(ids: number[]): Promise<number>;
  setProps(id: number, props: Record<string, unknown>): Promise<unknown>;
  getProps(id: number, keys: string[]): Promise<Record<string, unknown>>;
}

export interface DrawMapOptions {
  /** The page's block id. */
  page: number;
  /** The photos' uris, as the uploads source gave them. */
  photos: string[];
  /** The map's frame on the page, in the design's unit; the whole page when left out. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** A dashed line from photo to photo in the order they were taken; default true. */
  route?: boolean;
  /** The group's name; default `map`. */
  name?: string;
  land?: string;
  sea?: string;
  coast?: string;
  accent?: string;
}

export interface DrawMapResult {
  group: number;
  /** Each photo's dot on the page, in the order the photos were taken. */
  dots: { photo: string; x: number; y: number }[];
  /** The photos with no position, left off the map. */
  withoutGPS: string[];
  kmPerMm: number;
}

export interface MapDrawerDeps {
  /** `engine.design` as the running edit sees it. */
  design(): MapDesign;
  facts(uri: string): Promise<PhotoFacts | undefined>;
  /** A file under the build's tiles folder, parsed; `index.json` lists the tiles that exist. */
  fetchTile(path: string): Promise<unknown>;
}

const rgb = (hex: string, a = 1) => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
  a
});

const DOT = 1.8,
  STROKE = 0.3,
  TOL = 0.15;

export function mapDrawer(
  deps: MapDrawerDeps
): (opts: DrawMapOptions) => Promise<DrawMapResult> {
  let index: Promise<Record<Level, string[]>> | undefined;
  const tiles = new Map<string, Promise<Tile>>();
  const tile = (path: string) => {
    let t = tiles.get(path);
    if (t === undefined) {
      t = deps.fetchTile(path) as Promise<Tile>;
      t.catch(() => tiles.delete(path));
      tiles.set(path, t);
    }
    return t;
  };

  return async function drawMap(opts) {
    if (typeof opts?.page !== 'number')
      throw new Error(
        'drawMap: pass `page`, the block id of the page to draw on.'
      );
    if (!Array.isArray(opts.photos) || opts.photos.length === 0)
      throw new Error(
        "drawMap: pass `photos`, the uris of the person's photos."
      );
    const d = deps.design();
    const known = await Promise.all(
      opts.photos.map(async (photo) => ({
        photo,
        ...(await deps.facts(photo))
      }))
    );
    const placed = orderByTime(
      known.filter(
        (p): p is typeof p & { lat: number; lon: number } =>
          p.lat !== undefined && p.lon !== undefined
      )
    );
    if (placed.length === 0)
      throw new Error(
        'drawMap: no photo of these has GPS, so there is nothing to map: leave the map out.'
      );

    const lons = placed.map((p) => p.lon);
    if (Math.max(...lons) - Math.min(...lons) > 180)
      throw new Error(
        'drawMap: these photos lie on both sides of the 180th meridian, which the map cannot show: leave the map out.'
      );
    const x = opts.x ?? 0,
      y = opts.y ?? 0;
    let { width: W, height: H } = opts;
    if (W === undefined || H === undefined) {
      const size = await d.getProps(opts.page, ['width', 'height']);
      W ??= Number(size.width) - x;
      H ??= Number(size.height) - y;
    }
    if (!(W > 0 && H > 0 && Number.isFinite(W) && Number.isFinite(H)))
      throw new Error(
        "drawMap: the map needs a width and height above 0, in the page's unit."
      );
    const view = mapView(placed, { width: W, height: H });
    if (index === undefined) {
      const loading = deps.fetchTile('index.json') as Promise<
        Record<Level, string[]>
      >;
      index = loading;
      loading.catch(() => {
        if (index === loading) index = undefined;
      });
    }
    const present = new Set((await index)[view.level]);
    const paths = mapPaths(
      view,
      await Promise.all(
        view.cells
          .filter((key) => present.has(key))
          .map((key) => tile(`${view.level}/${key}.json`))
      ),
      { tol: TOL }
    );

    const land = opts.land ?? '#E3D8BF',
      sea = opts.sea ?? '#F2ECDF',
      coast = opts.coast ?? '#1F7A80',
      accent = opts.accent ?? '#E4572E';
    const parts: number[] = [];
    const add = async (
      name: string,
      shape: Record<string, unknown>,
      look: Record<string, unknown>,
      box = { x, y, w: W, h: H }
    ) =>
      parts.push(
        await d.create(
          {
            type: 'graphic',
            name,
            props: {
              position: { x: box.x, y: box.y },
              width: box.w,
              height: box.h,
              shape,
              ...look
            }
          },
          { parent: opts.page }
        )
      );
    const path = (p: string) => ({
      type: 'vector_path',
      vector_path: { path: p, width: W, height: H }
    });
    const solid = (c: string) => ({
      fill: { type: 'color', color: { value: rgb(c) } }
    });
    // Round joins: mitred ones throw long spikes off a ragged coast.
    const pen = (c: string, width: number, a = 1) => ({
      fill: { enabled: false },
      stroke: {
        enabled: true,
        color: rgb(c, a),
        width,
        cornerGeometry: 'Round'
      }
    });

    await add('sea', { type: 'rect' }, solid(sea));
    if (paths.land !== '') {
      for (const [width, a] of [
        [STROKE * 22, 0.18],
        [STROKE * 12, 0.32]
      ]) {
        const ring = paths.coast(width / 2);
        if (ring === '') continue;
        await add('coast', path(ring), pen(coast, width, a));
        await add('coast', path(ring), pen(sea, width - STROKE * 1.6));
      }
      await add('land', path(paths.land), solid(land));
      const edge = paths.coast(STROKE / 2);
      if (edge !== '') await add('coast', path(edge), pen(coast, STROKE));
    }
    const xy = placed.map((p) => view.project(p.lon, p.lat));
    if (opts.route !== false) {
      const dash = routePath(xy, DOT);
      if (dash !== '') await add('route', path(dash), pen(accent, DOT * 0.45));
    }
    for (const [px, py] of xy) {
      await add('dot', { type: 'ellipse' }, pen(accent, DOT * 0.3), {
        x: x + px - DOT * 1.9,
        y: y + py - DOT * 1.9,
        w: DOT * 3.8,
        h: DOT * 3.8
      });
      await add('dot', { type: 'ellipse' }, solid(accent), {
        x: x + px - DOT,
        y: y + py - DOT,
        w: DOT * 2,
        h: DOT * 2
      });
    }
    const group = await d.group(parts);
    await d.setProps(group, { name: opts.name ?? 'map' });
    const r1 = (v: number) => Math.round(v * 10) / 10;
    return {
      group,
      dots: placed.map((p, i) => ({
        photo: p.photo,
        x: r1(x + xy[i][0]),
        y: r1(y + xy[i][1])
      })),
      withoutGPS: known
        .filter((p) => p.lat === undefined || p.lon === undefined)
        .map((p) => p.photo),
      kmPerMm: Math.round(view.kmPerMm * 1000) / 1000
    };
  };
}

/** `agenticDesignEditor.drawMap` for the agent's edit code: it runs in this page, whichever runner runs the code. */
export function drawMapFor(
  engine: object,
  uploads: () => ChatUploads | undefined
): ReturnType<typeof mapDrawer> {
  const drawMap = mapDrawer({
    // The session gives the editor's engine `design`, and swaps in its tracked copy for each edit.
    design: () => (engine as { design: MapDesign }).design,
    facts: async (uri) => {
      const library = uploads();
      if (library === undefined)
        throw new Error(
          'drawMap: the uploads did not load, so no photo has a position: leave the map out.'
        );
      return library.facts(uri);
    },
    fetchTile: async (path) => {
      const res = await fetch(
        new URL(`${TILES_PATH}/${path}`, document.baseURI)
      ).catch(() => {
        throw new Error(
          'drawMap: the map tiles did not load: leave the map out.'
        );
      });
      if (!res.ok)
        throw new Error(
          `drawMap: the map tiles did not load (${res.status}): leave the map out.`
        );
      return res.json().catch(() => {
        throw new Error(
          'drawMap: the map tiles did not load: leave the map out.'
        );
      });
    }
  });
  return drawMap;
}
