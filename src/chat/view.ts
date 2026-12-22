// The chat beside the editor: messages, revealed replies, the live step line, file, waiting and error cards.

import {
  captionFor,
  elapsedLabel,
  ICONS,
  iconFor,
  listedStep,
  waitingLine
} from './captions.js';
import {
  CREDITS_NOTICE,
  creditsUsedUp,
  errorForPerson,
  readableError
} from './errors.js';
import { followsAfterScroll, nearBottom } from './follow.js';
import { markdownHTML } from './markdown.js';
import { splitAttachments, type Attached } from './attachments.js';
import { markChoices } from './choices.js';
import { revealSteps } from './reveal.js';
import { pillsFor, splitSelection, type Picked } from './selection.js';
import { splitSuggestions } from './suggestions.js';

const REVEAL_FRAME_MS = 28;
/** Sent (bubbling) by something the person opens in the chat: it opens downwards instead of pushing the chat up. */
const HOLD = 'agentic-design-editor-chat-hold';

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string
) => {
  const node = document.createElement(tag);
  if (cls !== undefined) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const icon = (svg: string, cls = 'icon') => {
  const span = el('span', cls);
  span.innerHTML = svg;
  return span;
};

export interface FileCard {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}

/** The design as it stands after a turn: the reply card. */
export interface DesignCard {
  /** A small PNG of the page; none when it could not be made. */
  thumbnail?: Blob;
  /** The page's size in its design unit, e.g. `1080 × 1350 px`. */
  size: string;
  /** The agent's quality verdict, when one covers the design as it stands. */
  quality?: 'pass' | 'fail';
  /** What the design's model calls have cost so far: `est. $0.29` over `3 replies`. */
  total?: { cost: string; over: string };
}

export interface Turn {
  step(tool: string, args: unknown): void;
  stepDone(tool: string, isError: boolean): void;
  /** The agent's words; resolves once they are fully shown. */
  message(text: string): Promise<void>;
  file(file: FileCard): void;
  /** Shown once the turn ends, below its reply. */
  design(card: DesignCard): void;
  /** `modelCall`: the model call failed, so Try again may help. */
  error(message: string, modelCall?: boolean): void;
  /** A failed model call is tried again: the live line says so until the next step. */
  retrying(): void;
  /** The person pressed Stop: the live line says so at once, until the turn ends. */
  stopping(): void;
  /** `stopped`: the person pressed Stop. */
  end(opts?: { stopped?: boolean; meta?: string }): Promise<void>;
}

export interface CreditsNotice {
  text: string;
  link?: { href: string; text: string };
}

export interface WaitingMessage {
  /** It is sent now: it leaves the waiting list and shows as a normal message. */
  remove(): void;
}

export class ChatView {
  private readonly log: HTMLElement;
  private readonly jump: HTMLButtonElement;
  private waiting: HTMLElement | undefined;
  /** Stops the running turn's live line and timer; set while a turn runs. */
  private stopLive: (() => void) | undefined;
  private following = true;
  private lastTop = 0;
  /** The person's latest message, which "Try again" sends once more. */
  private lastUser: string | undefined;
  /** Object URLs of thumbnails and downloads, freed when the chat is cleared. */
  private readonly urls: string[] = [];
  /** What used-up credits say: the kit's notice, or the session's own. */
  private credits: CreditsNotice = { text: CREDITS_NOTICE };

  constructor(
    root: HTMLElement,
    private readonly on: {
      /** An idea on the start page: sent as it is. */
      brief(text: string): void;
      /** A suggested next step: sent at once as the person's message. */
      suggest(text: string): void;
      /** "Try again" on a failed turn: send this message once more. */
      retry(text: string): void;
      /** An attached image's url to show, from its upload uri; none when it is gone. */
      thumbnail(uri: string): Promise<string | undefined>;
    }
  ) {
    this.log = root.querySelector<HTMLElement>('.chat-log')!;
    this.jump = root.querySelector<HTMLButtonElement>('.jump')!;
    this.log.addEventListener(
      'scroll',
      () => {
        this.following = followsAfterScroll(
          this.following,
          this.log,
          this.lastTop
        );
        this.lastTop = this.log.scrollTop;
        this.jump.hidden = this.following;
      },
      { passive: true }
    );
    this.log.addEventListener(HOLD, () => {
      this.following = false;
    });
    const sizes = new ResizeObserver(() => {
      if (this.following) this.toEnd();
      else this.jump.hidden = nearBottom(this.log);
    });
    sizes.observe(this.log);
    new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes)
          if (node instanceof Element) sizes.observe(node);
        for (const node of change.removedNodes)
          if (node instanceof Element) sizes.unobserve(node);
      }
    }).observe(this.log, { childList: true });
    this.jump.addEventListener('click', () => this.scroll('smooth'));
    this.showEmpty();
  }

  clear(): void {
    for (const url of this.urls.splice(0)) URL.revokeObjectURL(url);
    this.log.replaceChildren();
    this.waiting = undefined;
    this.showEmpty();
    this.scroll('instant');
  }

  /** The person sends (with `style`, the picked style's name, above the text): the chat goes to the end and follows the reply. */
  user(text: string, style?: string): void {
    this.addUser(text, style);
    this.scroll('instant');
  }

  private addUser(message: string, style?: string): void {
    this.lastUser = message;
    this.leaveEmpty();
    const { text: rest, files } = splitAttachments(message);
    const { text, picked } = splitSelection(rest);
    if (files.length > 0) this.add(this.fileRow(files, 'msg-files'));
    const pills = picked.length > 0 ? pillRow(picked, 'msg-picked') : undefined;
    if (text === '' && style === undefined) {
      if (pills !== undefined) this.add(pills);
      return;
    }
    const bubble = el('div', 'msg user');
    if (style !== undefined) bubble.append(el('span', 'style-chip', style));
    bubble.append(text);
    if (pills === undefined) return this.add(bubble);
    const group = el('div', 'msg-sent');
    group.append(pills, bubble);
    this.add(group);
  }

  /** Attached images as small tiles with their names. */
  fileRow(files: readonly Attached[], cls: string): HTMLElement {
    const row = el('div', cls);
    for (const f of files)
      row.append(attachmentTile(f.name, this.on.thumbnail(f.uri)));
    return row;
  }

  /** The session's words for used-up credits, with where to get more. */
  outOfCredits(notice: CreditsNotice): void {
    this.credits = notice;
  }

  note(text: string): void {
    this.add(el('div', 'note', text));
  }

  error(message: string): void {
    this.leaveEmpty();
    this.add(
      creditsUsedUp(message) ? creditsCard(this.credits) : errorCard(message)
    );
  }

  /** A message typed while the agent works: it waits below the turn and is sent when the turn ends. */
  queue(text: string): WaitingMessage {
    if (this.waiting === undefined) {
      this.waiting = el('div', 'waiting');
      this.waiting.append(el('div', 'waiting-note', 'Sends after this reply'));
      this.log.append(this.waiting);
    }
    const bubble = el('div', 'msg queued');
    const { text: rest, files } = splitAttachments(text);
    const { text: words, picked } = splitSelection(rest);
    const counts = [
      files.length === 0
        ? ''
        : files.length === 1
          ? '1 image'
          : `${files.length} images`,
      picked.length === 0
        ? ''
        : picked.length === 1
          ? picked[0]!.label
          : `${picked.length} elements`
    ];
    bubble.append(
      icon(ICONS.clock),
      el(
        'span',
        undefined,
        [words, ...counts].filter((t) => t !== '').join(' · ')
      )
    );
    this.waiting.insertBefore(bubble, this.waiting.lastElementChild);
    this.scroll('instant');
    return {
      remove: () => {
        bubble.remove();
        if (
          this.waiting !== undefined &&
          this.waiting.querySelector('.queued') === null
        ) {
          this.waiting.remove();
          this.waiting = undefined;
        }
      }
    };
  }

  /** A past conversation, shown at once. */
  replay(
    events: ReadonlyArray<{
      type: string;
      text?: string;
      style?: string;
      tool?: string;
      args?: unknown;
      isError?: boolean;
    }>
  ): void {
    let steps: HTMLElement | undefined;
    /** As live: a turn that started on an empty page creates the design. */
    let edited = false;
    let fresh = true;
    const lastReply = new Set<number>();
    events.forEach((e, i) => {
      if (e.type === 'message') lastReply.add(i);
      const next = events.findIndex((n, j) => j > i && n.type === 'message');
      const user = events.findIndex((n, j) => j > i && n.type === 'user');
      if (e.type === 'message' && next !== -1 && (user === -1 || next < user))
        lastReply.delete(i);
    });
    for (const [i, e] of events.entries()) {
      if (e.type === 'user' && e.text !== undefined) {
        steps = undefined;
        fresh = !edited;
        this.addUser(e.text, e.style);
      } else if (e.type === 'message' && e.text !== undefined) {
        steps = undefined;
        const { prose, suggestions } = lastReply.has(i)
          ? splitSuggestions(e.text)
          : { prose: e.text, suggestions: [] };
        if (prose !== '') {
          const block = el('div', 'msg agent prose');
          block.innerHTML = markdownHTML(prose);
          this.add(block);
        }
        if (suggestions.length > 0) this.add(this.nextSteps(suggestions));
      } else if (
        e.type === 'tool_call' &&
        e.tool !== undefined &&
        listedStep(e.tool)
      ) {
        if (steps === undefined) {
          steps = el('div', 'steps');
          this.add(steps);
        }
        const line = stepLine(e.tool, captionFor(e.tool, e.args, { fresh }));
        line.dataset.tool = e.tool;
        steps.append(line);
      } else if (e.type === 'tool_result' && e.tool === 'edit' && !e.isError) {
        edited = true;
      } else if (e.type === 'tool_result' && e.isError === true) {
        // A failed step is retried; the person sees only what worked.
        [...(steps?.querySelectorAll<HTMLElement>('.step') ?? [])]
          .reverse()
          .find((l) => l.dataset.tool === e.tool)
          ?.remove();
      }
    }
    const nexts = this.log.querySelectorAll('.next');
    const users = this.log.querySelectorAll('.msg.user, .msg-files');
    const last = nexts[nexts.length - 1];
    const lastUser = users[users.length - 1];
    // The newest chips stay usable only when they answer the newest message.
    this.spendChips(
      last !== undefined &&
        (lastUser === undefined ||
          lastUser.compareDocumentPosition(last) &
            Node.DOCUMENT_POSITION_FOLLOWING)
        ? last
        : undefined
    );
    for (const group of this.log.querySelectorAll<HTMLElement>('.steps')) {
      for (const line of group.querySelectorAll<HTMLElement>('.step'))
        if (repeats(group, line)) line.remove();
      if (group.querySelector('.step') === null) group.remove();
      else fold(group);
    }
    this.scroll('instant');
  }

  /** A turn that failed outside its own flow: its live line and timer go, whatever it reached. */
  endLive(): void {
    this.stopLive?.();
  }

  /** `fresh`: the page was empty at the start, so the agent creates the design rather than changing it. */
  startTurn({ fresh = false }: { fresh?: boolean } = {}): Turn {
    this.endLive();
    // An older failure's "Try again" would send an older message.
    for (const button of this.log.querySelectorAll<HTMLButtonElement>(
      '.card.error .retry'
    ))
      button.remove();
    this.spendChips();
    const retryText = this.lastUser;
    this.leaveEmpty();
    const block = el('div', 'turn');
    const live = el('div', 'live-line');
    const liveIcon = icon(ICONS.thinking, 'icon live-icon');
    const liveText = el('span', 'glimmer', 'Thinking');
    const liveTime = el('span', 'live-time', '0s');
    const liveWait = el('div', 'live-wait');
    live.append(liveIcon, liveText, liveTime);
    block.append(live, liveWait);
    this.add(block);

    let steps: HTMLElement | undefined;
    /** Steps still running: a step's tool calls run together. */
    const running: Array<{ tool: string; caption: string; line: HTMLElement }> =
      [];
    const turnStarted = performance.now();
    let stopping = false;
    /** The failure "Try again" answers; its button comes once the turn has ended. */
    let retryCard: HTMLElement | undefined;
    let shown: (typeof running)[number] | undefined;
    let split = false;
    let card: DesignCard | undefined;
    /** The latest reply's next steps; an earlier reply that had some gets its list back when another follows. */
    let pending:
      | { node: HTMLElement; text: string; suggestions: string[] }
      | undefined;
    let stepStarted = performance.now();
    let reveals: Promise<void> = Promise.resolve();
    /** The finished line the live line repeats word for word: hidden while it does, so the caption shows once. */
    let echoed: HTMLElement | undefined;
    const unecho = () => {
      if (echoed !== undefined) echoed.hidden = false;
      echoed = undefined;
    };
    const showLive = (tool: string, caption: string) => {
      if (stopping) return;
      unecho();
      const last = [
        ...(steps?.querySelectorAll<HTMLElement>('.step') ?? [])
      ].at(-1);
      if (last?.textContent === caption) {
        last.hidden = true;
        echoed = last;
      }
      liveIcon.innerHTML = iconFor(tool);
      liveText.textContent = caption;
      stepStarted = performance.now();
      liveWait.textContent = '';
    };
    // The timer counts the whole turn; the calm line under it watches the step that runs.
    const ticking = window.setInterval(() => {
      liveTime.textContent = elapsedLabel(performance.now() - turnStarted);
      liveWait.textContent = stopping
        ? ''
        : (waitingLine(performance.now() - stepStarted) ?? '');
    }, 1000);
    const stopLive = () => {
      unecho();
      window.clearInterval(ticking);
      live.remove();
      liveWait.remove();
      if (this.stopLive === stopLive) this.stopLive = undefined;
    };
    this.stopLive = stopLive;

    /** Content goes above the live line, which stays last while the turn runs. */
    const add = (node: HTMLElement) => {
      if (live.isConnected) block.insertBefore(node, live);
      else block.append(node);
    };

    return {
      step: (tool, args) => {
        const caption = captionFor(tool, args, { fresh });
        if (split && running.length === 0) {
          split = false;
          steps = undefined;
        }
        // A running step shows only in the live line; it joins the list when it is done.
        shown = { tool, caption, line: stepLine(tool, caption) };
        running.push(shown);
        showLive(tool, caption);
      },
      stepDone: (tool, isError) => {
        const at = running.findIndex((r) => r.tool === tool);
        const [done] = at === -1 ? [] : running.splice(at, 1);
        // Guide reads and failed attempts stay out of the list: the person sees what worked.
        if (done !== undefined && !isError && listedStep(done.tool)) {
          if (steps === undefined) {
            steps = el('div', 'steps');
            add(steps);
          }
          if (!repeats(steps, done.line)) steps.append(done.line);
        }
        // The live line keeps its timer while the step it shows still runs.
        if (shown !== undefined && running.includes(shown)) return;
        shown = running.at(-1);
        if (shown !== undefined) showLive(shown.tool, shown.caption);
        else showLive('thinking', 'Thinking');
      },
      message: (text) => {
        if (running.length === 0 && liveText.textContent === 'Retrying…')
          showLive('thinking', 'Thinking');
        if (steps !== undefined) fold(steps);
        steps = undefined;
        if (pending !== undefined) {
          const earlier = pending;
          reveals = reveals.then(() => {
            earlier.node.hidden = false;
            earlier.node.innerHTML = markdownHTML(earlier.text);
          });
        }
        const parts = splitSuggestions(text);
        const prose = el('div', 'msg agent prose');
        prose.hidden = parts.prose === '';
        add(prose);
        pending =
          parts.suggestions.length > 0
            ? { node: prose, text, suggestions: parts.suggestions }
            : undefined;
        if (parts.prose !== '')
          reveals = reveals
            .then(() => this.reveal(prose, parts.prose))
            .then(() => markChoices(prose, (label) => this.on.suggest(label)));
        return reveals;
      },
      file: (file) => {
        // Steps still running finish into their group; the next step starts a new one below the card.
        split = true;
        add(this.fileCard(file));
      },
      design: (c) => {
        card = c;
      },
      error: (message, modelCall = false) => {
        if (creditsUsedUp(message)) {
          add(creditsCard(this.credits));
          return;
        }
        const { message: text, retry } = errorForPerson(message, modelCall);
        const card = errorCard(text);
        if (retry) retryCard = card;
        add(card);
      },
      retrying: () => showLive('thinking', 'Retrying…'),
      stopping: () => {
        unecho();
        liveIcon.innerHTML = ICONS.stop;
        liveText.textContent = 'Stopping…';
        liveWait.textContent = '';
        stopping = true;
      },
      end: async ({ stopped = false, meta } = {}) => {
        window.clearInterval(ticking);
        await reveals;
        stopLive();
        for (const group of block.querySelectorAll<HTMLElement>('.steps'))
          fold(group);
        if (stopped)
          add(
            el(
              'div',
              'note',
              block.querySelector('.step') === null
                ? 'Stopped before anything changed.'
                : 'Stopped. Finished steps are kept; the step that was running was undone.'
            )
          );
        if (retryCard !== undefined && retryText !== undefined && !stopped)
          retryCard.append(retryButton(() => this.on.retry(retryText)));
        if (card !== undefined) add(this.designCard(card));
        if (pending !== undefined) add(this.nextSteps(pending.suggestions));
        if (meta !== undefined) add(el('div', 'meta', meta));
      }
    };
  }

  private objectURL(blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.urls.push(url);
    return url;
  }

  private fileCard({ name, mimeType, bytes }: FileCard): HTMLElement {
    const blob = new Blob([bytes.slice()], { type: mimeType });
    const url = this.objectURL(blob);
    const card = el('a', 'card file');
    card.href = url;
    card.download = name;
    card.title = `Download ${name}`;
    const ext = name.split('.').pop()?.toUpperCase() ?? 'FILE';
    const info = el('span', 'file-info');
    info.append(
      el('strong', undefined, name),
      el('span', undefined, `${ext} · ${size(bytes.byteLength)}`)
    );
    const badge = el('span', 'file-badge');
    if (mimeType.startsWith('image/')) {
      const img = el('img');
      img.src = url;
      img.alt = '';
      badge.append(img);
    } else badge.innerHTML = ICONS.file;
    card.append(badge, info, icon(ICONS.download, 'icon file-get'));
    return card;
  }

  private designCard(c: DesignCard): HTMLElement {
    const card = el('div', 'card design');
    const thumb = el('span', 'design-thumb');
    if (c.thumbnail !== undefined) {
      const img = el('img');
      img.src = this.objectURL(c.thumbnail);
      img.alt = 'The design after this reply';
      thumb.append(img);
    } else thumb.innerHTML = ICONS.edit;
    const info = el('span', 'file-info');
    info.append(
      el('strong', undefined, 'Design'),
      el('span', undefined, c.size)
    );
    if (c.quality !== undefined) {
      const line = el(
        'span',
        `quality ${c.quality}`,
        c.quality === 'pass'
          ? 'Quality check passed'
          : 'Quality check: not passed yet'
      );
      if (c.quality === 'pass') line.prepend(icon(ICONS.check));
      info.append(line);
    }
    card.append(thumb, info);
    if (c.total !== undefined) {
      const total = el('span', 'total');
      total.title = 'Estimated model cost of this design so far, at list price';
      total.append(
        el('strong', undefined, c.total.cost),
        el('span', undefined, c.total.over)
      );
      card.append(total);
    }
    return card;
  }

  /** Earlier replies' next steps stay readable but can no longer be sent. */
  private spendChips(keep?: Element): void {
    for (const choice of this.log.querySelectorAll<HTMLButtonElement>(
      'button.choice'
    ))
      choice.disabled = true;
    for (const next of this.log.querySelectorAll<HTMLElement>('.next')) {
      if (next === keep) continue;
      next.classList.add('spent');
      for (const chip of next.querySelectorAll<HTMLButtonElement>('.chip'))
        chip.disabled = true;
    }
  }

  private nextSteps(suggestions: readonly string[]): HTMLElement {
    const block = el('div', 'next');
    block.append(el('div', 'next-head', 'Suggested next'));
    for (const text of suggestions) {
      const chip = el('button', 'chip');
      chip.type = 'button';
      chip.append(el('span', 'chip-text', text), icon(ICONS.arrow));
      chip.addEventListener('click', () => this.on.suggest(text));
      block.append(chip);
    }
    return block;
  }

  private async reveal(node: HTMLElement, text: string): Promise<void> {
    for (const part of revealSteps(text)) {
      node.innerHTML = markdownHTML(part);
      await new Promise((r) => setTimeout(r, REVEAL_FRAME_MS));
    }
  }

  /** New content goes above the waiting messages, which stay last until they are sent. */
  private add(node: HTMLElement): void {
    if (this.waiting !== undefined) this.log.insertBefore(node, this.waiting);
    else this.log.append(node);
  }

  /** At once, so the chat never reads its own glide as the person scrolling up; the Jump button glides. */
  private scroll(behavior: ScrollBehavior): void {
    this.following = true;
    this.jump.hidden = true;
    if (behavior === 'smooth')
      this.log.scrollTo({ top: this.log.scrollHeight, behavior });
    else this.toEnd();
  }

  private toEnd(): void {
    this.log.scrollTop = this.log.scrollHeight;
    this.lastTop = this.log.scrollTop;
  }

  private showEmpty(): void {
    const empty = el('div', 'empty');
    empty.append(
      el('h1', undefined, 'What shall we make?'),
      el(
        'p',
        undefined,
        'Describe a card, an invitation or a poster. It appears on the canvas as the agent works, and you can change it by hand at any time.'
      ),
      el('div', 'ideas-head', 'Ideas to try')
    );
    const chips = el('div', 'chips');
    for (const brief of BRIEFS) {
      const chip = el('button', 'chip');
      chip.type = 'button';
      chip.append(el('span', undefined, brief), icon(ICONS.chevron));
      chip.addEventListener('click', () => this.on.brief(brief));
      chips.append(chip);
    }
    empty.append(chips);
    this.log.append(empty);
  }

  private leaveEmpty(): void {
    this.log.querySelector('.empty')?.remove();
  }
}

