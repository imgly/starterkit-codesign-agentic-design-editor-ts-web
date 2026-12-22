// Agentic Design Editor: CE.SDK's editor with a chat beside it; the agent's tools run on the editor's own engine (a demo).

import CreativeEditorSDK from '@cesdk/cesdk-js';
import { editorLicenceFor } from '../shared/src/licence.js';
import { startSession } from '../shared/src/page/session.js';
import {
  createDesignAgent,
  type DesignAgent
} from '../shared/src/runner/agent.js';
import { historyEvents } from '../shared/src/runner/events.js';

import { endedOnModelError, readableError } from './chat/errors.js';
import { ICONS, shownInChat, sizeLabel } from './chat/captions.js';
import { isolationFrom } from './isolation.js';
import { keepArchiveResources } from './open-archive.js';
import {
  ChatView,
  type DesignCard,
  type Turn,
  type WaitingMessage
} from './chat/view.js';
import { drawMapFor } from './draw-map.js';
import { createEditor } from './editor.js';
import { deselectAll, setEditorLocked } from './lock.js';
import {
  deleteDesign,
  loadDesign,
  loadTiles,
  recordKey,
  saveDesign,
  saveTile,
  type SavedDesign
} from './persist.js';
import {
  designKey,
  designName,
  hasUserMessage,
  headlineOf
} from './designs.js';
import { designsOverview } from './overview.js';
import { fileNameFor } from './file-name.js';
import { watchModelCalls } from './model-calls.js';
import { modelPicker } from './model-picker.js';
import { designTotal, replyLine, spendOf } from './cost.js';
import {
  agentModel,
  shortName,
  startModel,
  storeModel,
  storedModel
} from './models.js';
import { prefix } from './prefix.js';
import { turnQuality } from './quality.js';
import { openOneDesign } from './session.js';
import { SKILLS } from './skill-files.js';
import {
  type Skill,
  splitTurnText,
  startStyle,
  statedStyle,
  storeStyle,
  storedStyle,
  turnText
} from './skills.js';
import { stylePicker } from './style-picker.js';
import { bindThemeSwitch } from './theme.js';
import {
  UPLOAD_SCHEME,
  uploadSchemePlugin,
  type ChatUploads
} from './uploads.js';
import { composerFiles } from './attach.js';
import { splitAttachments, withAttachments } from './chat/attachments.js';
import { splitSelection, withSelection } from './chat/selection.js';
import {
  composerSelection,
  personInput,
  type ComposerSelection
} from './picked.js';
import { sendSuggestion } from './chat/suggestions.js';

// Not top-level await: a lazily loaded CE.SDK chunk imports from this one, and would wait for it forever.
void start().catch((err: unknown) => {
  const app = document.querySelector<HTMLElement>('#app');
  if (app !== null && app.dataset.state !== 'ready') {
    app.classList.remove('booting');
    app.dataset.state = 'failed';
  }
  console.error('agentic design editor: the page did not start', err);
});

