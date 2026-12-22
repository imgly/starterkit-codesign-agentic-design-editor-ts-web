// Natural Earth land as the page's map tiles: downloaded once at a pinned version, checked, cut into cells at build.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Plugin } from 'vite';

import {
  CELL,
  STEP,
  TILES_PATH,
  cellsAround,
  encodeLine,
  type Level,
  type Tile
} from '../src/map-tiles.js';

export interface PinnedSource {
  url: string;
  sha256: string;
}

const NATURAL_EARTH =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson';

/** Natural Earth 5.1.2 (public domain, naturalearthdata.com): the files each level is cut from. */
export const SOURCES: Record<Level, PinnedSource[]> = {
  '10m': [
    {
      url: `${NATURAL_EARTH}/ne_10m_land.geojson`,
      sha256: '1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416'
    },
    {
      url: `${NATURAL_EARTH}/ne_10m_minor_islands.geojson`,
      sha256: '8c933ca7a4760256bdc46408355706e39764b0fa01c160c28888b90b4faec29f'
    }
  ],
  '50m': [
    {
      url: `${NATURAL_EARTH}/ne_50m_land.geojson`,
      sha256: 'e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b'
    }
  ]
};

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

/** The pinned file's text: from `dir` when it is there and intact, else downloaded and kept there. */
export async function cachedSource(
  dir: string,
  source: PinnedSource,
  fetcher: (url: string) => Promise<Response> = fetch
): Promise<string> {
  const file = join(dir, source.url.slice(source.url.lastIndexOf('/') + 1));
  const kept = await readFile(file, 'utf8').catch(() => undefined);
  if (kept !== undefined && sha256(kept) === source.sha256) return kept;
  const res = await fetcher(source.url);
  if (!res.ok)
    throw new Error(`map tiles: ${source.url} answered ${res.status}`);
  const text = await res.text();
  if (sha256(text) !== source.sha256)
    throw new Error(
      `map tiles: ${source.url} is not the pinned file (sha256 ${sha256(text)}, expected ${source.sha256})`
    );
  await mkdir(dir, { recursive: true });
  await writeFile(file, text);
  return text;
}

type Ring = [number, number][];

function clipRing(
  ring: Ring,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): Ring {
  for (const [ax, lim, sign] of [
    [0, x0, 1],
    [0, x1, -1],
    [1, y0, 1],
    [1, y1, -1]
  ] as const) {
    const out: Ring = [];
    for (let i = 0; i < ring.length; i++) {
      const c = ring[i],
        p = ring[(i - 1 + ring.length) % ring.length];
      const cIn = (c[ax] - lim) * sign >= 0,
        pIn = (p[ax] - lim) * sign >= 0;
      if (cIn !== pIn) {
        const t = (lim - p[ax]) / (c[ax] - p[ax]);
        const cut: [number, number] = [
          p[0] + (c[0] - p[0]) * t,
          p[1] + (c[1] - p[1]) * t
        ];
        cut[ax] = lim;
        out.push(cut);
      }
      if (cIn) out.push(c);
    }
    ring = out;
    if (ring.length === 0) break;
  }
  return ring;
}

/** The cell lines a rounded point lies on: set when any point merged into it lay exactly on one. */
interface OnLine {
  x?: number;
  y?: number;
}

/** The ring's edges as lines, leaving out each edge that runs along one of the cell's lines. */
function coastOf(ring: Ring, on: OnLine[]): Ring[] {
  const along = (i: number, j: number) =>
    (on[i].x !== undefined && on[i].x === on[j].x) ||
    (on[i].y !== undefined && on[i].y === on[j].y);
  const lines: Ring[] = [];
  let line: Ring | undefined;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length];
    if (along(i, (i + 1) % ring.length)) {
      line = undefined;
      continue;
    }
    if (line === undefined) {
      line = [a];
      lines.push(line);
    }
    line.push(b);
  }
  // A line that runs through the ring's first point is one line, not two.
  if (lines.length > 1) {
    const first = lines[0],
      last = lines[lines.length - 1];
    const end = last[last.length - 1];
    if (end[0] === first[0][0] && end[1] === first[0][1]) {
      lines.pop();
      lines[0] = [...last, ...first.slice(1)];
    }
  }
  return lines;
}

