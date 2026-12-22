// Where the agent's edit code runs, from the page's `?isolation=` parameter and the build's floor.

import type { EditIsolation } from '@imgly/codesign-sdk/browser';

const LEVELS: readonly EditIsolation[] = ['none', 'worker', 'standard'];

const rank = (level: string | null | undefined): number =>
  LEVELS.findIndex((l) => l === level);

/** The level the parameter names, never below `floor` (`VITE_AGENTIC_DESIGN_EDITOR_ISOLATION`); `none` when neither names one. */
export function isolationFrom(
  param: string | null,
  floor: string | undefined = import.meta.env
    .VITE_AGENTIC_DESIGN_EDITOR_ISOLATION
): EditIsolation {
  return LEVELS[Math.max(0, rank(param), rank(floor))]!;
}
