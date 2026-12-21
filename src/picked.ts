// The composer's pills: what the person selected on the canvas, carried to the agent with the next message.

import { morePill, selectionPill } from './chat/view.js';
import {
  pickedKind,
  pickedLabel,
  pillsFor,
  type Picked
} from './chat/selection.js';

/** The engine calls the pills read; a subset of CE.SDK's `CreativeEngine`. */
export interface SelectionEngine {
  block: {
    findAllSelected(): number[];
    isValid(id: number): boolean;
    getKind(id: number): string;
    getType(id: number): string;
    getString(id: number, property: string): string;
    getFill(id: number): number | null;
    supportsFill(id: number): boolean;
    onSelectionChanged(callback: () => void): () => void;
  };
  editor: {
    onHistoryUpdatedWithKind(callback: (kind: string) => void): () => void;
  };
}

export interface ComposerSelection {
  /** The elements the message carries; the pills then leave until the person selects again. */
  take(): Picked[];
  /** No element waits to go with the next message. */
  empty(): boolean;
  /** When the agent is done: pills of elements it removed go; what it left selected is no pill. */
  settle(): void;
  /** The elements of a message that was not sent, back as pills (those still on the canvas). */
  giveBack(picked: readonly Picked[]): void;
}

const LEAVE_MS = 140;
const AFTER_INPUT_MS = 400;
const SCHEMES = /^(https?|blob|data):/;

export function composerSelection(els: {
  list: HTMLElement;
  engine: SelectionEngine;
  /** While the agent works, its own selections and edits leave the pills alone. */
  busy(): boolean;
  /** Whether the person is selecting right now (`personInput`): a selection our code or the agent makes is no pill. */
  person(): boolean;
  /** An upload's displayable URL. */
  thumbnail(uri: string): Promise<string | undefined>;
}): ComposerSelection {
  const { list, engine, busy, person, thumbnail } = els;
  let picked: Picked[] = [];

  const fillOf = (id: number) =>
    engine.block.supportsFill(id) ? engine.block.getFill(id) : null;
  const fillType = (id: number): string => {
    const fill = fillOf(id);
    return fill === null ? '' : engine.block.getType(fill);
  };
  const describe = (id: number): Picked | undefined => {
    const type = engine.block.getType(id);
    if (type.endsWith('/scene')) return undefined;
    const kind = pickedKind(engine.block.getKind(id), type, fillType(id));
    const text = type.endsWith('/text')
      ? engine.block.getString(id, 'text/text')
      : undefined;
    return { id, kind, label: pickedLabel(kind, text) };
  };
  const imageOf = (id: number): Promise<string | undefined> | undefined => {
    try {
      const fill = fillOf(id);
      if (fill === null) return undefined;
      const uri = engine.block.getString(fill, 'fill/image/imageFileURI');
      if (uri === '') return undefined;
      return SCHEMES.test(uri) ? Promise.resolve(uri) : thumbnail(uri);
    } catch {
      return undefined;
    }
  };

  const leave = (node: Element) => {
    node.classList.add('leaving');
    window.setTimeout(() => node.remove(), LEAVE_MS);
  };
  /** Pills that stay keep their node, so only the ones that come or go move. */
  const render = () => {
    const { shown, more } = pillsFor(picked);
    const keep = new Set(shown.map((p) => `${p.id}:${p.label}`));
    const present = new Map<string, Element>();
    for (const node of list.querySelectorAll(':scope > .pill:not(.leaving)')) {
      const key =
        node instanceof HTMLElement && !node.classList.contains('more')
          ? `${node.dataset.block}:${node.querySelector('.pill-label')?.textContent}`
          : '';
      if (keep.has(key) && !present.has(key)) present.set(key, node);
      else leave(node);
    }
    let after: Element | null = null;
    for (const p of shown) {
      const key = `${p.id}:${p.label}`;
      const node =
        present.get(key) ??
        selectionPill(p, p.kind === 'image' ? imageOf(p.id) : undefined, () => {
          picked = picked.filter((q) => q.id !== p.id);
          render();
        });
      list.insertBefore(
        node,
        after === null ? list.firstChild : after.nextSibling
      );
      after = node;
    }
    if (more > 0) {
      const node = morePill(picked.slice(shown.length));
      list.insertBefore(
        node,
        after === null ? list.firstChild : after.nextSibling
      );
    }
    list.hidden = picked.length === 0 && list.querySelector('.pill') === null;
    if (picked.length === 0)
      window.setTimeout(() => {
        if (picked.length === 0) list.hidden = true;
      }, LEAVE_MS);
  };

  const read = () => {
    picked = engine.block
      .findAllSelected()
      .filter((id) => engine.block.isValid(id))
      .map(describe)
      .filter((p): p is Picked => p !== undefined);
    render();
  };
  engine.block.onSelectionChanged(() => {
    if (!busy() && person()) read();
  });
  // A hand edit renames a text or deletes a block: the pills follow, without taking up a selection they do not show.
  engine.editor.onHistoryUpdatedWithKind(() => {
    if (busy()) return;
    picked = picked
      .filter((p) => engine.block.isValid(p.id))
      .map((p) => describe(p.id) ?? p);
    render();
  });

  return {
    take() {
      const out = picked;
      picked = [];
      render();
      return out;
    },
    empty: () => picked.length === 0,
    settle() {
      picked = picked.filter((p) => engine.block.isValid(p.id));
      render();
    },
    giveBack(back) {
      const ids = new Set(picked.map((p) => p.id));
      picked = [
        ...back.filter((p) => !ids.has(p.id) && engine.block.isValid(p.id)),
        ...picked
      ];
      render();
    }
  };
}

/** True while the person has a pointer down on the editor, and a moment after a pointer or key: the selections made then are theirs. */
export function personInput(host: HTMLElement): () => boolean {
  let down = false;
  let until = 0;
  const touch = () => (until = Date.now() + AFTER_INPUT_MS);
  host.addEventListener('pointerdown', () => {
    down = true;
    touch();
  });
  // Only a pointer that went down on the editor: a click elsewhere (Stop, a chip) selects nothing.
  const up = () => {
    if (down) touch();
    down = false;
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  host.addEventListener('keydown', touch);
  return () => down || Date.now() < until;
}
