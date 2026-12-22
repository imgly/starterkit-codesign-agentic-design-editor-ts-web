// The composer's attached images: the paperclip, a drop on the chat and a paste; each is kept in the upload library.

import {
  attachProblem,
  pasteIsText,
  type Attached
} from './chat/attachments.js';
import { attachmentTile } from './chat/view.js';
import type { ChatUploads } from './uploads.js';

export interface ComposerFiles {
  /** None attached and none still being kept. */
  empty(): boolean;
  /** The kept files, once each is in the library; the composer is then empty. */
  take(): Promise<Attached[]>;
  /** Files of a message that was not sent, back in the composer. */
  giveBack(files: readonly Attached[]): void;
}

interface Chip {
  name: string;
  kept: Promise<Attached | undefined>;
  tile: HTMLElement;
}

export function composerFiles(els: {
  chat: HTMLElement;
  input: HTMLTextAreaElement;
  button: HTMLButtonElement;
  picker: HTMLInputElement;
  list: HTMLElement;
  error: HTMLElement;
  /** The library; none until the editor is ready. */
  uploads(): ChatUploads | undefined;
}): ComposerFiles {
  const { chat, input, button, picker, list, error, uploads } = els;
  let chips: Chip[] = [];

  const say = (message: string | undefined) => {
    error.textContent = message ?? '';
    error.hidden = message === undefined;
  };
  const show = () => {
    list.hidden = chips.length === 0;
  };
  const drop = (chip: Chip) => {
    chips = chips.filter((c) => c !== chip);
    chip.tile.remove();
    show();
  };
  const addChip = (
    name: string,
    kept: Promise<Attached | undefined>,
    url: Promise<string | undefined>,
    first = false
  ) => {
    const chip: Chip = {
      name,
      kept,
      tile: attachmentTile(name, url, () => {
        drop(chip);
        input.focus();
      })
    };
    if (first) {
      chips.unshift(chip);
      list.prepend(chip.tile);
    } else {
      chips.push(chip);
      list.append(chip.tile);
    }
    show();
    return chip;
  };

  const add = (files: readonly File[]) => {
    const library = uploads();
    const problems: string[] = [];
    for (const file of files) {
      const problem =
        library === undefined
          ? `${file.name} could not be attached: the upload library is not ready.`
          : attachProblem(file, library.getSupportedMimeTypes());
      if (problem !== undefined) {
        problems.push(problem);
        continue;
      }
      const stored = library!.attach(file);
      const kept = stored.then(
        (a) => ({ name: file.name, uri: a.meta!.uri! }),
        (err: unknown) => {
          console.warn(
            'agentic design editor: an attached image was not kept',
            err
          );
          say(`${file.name} could not be read as an image.`);
          drop(chip);
          return undefined;
        }
      );
      const chip = addChip(
        file.name,
        kept,
        stored.then(
          (a) => a.meta?.thumbUri,
          () => undefined
        )
      );
    }
    say(problems.length === 0 ? undefined : problems.join(' '));
  };

  button.addEventListener('click', () => {
    picker.accept = uploads()?.getSupportedMimeTypes().join(',') ?? 'image/*';
    picker.click();
  });
  picker.addEventListener('change', () => {
    add([...(picker.files ?? [])]);
    picker.value = '';
  });
  const hasFiles = (e: DragEvent) =>
    e.dataTransfer?.types.includes('Files') === true;
  chat.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    chat.classList.add('dropping');
  });
  chat.addEventListener('dragleave', (e) => {
    if (!chat.contains(e.relatedTarget as Node | null))
      chat.classList.remove('dropping');
  });
  chat.addEventListener('drop', (e) => {
    chat.classList.remove('dropping');
    if (!hasFiles(e)) return;
    e.preventDefault();
    add([...(e.dataTransfer?.files ?? [])]);
    input.focus();
  });
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (
      files.length === 0 ||
      pasteIsText(
        e.clipboardData?.getData('text/plain') ?? '',
        files.map((f) => f.name)
      )
    )
      return;
    e.preventDefault();
    add(files);
  });
  return {
    empty: () => chips.length === 0,
    async take() {
      const taken = chips;
      chips = [];
      list.replaceChildren();
      show();
      say(undefined);
      const kept = await Promise.all(taken.map((c) => c.kept));
      return kept.filter((a): a is Attached => a !== undefined);
    },
    giveBack(files) {
      const library = uploads();
      for (const f of [...files].reverse())
        addChip(
          f.name,
          Promise.resolve(f),
          library?.resolve(f.uri) ?? Promise.resolve(undefined),
          true
        );
    }
  };
}