/** Land rings in degrees, cut into 10-degree cells and stored in integer steps of `step` degrees. */
export function tileRings(rings: Ring[], step: number): Map<string, Tile> {
  const tiles = new Map<string, Tile>();
  for (const ring of rings) {
    let west = 180,
      south = 90,
      east = -180,
      north = -90;
    for (const [x, y] of ring) {
      west = Math.min(west, x);
      east = Math.max(east, x);
      south = Math.min(south, y);
      north = Math.max(north, y);
    }
    for (const key of cellsAround({ west, south, east, north })) {
      const [cx, cy] = key.split('_').map(Number);
      const cut = clipRing(ring, cx, cy, cx + CELL, cy + CELL);
      const q: Ring = [];
      const on: OnLine[] = [];
      // Natural Earth cuts land at ±180 and -90, not quite exactly: those cuts are no coast either.
      const lineOf = (v: number, lo: number, edges: number[]) =>
        v === lo || v === lo + CELL
          ? v
          : edges.find((e) => Math.abs(v - e) < step / 2);
      const merge = (
        into: OnLine,
        x: number | undefined,
        y: number | undefined
      ) => {
        into.x ??= x;
        into.y ??= y;
      };
      for (const [x, y] of cut) {
        const p: [number, number] = [
          Math.round(x / step),
          Math.round(y / step)
        ];
        const prev = q[q.length - 1];
        if (prev === undefined || prev[0] !== p[0] || prev[1] !== p[1]) {
          q.push(p);
          on.push({});
        }
        merge(
          on[on.length - 1],
          lineOf(x, cx, [-180, 180]),
          lineOf(y, cy, [-90])
        );
      }
      while (
        q.length > 1 &&
        q[0][0] === q[q.length - 1][0] &&
        q[0][1] === q[q.length - 1][1]
      ) {
        q.pop();
        const last = on.pop()!;
        merge(on[0], last.x, last.y);
      }
      if (q.length < 3) continue;
      const tile = tiles.get(key) ?? { land: [], coast: [] };
      tile.land.push(encodeLine(q));
      tile.coast.push(...coastOf(q, on).map(encodeLine));
      tiles.set(key, tile);
    }
  }
  return tiles;
}

function ringsOf(geojson: string): Ring[] {
  const rings: Ring[] = [];
  for (const f of (
    JSON.parse(geojson) as {
      features: { geometry: { type: string; coordinates: unknown } }[];
    }
  ).features) {
    const g = f.geometry;
    const polygons = (
      g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]
    ) as Ring[][];
    for (const polygon of polygons) rings.push(...polygon);
  }
  return rings;
}

/** Every tile file and `index.json`, by path under the tiles folder. */
export async function buildTiles(
  cacheDir: string
): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const index: Record<string, string[]> = {};
  for (const level of Object.keys(SOURCES) as Level[]) {
    const rings: Ring[] = [];
    for (const source of SOURCES[level])
      rings.push(...ringsOf(await cachedSource(cacheDir, source)));
    const tiles = tileRings(rings, STEP[level]);
    index[level] = [...tiles.keys()].sort();
    for (const [key, tile] of tiles)
      files.set(`${level}/${key}.json`, JSON.stringify(tile));
  }
  files.set('index.json', JSON.stringify(index));
  return files;
}

/** Serves the tiles in dev and writes them into the build; the first run downloads Natural Earth. */
export function mapTiles(opts: { cacheDir: string }): Plugin {
  let files: Promise<Map<string, string>> | undefined;
  const load = () => {
    if (files === undefined) {
      files = buildTiles(opts.cacheDir);
      // Offline at the first request: the next one tries again.
      files.catch(() => (files = undefined));
    }
    return files;
  };
  const prefix = `/${TILES_PATH}/`;
  return {
    name: 'agentic-design-editor-map-tiles',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (!path.startsWith(prefix)) return next();
        load().then((all) => {
          const text = all.get(path.slice(prefix.length));
          if (text === undefined) {
            res.statusCode = 404;
            res.end();
            return;
          }
          res.setHeader('content-type', 'application/json');
          res.end(text);
        }, next);
      });
    },
    async generateBundle() {
      for (const [name, text] of await load())
        this.emitFile({
          type: 'asset',
          fileName: `${TILES_PATH}/${name}`,
          source: text
        });
    }
  };
}