async function start(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const debug = params.has('debug');
  const phase = (name: string) =>
    debug &&
    console.info(
      `agentic design editor: ${name} at ${Math.round(performance.now())} ms`
    );

  const $ = <T extends HTMLElement>(sel: string) =>
    document.querySelector<T>(sel)!;
  const host = $<HTMLDivElement>('#editor');
  const form = $<HTMLFormElement>('#composer');
  const input = $<HTMLTextAreaElement>('#input');
  const sendButton = $<HTMLButtonElement>('#send');
  const stopButton = $<HTMLButtonElement>('#stop');
  sendButton.innerHTML = ICONS.enter;
  stopButton.innerHTML = ICONS.stop;
  $<HTMLButtonElement>('#attach').innerHTML = ICONS.paperclip;
  /** The upload library, once the design session has set it up. */
  let uploads: () => ChatUploads | undefined = () => undefined;
  const attached = composerFiles({
    chat: $('#chat'),
    input,
    button: $('#attach'),
    picker: $('#attach-input'),
    list: $('#attachments'),
    error: $('#attach-error'),
    uploads: () => uploads()
  });
  /** The canvas's selection as pills; none until the editor is ready. */
  let selection: ComposerSelection | undefined = undefined;
  /** Messages that were not sent go back into the composer: their words to the input, their images to the chips. */
  const giveBack = (...messages: string[]) => {
    const parts = messages.map(splitAttachments).map((p) => ({
      ...p,
      ...splitSelection(p.text)
    }));
    input.value = [...parts.map((p) => p.text), input.value]
      .filter((t) => t.trim() !== '')
      .join('\n\n');
    attached.giveBack(parts.flatMap((p) => p.files));
    selection?.giveBack(parts.flatMap((p) => p.picked));
  };
  const newButton = $<HTMLButtonElement>('#new-design');
  const designsButton = $<HTMLButtonElement>('#show-designs');
  designsButton.innerHTML = ICONS.designs;
  bindThemeSwitch($('#theme'), {
    system: ICONS.system,
    light: ICONS.sun,
    dark: ICONS.moon
  });
  // Until the editor is ready, a submit only keeps the text: a native one would reload the page.
  form.addEventListener('submit', (e) => e.preventDefault());

  let turn: Turn | undefined;
  const chat = new ChatView($('#chat'), {
    brief(text) {
      input.value = text;
      form.requestSubmit();
    },
    retry(text) {
      if (busy) waiting.push({ text, bubble: chat.queue(text) });
      else void runTurns(text);
    },
    thumbnail: async (uri) => uploads()?.resolve(uri),
    suggest(text) {
      // Not through the composer, so its draft stays; after earlier sends, so turns keep their order.
      sendSuggestion(text, {
        busy: () => busy,
        send: (words) => {
          sending = sending.then(() => {
            if (busy) waiting.push({ text: words, bubble: chat.queue(words) });
            else void runTurns(words);
          });
          sending = sending.catch((err: unknown) =>
            chat.error(
              `The message was not sent: ${readableError(String(err))}`
            )
          );
        }
      });
    }
  });
  // `?model=` wins over the kept pick; a pick applies from the next turn and is kept across reloads.
  const picker = modelPicker(
    $<HTMLButtonElement>('#model'),
    $('#model-menu'),
    startModel(params.get('model'), storedModel(localStorage)),
    {
      busy: () => document.body.classList.contains('working'),
      onPick: (id) => storeModel(localStorage, id)
    }
  );
  // A style is one folder under skills/; the pick is kept across reloads and reaches the agent in each turn's text.
  const styles = stylePicker(
    $<HTMLButtonElement>('#style'),
    $('#style-menu'),
    SKILLS,
    startStyle(storedStyle(localStorage), SKILLS),
    {
      busy: () => document.body.classList.contains('working'),
      onPick: (id) => storeStyle(localStorage, id)
    }
  );

  const fail = (message: string, cause?: unknown) => {
    $('#app').classList.remove('booting');
    $('#app').dataset.state = 'failed';
    chat.error(message);
    throw new Error(message, { cause });
  };

  // Where model calls, images and export charges go, and as whom: this origin's routes, or a sign-in plugged in there.
  const session = await startSession({
    notice: (text, kind) =>
      kind === 'error' ? chat.error(text) : chat.note(text),
    mode: (text) => debug && console.info(`agentic design editor: ${text}`)
  });
  if (session === undefined) {
    $('#app').classList.remove('booting');
    $('#app').dataset.state = 'failed';
    return;
  }
  const gateway = session.gatewayBaseURL;
  if (session.outOfCredits !== undefined)
    chat.outOfCredits(session.outOfCredits);

  const license = await editorLicenceFor(session.getToken)().catch(
    (err: unknown) =>
      fail(
        `The editor could not start: ${String(err instanceof Error ? err.message : err)}`,
        err
      )
  );
  const cannotStart = (err: unknown) =>
    fail(`The editor could not start: ${readableError(String(err))}`, err);
  const editor = await createEditor(host, license).catch(cannotStart);
  const { cesdk } = editor;
  const engine = cesdk.engine;
  const base = recordKey(location.pathname, CreativeEditorSDK.version);
  phase('editor ready');
  // The design open in this tab, kept for the next visit.
  const CURRENT = `agentic-design-editor.design:${base}`;
  const remember = (id: string) => {
    try {
      localStorage.setItem(CURRENT, id);
    } catch {
      // Without localStorage the next visit starts a new design; the kept ones stay listed.
    }
  };
  const kept = (() => {
    try {
      return localStorage.getItem(CURRENT) ?? undefined;
    } catch {
      return undefined;
    }
  })();
  let current = kept ?? crypto.randomUUID();
  remember(current);
  let key = designKey(base, current);
  const saved = await loadDesign(key).catch(cannotStart);
  phase('saved design read');
  // Portrait from the start: most cards and invitations are, so the first build rarely turns the page.
  const newScene = () =>
    cesdk.actions.run('scene.create', {
      mode: 'Design',
      page: { width: 148, height: 210, unit: 'Millimeter' }
    });
  await newScene().catch(cannotStart);

  // The agent's edit code runs in the page by default; `?isolation=worker` or `?isolation=standard` moves it out.
  const isolation = isolationFrom(params.get('isolation'));
  const edits = {
    isolation,
    scope: {
      agenticDesignEditor: { drawMap: drawMapFor(engine, () => uploads()) }
    }
  } as const;
  /** The agent on `scene` (none: what is on the canvas now), loaded onto the canvas first. */
  const open = async (scene?: string) => {
    if (scene !== undefined) await engine.scene.loadFromString(scene);
    return openOneDesign(
      cesdk,
      (file) =>
        turn?.file({
          name: fileNameFor(headline(), file.format),
          mimeType: file.mimeType,
          bytes: file.bytes
        }),
      session,
      edits
    );
  };
  /** A page's size as the card says it, in pixels for a screen design the scene keeps in mm. */
  const pageSize = (width: number, height: number): string => {
    const scene = engine.scene.get();
    const dpi =
      scene === null ? undefined : engine.block.getFloat(scene, 'scene/dpi');
    return sizeLabel(width, height, engine.scene.getDesignUnit(), dpi);
  };
  /** The design's headline, for its name and a download's: the first page's largest text. */
  const headline = (): string | undefined => {
    const pages = engine.scene.getPages();
    const pageOf = (block: number): number => {
      for (
        let p = engine.block.getParent(block);
        p !== null;
        p = engine.block.getParent(p)
      ) {
        const at = pages.indexOf(p);
        if (at !== -1) return at;
      }
      return pages.length;
    };
    return headlineOf(
      engine.block.findByType('text').map((block) => ({
        text: engine.block.getString(block, 'text/text'),
        size: Math.max(0, ...engine.block.getTextFontSizes(block)),
        page: pageOf(block)
      }))
    );
  };
  const pageEmpty = (): boolean => {
    const first = engine.scene.getPages()[0];
    return first === undefined || engine.block.getChildren(first).length === 0;
  };
  /** The start question until something is on the page. */
  const setPlaceholder = () => {
    input.placeholder = pageEmpty()
      ? 'Describe what you would like to make…'
      : 'What would you like to change?';
  };
  let restored = saved;
  let design: Awaited<ReturnType<typeof open>>;
  // Before the kept scene loads, so its uploaded photos resolve on the first fetch.
  await engine.addPlugin(uploadSchemePlugin());
  try {
    design = await open(saved?.scene);
  } catch (err) {
    if (saved === undefined) {
      return fail(`The editor could not start: ${readableError(String(err))}`);
    }
    // A kept design that no longer opens would block every visit: drop it and start fresh.
    await deleteDesign(base, current).catch(() => undefined);
    restored = undefined;
    await newScene();
    design = await open().catch((e: unknown) =>
      fail(`The editor could not start: ${readableError(String(e))}`)
    );
    chat.note('The last design could not be opened, so this is a new one.');
  }
  uploads = design.uploads;
  // Nothing is selected until the person selects it, whatever the engine did while the design opened.
  deselectAll(engine);

  /** What this turn did to the design, for its reply card. */
  let changed = false;
  /** This turn's steps, for `?debug`: when each started (s into the turn), how long it took, and why it failed. */
  let steps: Array<{ tool: string; at: number; ms?: number; failed?: string }> =
    [];
  let turnStarted = performance.now();
  /** This turn's quality verdict, for its reply card. */
  let quality = turnQuality();

  /** The reply card: the first page as it stands now. A thumbnail that fails leaves the card without a picture. */
  const designCard = async (): Promise<DesignCard | undefined> => {
    const page = engine.scene.getPages()[0];
    if (page === undefined) return undefined;
    const width = engine.block.getWidth(page);
    const height = engine.block.getHeight(page);
    // The longer side is 144 px (a 36 px tile at up to 4× density).
    const scale = 144 / Math.max(width, height, 1);
    const thumbnail = await engine.block
      .export(page, {
        mimeType: 'image/png',
        targetWidth: Math.max(1, Math.round(width * scale)),
        targetHeight: Math.max(1, Math.round(height * scale))
      })
      .catch((err: unknown) => {
        console.warn(
          'agentic design editor: no thumbnail for the reply card',
          err
        );
        return undefined;
      });
    return {
      ...(thumbnail !== undefined ? { thumbnail } : {}),
      size: pageSize(width, height)
    };
  };

  window.fetch = watchModelCalls(window.fetch.bind(window), gateway, () =>
    turn?.retrying()
  );
  let agent: DesignAgent;
  const newAgent = (messages?: readonly unknown[]) =>
    createDesignAgent({
      tools: design.codesign.tools,
      instructions: `${prefix(engine.scene.getDesignUnit())}\n\n${design.codesign.instructions}`,
      gatewayBaseURL: gateway,
      model: agentModel(picker.current(), gateway),
      getApiKey: session.getToken,
      ...(messages !== undefined ? { messages } : {}),
      onEvent(event) {
        switch (event.type) {
          case 'tool_call':
            steps.push({
              tool: event.tool,
              at: Number(((performance.now() - turnStarted) / 1000).toFixed(1))
            });
            quality.call(event.tool, event.args);
            turn?.step(event.tool, event.args);
            break;
          case 'tool_result': {
            if (event.tool === 'edit' && !event.isError) changed = true;
            quality.result(event.tool, event.isError);
            const step = steps.find(
              (s) => s.tool === event.tool && s.ms === undefined
            );
            if (step !== undefined) {
              step.ms = Math.round(
                performance.now() - turnStarted - step.at * 1000
              );
              if (event.isError) step.failed = event.text.slice(0, 300);
            }
            turn?.stepDone(event.tool, event.isError);
            break;
          }
          case 'message':
            if (shownInChat(event)) void turn?.message(event.text);
            break;
          case 'error':
            if (!stopping)
              turn?.error(event.message, endedOnModelError(agent.messages()));
            break;
        }
      }
    });
  phase('session open');
  /** A design's chat as it was: each message with the style it carried. */
  const replayChat = (messages: readonly unknown[] | undefined) => {
    if (messages === undefined || messages.length === 0) return;
    chat.replay(
      historyEvents(messages)
        .filter(shownInChat)
        .map((e) => {
          if (e.type !== 'user' || e.text === undefined) return e;
          const { text, style } = splitTurnText(e.text);
          return {
            ...e,
            text,
            ...(typeof style === 'string' ? { style } : {})
          };
        })
    );
  };
  agent = newAgent(restored?.messages);
  replayChat(restored?.messages);

  setPlaceholder();
  editor.fit();
  $('#app').classList.remove('booting');
  $('#app').dataset.state = 'ready';

  // --- the person's edits between turns ------------------------------------------------------------------------------
  let busy = false;
  let stopping = false;
  let saveTimer: number | undefined;
  let savePending = false;

  const canvasScene = () =>
    engine.scene.saveToString({
      allowedResourceSchemes: [
        'buffer',
        'bundle',
        'http',
        'https',
        UPLOAD_SCHEME
      ]
    });
  /** The last save, so New design can wait for one still writing. */
  let saving: Promise<void> = Promise.resolve();
  /** When the open design last changed, for its tile. */
  let changedAt = restored?.savedAt ?? Date.now();
  const save = () => {
    savePending = false;
    const messages = agent.messages();
    // Read now, like the scene: a save that waits must still write the design it was made for.
    const at = key;
    const savedAt = Date.now();
    changedAt = savedAt;
    // Read now: a save queued behind a slow one must not pick up the turn that started meanwhile.
    const scene = Promise.resolve().then(canvasScene);
    scene.catch(() => undefined);
    saving = saving.then(async () => {
      try {
        await saveDesign(at, {
          scene: await scene,
          messages,
          savedAt
        });
      } catch (err) {
        console.warn(
          'agentic design editor: the design was not kept for the next visit',
          err
        );
      }
    });
    return saving;
  };
  /** The design's name for the editor's title and a download; none while the page is empty. */
  const designTitle = (): string | undefined => {
    try {
      const text = pageEmpty() ? undefined : headline()?.trim();
      return text ? designName(text, []) : undefined;
    } catch (err) {
      console.warn(
        'agentic design editor: the design has no readable title now',
        err
      );
      return undefined;
    }
  };
  // The File menu's exports are billed, and made from what is on the canvas now.
  editor.connect({
    title: designTitle,
    codesign: () => design.codesign,
    openFile: () => pickArchive()
  });

  /** The open design's tile for the overview: its name, last change, size and a picture. A blank design gets none. */
  const keepTile = async () => {
    const id = current;
    const messages = agent.messages();
    if (pageEmpty() && !hasUserMessage(messages)) return;
    const page = engine.scene.getPages()[0];
    if (page === undefined) return;
    const width = engine.block.getWidth(page);
    const height = engine.block.getHeight(page);
    const size = pageSize(width, height);
    const title = designName(designTitle(), messages);
    const savedAt = changedAt;
    // 320 px on the longer side: a tile at up to 2× density.
    const scale = 320 / Math.max(width, height, 1);
    const thumbnail = await engine.block
      .export(page, {
        mimeType: 'image/png',
        targetWidth: Math.max(1, Math.round(width * scale)),
        targetHeight: Math.max(1, Math.round(height * scale))
      })
      .catch((err: unknown) => {
        console.warn(
          'agentic design editor: no picture for the design’s tile',
          err
        );
        return undefined;
      });
    await saveTile(base, {
      id,
      title,
      savedAt,
      size,
      ...(thumbnail !== undefined ? { thumbnail } : {})
    }).catch((err: unknown) =>
      console.warn('agentic design editor: the design’s tile was not kept', err)
    );
  };
  engine.editor.onHistoryUpdatedWithKind((kind) => {
    if (busy || kind === 'Activated') return;
    setPlaceholder();
    savePending = true;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      if (!busy) void save();
    }, 200);
  });

  /** Waits for the turn's undo step to be reported while the editor is still locked, so its event is not taken for a hand edit. */
  const turnRecorded = () =>
    new Promise<void>((resolve) => {
      const done = (kind?: string) => {
        if (kind === 'Activated') return;
        off();
        window.clearTimeout(timer);
        resolve();
      };
      const off = engine.editor.onHistoryUpdatedWithKind(done);
      // The engine drops a step that changes nothing, and then reports nothing.
      const timer = window.setTimeout(() => done(), 250);
    });

  selection = composerSelection({
    list: $('#picked'),
    engine,
    busy: () => busy,
    person: personInput(host),
    thumbnail: async (uri) => uploads()?.resolve(uri)
  });

  // --- a turn ------------------------------------------------------------------------------------------------------
  const setBusy = (on: boolean) => {
    // The lock ends text or crop editing, and the engine reports that step only after `busy` is set.
    if (on && !busy && engine.editor.getEditMode() !== 'Transform')
      savePending = true;
    busy = on;
    // A hand edit's pending save would otherwise write a half-done turn.
    if (on) window.clearTimeout(saveTimer);
    document.body.classList.toggle('working', on);
    stopButton.hidden = !on;
    sendButton.setAttribute(
      'aria-label',
      on ? 'Send after this reply' : 'Send'
    );
    newButton.disabled = on;
    designsButton.disabled = on;
    try {
      setEditorLocked(cesdk, host, on);
    } catch (err) {
      // A lock that half-applied must not keep the editor out of reach; the caller reports the error.
      if (on) setBusy(false);
      else host.inert = false;
      throw err;
    }
    if (!on) selection?.settle();
  };

  const stats = {
    turns: [] as Array<Record<string, unknown>>,
    active: 0,
    maxActive: 0
  };

  /** A turn, then each message that waited for it, with the editor locked throughout. */
  async function runTurns(first: string): Promise<void> {
    try {
      setBusy(true);
    } catch (err) {
      giveBack(first);
      returnWaiting();
      chat.error(
        `The editor could not be locked, so nothing was sent: ${readableError(String(err))}`
      );
      return;
    }
    stopping = false;
    // A reload mid-turn then keeps the hand edits; the turn itself is lost.
    if (savePending) await save();
    try {
      if (stopping) {
        giveBack(first);
        return;
      }
      for (let text: string | undefined = first; text !== undefined; ) {
        stats.active += 1;
        stats.maxActive = Math.max(stats.maxActive, stats.active);
        try {
          await runTurn(text);
        } finally {
          stats.active -= 1;
        }
        await save();
        await keepTile();
        const next = waiting.shift();
        next?.bubble.remove();
        text = next?.text;
      }
    } catch (err) {
      chat.endLive();
      chat.error(`The turn ended unexpectedly: ${readableError(String(err))}`);
      returnWaiting();
    } finally {
      try {
        setBusy(false);
      } catch (err) {
        chat.error(
          `The editor could not be unlocked: ${readableError(String(err))}`
        );
      }
    }
  }

  async function runTurn(text: string): Promise<void> {
    stopping = false;
    // Read once: the bubble and the agent see the same style.
    const style = styles.current();
    chat.user(text, style?.name);
    try {
      turn = chat.startTurn({ fresh: pageEmpty() });
      await runStartedTurn(turn, text, style);
    } finally {
      turn = undefined;
      // A turn that made nothing leaves the start question in place.
      setPlaceholder();
    }
  }

  async function runStartedTurn(
    current: Turn,
    text: string,
    style: Skill | undefined
  ): Promise<void> {
    changed = false;
    steps = [];
    quality = turnQuality();
    const started = performance.now();
    turnStarted = started;
    const loadsBefore = editor.sceneLoads();
    const messagesBefore = agent.messages().length;
    let report: Awaited<ReturnType<DesignAgent['prompt']>> | undefined;
    let turnModel = picker.current();
    // The SDK saves the person's changes before every call and rolls a failed edit back at once.
    try {
      if (!stopping) {
        turnModel = picker.current();
        report = await agent
          .prompt(
            turnText(text, style, statedStyle(agent.messages())),
            agentModel(turnModel, gateway)
          )
          // A stop is said in the turn's note, not as an error.
          .catch((err: unknown) => {
            if (!stopping) throw err;
            return undefined;
          });
      } else giveBack(text);
    } catch (err) {
      current.error(String(err instanceof Error ? err.message : err));
    }
    // The turn as one undo step, only when an edit landed or Stop kept one: otherwise a pan or zoom would become a step.
    if (changed || (stopping && steps.some((s) => s.tool === 'edit'))) {
      const recorded = turnRecorded();
      engine.editor.addUndoStep();
      await recorded;
    }
    if (changed) {
      const card = await designCard().catch(() => undefined);
      // A failed or stopped turn was rolled back: no verdict covers what is on the page.
      const verdict =
        report !== undefined && report.error === undefined && !stopping
          ? quality.verdict()
          : undefined;
      const total = designTotal(spendOf(agent.messages()));
      if (card !== undefined)
        current.design({
          ...card,
          ...(verdict !== undefined ? { quality: verdict } : {}),
          ...(total !== undefined ? { total } : {})
        });
    }
    // Stop counts only when it cut the turn short, not when it came after the reply.
    const stopped =
      stopping && (report === undefined || report.error !== undefined);
    const entry = {
      model: turnModel,
      seconds: Number(((performance.now() - started) / 1000).toFixed(1)),
      toolCalls: report?.toolCalls ?? 0,
      costUsd: Number((report?.costUsd ?? 0).toFixed(4)),
      sceneReplacements: editor.sceneLoads() - loadsBefore,
      retried: steps.filter((s) => s.failed !== undefined).length,
      steps,
      ...(report?.error !== undefined ? { error: report.error } : {}),
      stopped
    };
    stats.turns.push(entry);
    const line = replyLine(
      shortName(turnModel),
      spendOf(agent.messages().slice(messagesBefore)),
      entry.seconds
    );
    const meta = [
      line,
      debug
        ? `${entry.toolCalls} steps · $${entry.costUsd.toFixed(3)} · canvas replaced ${entry.sceneReplacements}×`
        : undefined
    ].filter((m) => m !== undefined);
    await current.end({
      stopped,
      ...(meta.length > 0 ? { meta: meta.join(' · ') } : {})
    });
  }

  /** Messages typed while the agent works: sent one by one after the turn. */
  const waiting: Array<{ text: string; bubble: WaitingMessage }> = [];

  /** What still waits goes back into the composer, so nothing typed is lost. */
  function returnWaiting(): void {
    if (waiting.length === 0) return;
    giveBack(...waiting.map((w) => w.text));
    for (const w of waiting.splice(0)) w.bubble.remove();
  }

  function stop(): void {
    if (!busy) return;
    stopping = true;
    turn?.stopping();
    agent.abort();
    returnWaiting();
  }

  /** Sends in the order they were made, though an earlier one may still be keeping its images. */
  let sending: Promise<void> = Promise.resolve();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const words = input.value.trim();
    if (words === '' && attached.empty() && (selection?.empty() ?? true))
      return;
    input.value = '';
    input.style.height = '';
    const files = attached.take();
    const picked = selection?.take() ?? [];
    sending = sending.then(async () => {
      const text = withAttachments(withSelection(words, picked), await files);
      if (text === '') return;
      if (busy) waiting.push({ text, bubble: chat.queue(text) });
      else void runTurns(text);
    });
    sending = sending.catch((err: unknown) =>
      chat.error(`The message was not sent: ${readableError(String(err))}`)
    );
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  input.addEventListener('input', () => {
    input.style.height = '';
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') stop();
  });
  stopButton.addEventListener('click', stop);

  /** Leaves the open design, kept with its tile, for the design `id`: a kept one, or a new one without `saved`. */
  /** `archive`: a `.imgly` file to open as this new design. */
  const enter = async (
    id: string,
    saved: SavedDesign | undefined,
    archive?: File
  ): Promise<boolean> => {
    if (busy) return false;
    try {
      setBusy(true);
    } catch (err) {
      chat.error(
        `The editor could not be locked, so the design was not changed: ${readableError(String(err))}`
      );
      return false;
    }
    let left: string | undefined;
    let ok = false;
    try {
      if (savePending) await save();
      await saving;
      await keepTile();
      left = await canvasScene();
      if (archive !== undefined) await loadArchive(archive);
      else if (saved === undefined) await newScene();
      else await engine.scene.loadFromString(saved.scene);
      deselectAll(engine);
      selection?.take();
      current = id;
      key = designKey(base, id);
      remember(id);
      changedAt = saved?.savedAt ?? Date.now();
      agent = newAgent(saved?.messages);
      chat.clear();
      replayChat(saved?.messages);
      // The next call saves it as the design's new version; an opened file is kept now, so Your designs lists it.
      if (archive !== undefined) await save();
      ok = true;
    } catch (err) {
      // The design that was open stays open; the one that failed stays kept, to try again.
      if (left !== undefined && current !== id) {
        await engine.scene.loadFromString(left).catch(() => undefined);
        deselectAll(engine);
      }
      chat.error(
        archive !== undefined
          ? `${archive.name} could not be opened as a design: ${readableError(String(err))}`
          : saved === undefined
            ? `A new design could not be started: ${readableError(String(err))}`
            : `The design could not be opened: ${readableError(String(err))}`
      );
    } finally {
      try {
        setBusy(false);
      } catch (err) {
        chat.error(
          `The editor could not be unlocked: ${readableError(String(err))}`
        );
      }
      setPlaceholder();
      editor.fit();
    }
    return ok;
  };

  /** A `.imgly` file on the canvas, its images and fonts kept so the design survives a reload. */
  const loadArchive = async (file: File) => {
    const kept = uploads();
    if (kept === undefined) throw new Error('this browser cannot keep files');
    const url = URL.createObjectURL(file);
    try {
      await engine.scene.loadFromArchiveURL(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    await keepArchiveResources(engine, (bytes, mimeType) =>
      kept.keepFile(bytes, mimeType)
    );
  };
  const pickArchive = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.imgly';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file !== undefined) void enter(crypto.randomUUID(), undefined, file);
    });
    input.click();
  };

  // --- your designs ------------------------------------------------------------------------------------------------
  /** Set when the overview was opened from the editor, so its back button goes back in the browser's history. */
  let cameFromEditor = false;
  const toEditor = () => {
    if (location.hash !== '#designs') return;
    if (cameFromEditor) history.back();
    else {
      history.replaceState(null, '', location.pathname + location.search);
      void route();
    }
  };
  const appRoot = $('#app');
  const listDesigns = async () => {
    await keepTile();
    overview.show(await loadTiles(base), current);
    // Covered, the editor and the chat are out of Tab's reach too.
    appRoot.inert = true;
  };
  const overview = designsOverview($('#designs'), {
    back: toEditor,
    create: () =>
      void enter(crypto.randomUUID(), undefined).then((ok) => ok && toEditor()),
    async open(id) {
      if (busy) return;
      if (id !== current) {
        const kept = await loadDesign(designKey(base, id));
        if (kept === undefined) {
          window.alert('This design is no longer kept in this browser.');
          return listDesigns();
        }
        await enter(id, kept);
      }
      toEditor();
    },
    async remove(tile) {
      if (
        busy ||
        !window.confirm(`Delete “${tile.title}”? Its chat is deleted too.`)
      )
        return;
      // The open design gives way to a new one first, so leaving it does not keep it again.
      if (tile.id === current && !(await enter(crypto.randomUUID(), undefined)))
        return;
      await deleteDesign(base, tile.id).catch((err: unknown) =>
        window.alert(
          `The design was not deleted: ${readableError(String(err))}`
        )
      );
      await listDesigns();
    }
  });
  async function route(): Promise<void> {
    if (location.hash === '#designs') {
      // While the agent works the editor stays in view: its design cannot be left now.
      if (busy) {
        history.replaceState(null, '', location.pathname + location.search);
        return;
      }
      await listDesigns();
    } else if (overview.shown()) {
      cameFromEditor = false;
      overview.hide();
      appRoot.inert = false;
      editor.fit();
      designsButton.focus();
    }
  }
  window.addEventListener('hashchange', () => void route());
  designsButton.addEventListener('click', () => {
    if (busy) return;
    cameFromEditor = true;
    location.hash = 'designs';
  });
  newButton.addEventListener('click', () => {
    void enter(crypto.randomUUID(), undefined);
  });
  await route();

  // A production build has no probes, unless it was built for the checks.
  if (
    debug &&
    (import.meta.env.DEV ||
      import.meta.env.VITE_AGENTIC_DESIGN_EDITOR_PROBES === '1')
  ) {
    // Probes for scripted checks: drive the page without a model. Beside `drawMap`, which edits call.
    const page = window as unknown as { agenticDesignEditor?: object };
    page.agenticDesignEditor = {
      ...page.agenticDesignEditor,
      cesdk,
      engine,
      codesign: design.codesign,
      tools: () => design.codesign.tools.map((t) => t.name),
      agentTools: () => design.codesign.tools.map((t) => t.name),
      sceneLoads: editor.sceneLoads,
      busy: () => busy,
      waiting: () => waiting.length,
      chat,
      // A call that changes nothing: it saves the canvas first, so the version is the one the agent's next call sees.
      version: async () => (await design.codesign.edit('return 0;')).version,
      get key() {
        return key;
      },
      designId: () => current,
      isolation,
      stats
    };
  }
}
