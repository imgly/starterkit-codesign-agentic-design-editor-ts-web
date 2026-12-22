// The backend's routes in `vite` and `vite preview`, so the page on the dev server reaches the gateway, its grant and
// its export charges as it does behind serve.ts.

import type { Plugin } from 'vite';

import { CESDK_VERSION } from '@imgly/codesign-sdk';

import {
  backendFromEnv,
  localOnlyProblem,
  type BackendEnv
} from './from-env.js';
import { nodeHandler } from './node.js';

/** Vite's `host` option as an address: unset means this machine only, `true` every address. */
const hostOf = (host: string | boolean | undefined): string =>
  host === undefined || host === false
    ? 'localhost'
    : host === true
      ? '0.0.0.0'
      : host;

/** On your machine, without `DEV_USER` every request is `dev`; so it refuses `--host`, which would open it to others. */
export function backendPlugin(env: BackendEnv): Plugin {
  const local = { ...env, DEV_USER: env.DEV_USER || 'dev' };
  const handler = nodeHandler(backendFromEnv(local, CESDK_VERSION));
  const guard = (host: string | boolean | undefined) => {
    const problem = localOnlyProblem(local, hostOf(host), 'dev');
    if (problem !== undefined) throw new Error(problem);
  };
  return {
    name: 'agentic-design-editor-backend',
    configureServer(server) {
      guard(server.config.server.host);
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      guard(server.config.preview.host);
      server.middlewares.use(handler);
    }
  };
}
