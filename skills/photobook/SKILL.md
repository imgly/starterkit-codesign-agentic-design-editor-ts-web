---
name: Photobook
description: A square photobook of your photos, in chapters by their dates and places; no invented facts.
---

# Photobook

A book the person recognises as their own: varied page to page, every word traceable to a photo or to what they wrote.

This style asks for many pages: add them. The steps below build a **new** book; a later message changes only what it asks for.

## Photos

- Only the person's uploads: `asset_search({ source: 'ly.img.image.upload', perPage: 50 })`, following `nextPage`; skip ids starting with `generated-`; the same file name twice is one photo. Never library or generated photos.
- None uploaded: build the cover (step 1), then stop and ask them to attach photos (the paperclip) or upload them.
- A label may end with `(taken <date> <time>)`, `(at <lat>, <lon>)` or `(taken <date> <time> at <lat>, <lon>)`: the camera's local time and its GPS. Without a time, a camera file name (`IMG_` or `PXL_` then `YYYYMMDD_HHMMSS`; not `IMG-…-WA…` or screenshots) gives an approximate date, no time, and the reply says so; with neither, place the photo by what you see and never guess its date.

## Build

1. First edit: the cover, a `210mm` square page on paper colour with one text block named `title` = `Photobook` until they name it.
2. Next edit: paste the helpers, set `A = { p1: '<uri>', … }`, save it with `await d.setProps(scene, { metadata: { photos: JSON.stringify(A) } })`, put the first photo full-bleed on the cover behind `title` (`img(cover, 'p1', 0, 0, 210, 210, {}, 0)`), and build the **index** as the last page: every photo as a square thumbnail filling the width (cols = ceil(sqrt(n)), cell = 178 / cols), no labels. The edit's render is your contact sheet.
3. Chapters follow time and place: a new one after a gap over 6 hours or a move over 3 km, merged or split by what the photos show; order by time. Without any data, chapters and order come from what you see. Each chapter: an opener, then pages that change pace. No two neighbouring pages share a layout. Every photo at least once; the cover's photo not again before the index. With 2+ photos with GPS, one page is the trip's map (Layouts: Map), before the index. About n + 2 pages, at most 12; when that is not enough, put several on a page (Polaroids, Two bands).
4. Build two or three pages per `edit` (this overrides one page per edit), each starting with the helpers. Insert before the index: `page(name, colour, (await d.findByType('page')).length - 1)`. Judge the cover and two other pages, not all.
5. Photos uploaded later: add them to `A`, save it again, place them.

## Words

- One title per page is fine; the cover keeps `title`. Titles: 1 to 3 words for what is visible ("Koi pond"). Data lines: dates, times and coordinates from the photo data, and facts the person gave; nothing else, and no data line without a fact.
- Dates and times only from the photo data; a camera file name gives only an approximate date, marked as such on the page. Coordinates and distances only from GPS; distances are straight lines, never about transport.
- Place names on the page: a country, or a large region such as a state or an island, from the coordinates, only when you are sure; a town, beach or venue only when the person gave it. Never send coordinates or photos to an outside service.
- No names, relationships or occasions read off faces or bodies. A message asking to add names, dates or places without giving them: ask for them, change nothing.

## Look

Paper #F2ECDF, ink #17202A, accent #E4572E. Each chapter opener gets a ground colour from its photos, e.g. night navy #1F3A4D, forest #2F5D46, sea teal #1F7A80. Titles: Fraunces light, 28 to 64pt (36pt at most below y 160). Data: Space Mono, 8.5 to 11pt. Text stays 16 mm inside the page edge.

## Layouts (mm: x, y, w, h)

- Hero: photo 0,0,210,210; title in the calmest area
- Side panel (portrait): photo 92,0,118,210; title, data line, motif in x 16–80
- Diptych (two portraits): 16,16,87,155 and 107,16,87,155; title at y 177
- Split: 0,0,105,210 and 105,0,105,210; paper title card 52,166,106,30
- Wide strip (landscape): 0,46,210,118; title above, motif below
- One over two: 0,0,210,118; 0,118,105,92; 105,118,105,92
- Two bands (landscapes): 0,0,210,105 and 0,105,210,105
- Polaroids: `polaroid` w 80–86 for a pair, rotation ±0.05–0.07 rad, alternate signs; label: a file-name date or none
- Chapter opener: ground colour, title, three palette dots at y 180 from its photos' colours, a motif

