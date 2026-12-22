// The models the composer's picker offers, the one a page starts with, and what the agent is given for each.

import { MODEL_CHOICES } from '../shared/src/runner/model.js';

import {
  CODESIGN_MODEL_ID,
  codesignModel,
  type GatewayModel
} from './codesign-model.js';

export const DEFAULT_MODEL = CODESIGN_MODEL_ID;

export interface ModelOption {
  id: string;
  group: 'Claude' | 'CoDesign';
  /** The picker's line: "Sonnet 5.5", "Fast". */
  label: string;
  /** The composer's button: "Sonnet 5.5", "CoDesign Fast". */
  short: string;
}

export const MODELS: readonly ModelOption[] = [
  ...MODEL_CHOICES.map((c) => {
    const label = c.label.replace(/^Claude /, '');
    return { id: c.id, group: 'Claude' as const, label, short: label };
  }),
  {
    id: CODESIGN_MODEL_ID,
    group: 'CoDesign',
    label: 'Fast',
    short: 'CoDesign Fast'
  }
];

/** The composer's name for a model; an id the list lacks (from `?model=`) as it is. */
export const shortName = (id: string): string =>
  MODELS.find((m) => m.id === id)?.short ?? id;

/** `?model=` wins; else the person's last pick, while the list still has it; else the default. */
export function startModel(
  param: string | null,
  stored: string | null
): string {
  if (param !== null && param !== '') return param;
  if (stored !== null && MODELS.some((m) => m.id === stored)) return stored;
  return DEFAULT_MODEL;
}

/** The agent's model: the CoDesign model whole (routing, compat, price), any other by its id. */
export const agentModel = (
  id: string,
  gatewayBaseURL: string
): string | GatewayModel =>
  id === CODESIGN_MODEL_ID ? codesignModel(gatewayBaseURL) : id;

const KEY = 'agentic-design-editor.model';

export function storedModel(storage: Pick<Storage, 'getItem'>): string | null {
  try {
    return storage.getItem(KEY);
  } catch {
    return null;
  }
}

export function storeModel(
  storage: Pick<Storage, 'setItem'>,
  id: string
): void {
  try {
    storage.setItem(KEY, id);
  } catch {
    // Storage refused (private mode, quota): the pick holds until the page closes.
  }
}
