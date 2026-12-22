// The production server: the page's build (`dist/`) and the backend's routes, on one origin.
//   npm run build && npm run build:server && npm start

import { createServer } from 'node:http';

import { CESDK_VERSION } from '@imgly/codesign-sdk';

import { backendFromEnv, localOnlyProblem } from './from-env.js';
import { nodeHandler } from './node.js';
import { siteHandler } from './site.js';

const env = process.env;
const host = env.HOST || '127.0.0.1';
const port = Number(env.PORT || 8080);
const problem = localOnlyProblem(env, host);
if (problem !== undefined) {
  console.error(problem);
  process.exit(1);
}

const backend = nodeHandler(backendFromEnv(env, CESDK_VERSION));
const site = siteHandler(env.SITE_DIR || 'dist');

createServer((req, res) => void backend(req, res, () => site(req, res))).listen(
  port,
  host,
  () => console.log(`agentic design editor: http://${host}:${port}/`)
);