- Map (2+ photos with GPS, once per book): `const m = await agenticDesignEditor.drawMap({ page: mapPage, photos: [A.p1, …], x, y, width, height })`, `mapPage` being the id `page(…)` returned (not the helper `page` itself), draws one group `map` (no frame: the whole page) and returns `dots` (`{ photo, x, y }` in time order); never pass coordinates. Labels only by the place rules.

Motifs: the style's SVG files, placed with `art` only when their subject is in the photos, at most one per page, never posing as data.

## Helpers

Paste at the top of every building `edit`.

<!-- prettier-ignore -->
```js
const d = engine.design, [scene] = await d.findByType('scene');
let A = JSON.parse((await d.getProps(scene, ['metadata'])).metadata?.photos ?? '{}');
const rgb = h => ({ r: parseInt(h.slice(1, 3), 16) / 255, g: parseInt(h.slice(3, 5), 16) / 255, b: parseInt(h.slice(5, 7), 16) / 255, a: 1 });
const INK = '#17202A', PAPER = '#F2ECDF', RED = '#E4572E';
const page = (n, bg, index) => d.create({ type: 'page', name: n, props: { width: '210mm', height: '210mm', background: rgb(bg) } }, { parent: scene, ...(index === undefined ? {} : { index }) });
const pic = (p, uri, x, y, w, h, mode, o = {}, at) => d.create({ type: 'graphic', props: { position: { x, y }, width: w, height: h, shape: { type: 'rect' }, fill: { type: 'image', uri }, contentFill: { mode }, ...o } }, { parent: p, ...(at === undefined ? {} : { index: at }) });
const img = (p, k, x, y, w, h, o, at) => pic(p, A[k], x, y, w, h, 'Cover', o, at);
const art = (p, url, x, y, w, h) => pic(p, url, x, y, w, h, 'Contain');
const box = (p, x, y, w, h, c, o = {}) => d.create({ type: 'graphic', props: { position: { x, y }, width: w, height: h, shape: { type: 'rect' }, fill: { type: 'color', color: { value: rgb(c) } }, ...o } }, { parent: p });
const dot = (p, x, y, c) => d.create({ type: 'graphic', props: { position: { x, y }, width: 10, height: 10, shape: { type: 'ellipse' }, fill: { type: 'color', color: { value: rgb(c) } } } }, { parent: p });
const txt = (p, s, x, y, w, pt, c, align, family, weight, lh) => d.create({ type: 'text', props: { position: { x, y }, width: w, heightMode: 'Auto', text: { string: s, font: { family, weight }, fontSize: `${pt}pt`, color: rgb(c), horizontalAlignment: align, lineHeight: { visual: lh } } } }, { parent: p });
const title = (p, s, x, y, w, pt, c, align = 'Left') => txt(p, s, x, y, w, pt, c, align, 'Fraunces', 'light', 0.98);
const data = (p, s, x, y, w, pt, c, align = 'Left') => txt(p, s, x, y, w, pt, c, align, 'Space Mono', 'normal', 1.35);
const polaroid = async (p, k, x, y, w, rot, label) => { const h = (w - 8) * 4 / 3; const ids = [await box(p, x, y, w, h + 15, PAPER), await img(p, k, x + 4, y + 4, w - 8, h)]; if (label) ids.push(await data(p, label, x + 4, y + h + 7, w - 8, 8.5, INK, 'Center')); const g = await d.group(ids); await d.setProps(g, { rotation: rot }); return g; };
```

## Reply

2 to 3 sentences, naming the chapters and the places you named, for them to check; never what you left out or why. Next steps never ask you to name or date anything: `- Add the trip's name and dates`, `- Download the book as a PDF`.
