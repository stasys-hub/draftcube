#!/usr/bin/env node
/**
 * Generates `schemas/diagram.v2.schema.json` deterministically from the built
 * `@draftcube/core` Zod v4 diagram schema (`exportDiagramJsonSchema`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportDiagramJsonSchema } from '../packages/draftcube-core/dist/index.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_PATH = path.join(ROOT_DIR, 'schemas', 'diagram.v2.schema.json');

function main() {
  const schema = exportDiagramJsonSchema();
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(schema, null, 2)}\n`, 'utf8');
  console.log(`Generated ${path.relative(ROOT_DIR, OUTPUT_PATH)}`);
}

main();
