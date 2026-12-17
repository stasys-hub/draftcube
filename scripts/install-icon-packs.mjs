#!/usr/bin/env node
/**
 * Optional CLI installer for Draftcube curated icon packs (ADR-0006).
 *
 * Usage:
 *   node scripts/install-icon-packs.mjs [--data-dir ./data] <pack-id> [...]
 *   INSTALL_ICON_PACKS=cloud-native-isometric,simple-icons-infra node scripts/install-icon-packs.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_DIST_ENTRY = path.join(ROOT_DIR, 'packages', 'draftcube-server', 'dist', 'index.js');

function printHelp(curatedPacks) {
  console.log('Usage: node scripts/install-icon-packs.mjs [--data-dir <path>] <pack-id...>');
  console.log('');
  console.log('Options:');
  console.log('  --data-dir <path>  Target data directory (default: DATA_DIR or ./data)');
  console.log('  --list, -l         List available curated icon packs and exit');
  console.log('  --help, -h         Show this help message');
  console.log('');
  console.log('Environment:');
  console.log(
    '  INSTALL_ICON_PACKS Comma-separated pack IDs used when no positional args are passed'
  );
  console.log('');
  console.log('Available curated packs:');
  for (const pack of curatedPacks) {
    console.log(`  - ${pack.id} (${pack.license}) — ${pack.name}`);
    console.log(`    Attribution: ${pack.attribution}`);
    console.log(`    Source: ${pack.sourceUrl}`);
  }
}

function parseArgs(argv, env) {
  let dataDir = env.DATA_DIR?.trim() || './data';
  let listOnly = false;
  let showHelp = false;
  const packIds = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) {
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      showHelp = true;
    } else if (arg === '--list' || arg === '-l') {
      listOnly = true;
    } else if (arg === '--data-dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing value for --data-dir.');
      }
      dataDir = next;
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim();
      if (!value) {
        throw new Error('Missing value for --data-dir.');
      }
      dataDir = value;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      packIds.push(arg);
    }
  }

  if (packIds.length === 0 && env.INSTALL_ICON_PACKS) {
    for (const part of env.INSTALL_ICON_PACKS.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        packIds.push(trimmed);
      }
    }
  }

  return { dataDir, listOnly, showHelp, packIds: Array.from(new Set(packIds)) };
}

async function main() {
  if (!fs.existsSync(SERVER_DIST_ENTRY)) {
    console.error(
      'Missing packages/draftcube-server/dist/index.js. Run "npm run build --workspace=packages/draftcube-server" first.'
    );
    process.exit(1);
  }

  const serverModule = await import(pathToFileURL(SERVER_DIST_ENTRY).href);
  const { CURATED_PACKS, FileSystemPackManager } = serverModule;

  const { dataDir, listOnly, showHelp, packIds } = parseArgs(process.argv.slice(2), process.env);

  if (showHelp || listOnly) {
    printHelp(CURATED_PACKS);
    return;
  }

  if (packIds.length === 0) {
    console.log('No icon packs requested. Pass pack IDs as arguments or set INSTALL_ICON_PACKS.');
    printHelp(CURATED_PACKS);
    return;
  }

  const curatedById = new Map(CURATED_PACKS.map((pack) => [pack.id, pack]));
  const unknownIds = packIds.filter((id) => !curatedById.has(id));
  if (unknownIds.length > 0) {
    console.error(`Unknown curated pack ID(s): ${unknownIds.join(', ')}`);
    console.error(`Available packs: ${CURATED_PACKS.map((pack) => pack.id).join(', ')}`);
    process.exit(1);
  }

  const manager = new FileSystemPackManager({ dataDir });
  console.log(`Installing ${packIds.length} icon pack(s) into ${manager.getPacksDir()}...`);

  for (const id of packIds) {
    const installed = await manager.installCuratedPack(id);
    console.log('');
    console.log(`Installed "${installed.name}" (${installed.id}): ${installed.icons.length} icons`);
    console.log(`  License:     ${installed.license} (${installed.licenseUrl})`);
    console.log(`  Attribution: ${installed.attribution}`);
    console.log(`  Source:      ${installed.sourceUrl}`);
    if (installed.noDerivatives) {
      console.log('  Notice:      Assets stored strictly unmodified (NoDerivatives).');
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