const BRIEFS = [
  'A wedding invitation for Anna and Ben, 14 June 2027, in a garden, soft green and gold',
  'A birthday card for a five-year-old who loves dinosaurs',
  'A thank-you card with a photo and a short handwritten-style note'
];

function stepLine(tool: string, caption: string): HTMLElement {
  const line = el('div', 'step');
  line.append(icon(iconFor(tool)), el('span', 'step-text', caption));
  return line;
}

/** A step with the caption of the step just before it adds nothing: one line says it. */
function repeats(group: HTMLElement, line: HTMLElement): boolean {
  const lines = [...group.querySelectorAll<HTMLElement>('.step')];
  const before = lines.includes(line)
    ? lines[lines.indexOf(line) - 1]
    : lines.at(-1);
  return before !== undefined && before.textContent === line.textContent;
}

/** Finished steps fold into one line the person can open; a single step stays as its caption, marked done. */
function fold(group: HTMLElement): void {
  if (group.dataset.folded === 'yes') return;
  group.dataset.folded = 'yes';
  const lines = [...group.querySelectorAll<HTMLElement>('.step')];
  // A lone step keeps its caption but shows it is done, unlike the live line beside a running step.
  if (lines.length === 1)
    lines[0]!.querySelector('.icon')?.replaceWith(icon(ICONS.check));
  if (lines.length < 2) return;
  const summary = el('button', 'step steps-summary');
  summary.type = 'button';
  summary.setAttribute('aria-expanded', 'false');
  summary.append(
    icon(ICONS.check),
    el('span', 'step-text', `${lines.length} steps`),
    icon(ICONS.chevron, 'icon caret')
  );
  const list = el('div', 'steps-list');
  list.hidden = true;
  list.append(...lines);
  summary.addEventListener('click', () => {
    if (list.hidden) summary.dispatchEvent(new Event(HOLD, { bubbles: true }));
    list.hidden = !list.hidden;
    summary.setAttribute('aria-expanded', String(!list.hidden));
  });
  group.replaceChildren(summary, list);
}

