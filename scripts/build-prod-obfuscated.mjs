/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import JavaScriptObfuscator from 'javascript-obfuscator';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const TARGETS = {
  'vipaa-backend': {
    entry: 'vipaa-backend/src/app.ts',
    outdir: 'vipaa-backend/dist-prod',
    outfile: 'app.js',
  },
  'vipaa-worker': {
    entry: 'vipaa-worker/src/index.ts',
    outdir: 'vipaa-worker/dist-prod',
    outfile: 'index.js',
  },
};

const EXTERNALS = [
  'pg-native',
  'bufferutil',
  'utf-8-validate',
  'pino-pretty',
];

async function buildTarget(targetName) {
  const cfg = TARGETS[targetName];
  if (!cfg) {
    throw new Error(`Unknown target "${targetName}". Valid targets: ${Object.keys(TARGETS).join(', ')}`);
  }

  const entryPath = path.join(ROOT_DIR, cfg.entry);
  const outDirPath = path.join(ROOT_DIR, cfg.outdir);
  const bundlePath = path.join(outDirPath, cfg.outfile);

  await fs.rm(outDirPath, { recursive: true, force: true });
  await fs.mkdir(outDirPath, { recursive: true });

  console.log(`[prod-build] Bundling & minifying ${targetName}...`);
  await esbuild.build({
    entryPoints: [entryPath],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    external: EXTERNALS,
  });

  const bundledCode = await fs.readFile(bundlePath, 'utf8');
  console.log(`[prod-build] Obfuscating ${targetName} (${(bundledCode.length / 1024).toFixed(1)} KB)...`);

  const obfuscated = JavaScriptObfuscator.obfuscate(bundledCode, {
    compact: true,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false,
    selfDefending: false,
    stringArray: true,
    stringArrayEncoding: ['base64'],
    stringArrayThreshold: 0.5,
    sourceMap: false,
    target: 'node',
  });

  const finalCode = obfuscated.getObfuscatedCode();
  await fs.writeFile(bundlePath, finalCode, 'utf8');

  const stat = await fs.stat(bundlePath);
  console.log(`[prod-build] ✅ ${targetName} -> ${path.relative(ROOT_DIR, bundlePath)} (${(stat.size / 1024).toFixed(1)} KB, no sourcemap)`);
}

async function main() {
  const args = process.argv.slice(2);
  const requested = args.length > 0 ? args : Object.keys(TARGETS);

  for (const target of requested) {
    await buildTarget(target);
  }
}

main().catch((err) => {
  console.error('[prod-build] Failed:', err);
  process.exit(1);
});