function errorCard(message: string): HTMLElement {
  const card = el('div', 'card error');
  card.append(
    el('strong', undefined, 'Something went wrong'),
    el('p', undefined, readableError(message))
  );
  return card;
}

/** Used-up credits are no failure to retry: a calm notice, shown again on each send that meets them. */
function creditsCard({ text, link }: CreditsNotice): HTMLElement {
  const card = el('div', 'card notice', text);
  card.setAttribute('role', 'status');
  if (link !== undefined) {
    const a = el('a', undefined, link.text);
    a.href = link.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    card.append(' ', a);
  }
  return card;
}

function retryButton(retry: () => void): HTMLElement {
  const button = el('button', 'retry', 'Try again');
  button.type = 'button';
  button.addEventListener('click', () => {
    button.remove();
    retry();
  });
  return button;
}

const size = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`;

const KIND_ICONS: Record<string, string> = {
  text: ICONS.text,
  image: ICONS.image,
  shape: ICONS.shape,
  sticker: ICONS.image,
  group: ICONS.group,
  page: ICONS.page
};

/** One element selected on the canvas: its kind's icon (or a tiny thumbnail) and its label. */
export function selectionPill(
  picked: Picked,
  thumbnail?: Promise<string | undefined>,
  onRemove?: () => void
): HTMLElement {
  const pill = el('span', 'pill');
  pill.dataset.block = String(picked.id);
  pill.title = `${picked.label}, selected on the canvas`;
  const mark = icon(KIND_ICONS[picked.kind] ?? ICONS.shape, 'pill-mark');
  void thumbnail?.then((u) => {
    if (u === undefined) return;
    const img = el('img');
    img.alt = '';
    img.src = u;
    img.addEventListener('load', () => mark.replaceChildren(img), {
      once: true
    });
  });
  pill.append(mark, el('span', 'pill-label', picked.label));
  if (onRemove !== undefined) {
    const remove = el('button', 'pill-remove');
    remove.type = 'button';
    remove.setAttribute(
      'aria-label',
      `Leave ${picked.label} out of the message`
    );
    remove.title = 'Leave out of the message';
    remove.innerHTML = ICONS.close;
    remove.addEventListener('click', onRemove);
    pill.append(remove);
  }
  return pill;
}

/** The elements past the first three, as one count. */
export function morePill(rest: readonly Picked[]): HTMLElement {
  const pill = el('span', 'pill more', `+${rest.length}`);
  pill.title = rest.map((p) => p.label).join(', ');
  return pill;
}

/** A sent message's elements, as the composer showed them. */
function pillRow(picked: readonly Picked[], cls: string): HTMLElement {
  const row = el('div', cls);
  const { shown, more } = pillsFor(picked);
  row.append(...shown.map((p) => selectionPill(p)));
  if (more > 0) row.append(morePill(picked.slice(shown.length)));
  return row;
}

/** One attached image: its thumbnail (an image icon until it loads, or when it is gone) and its name. */
export function attachmentTile(
  name: string,
  url: Promise<string | undefined> | string | undefined,
  onRemove?: () => void
): HTMLElement {
  const tile = el('span', 'attachment');
  tile.title = name;
  const thumb = icon(ICONS.image, 'attachment-thumb');
  void Promise.resolve(url).then((u) => {
    if (u === undefined) return;
    const img = el('img');
    img.alt = '';
    img.src = u;
    thumb.replaceChildren(img);
  });
  tile.append(thumb, el('span', 'attachment-name', name));
  if (onRemove !== undefined) {
    const remove = el('button', 'attachment-remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${name}`);
    remove.innerHTML = ICONS.close;
    remove.addEventListener('click', onRemove);
    tile.append(remove);
  }
  return tile;
}
