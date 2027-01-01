import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'dist', 'public');
const SEA_DIR = path.join(ROOT, 'dist', 'sea');
const RELEASE_DIR = path.join(ROOT, 'dist', 'release');
const BUNDLE_PATH = path.join(SEA_DIR, 'bundle.cjs');
const SEA_CONFIG_PATH = path.join(SEA_DIR, 'sea-config.json');
const SEA_BLOB_PATH = path.join(SEA_DIR, 'sea-prep.blob');
const OUT_EXE = path.join(RELEASE_DIR, 'PrimeOnDeckOverlay.exe');

function walkFiles(dir, base = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, base));
    } else {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      results.push({ rel, full });
    }
  }
  return results;
}

async function main() {
  fs.mkdirSync(SEA_DIR, { recursive: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  if (!fs.existsSync(path.join(PUBLIC_DIR, 'overlay.html'))) {
    throw new Error('dist/public not found. Run `npm run build:client` first.');
  }

  console.log('[1/4] Bundling server into single CommonJS module with esbuild...');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server', 'index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    outfile: BUNDLE_PATH,
    external: ['node:sqlite', 'node:sea'],
    alias: {
      'better-sqlite3-multiple-ciphers': path.join(ROOT, 'scripts', 'better-sqlite3-shim.cjs'),
    },
    logLevel: 'info',
  });

  console.log('[2/4] Collecting frontend assets and generating SEA blob...');
  const assets = {};
  for (const file of walkFiles(PUBLIC_DIR)) {
    assets[`public/${file.rel}`] = file.full;
  }

  const seaConfig = {
    main: BUNDLE_PATH,
    output: SEA_BLOB_PATH,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: true,
    assets,
  };
  fs.writeFileSync(SEA_CONFIG_PATH, JSON.stringify(seaConfig, null, 2), 'utf-8');

  execFileSync(process.execPath, ['--experimental-sea-config', SEA_CONFIG_PATH], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  console.log('[3/4] Copying Node.js runtime and injecting SEA blob...');
  fs.copyFileSync(process.execPath, OUT_EXE);

  const postjectCli = path.join(ROOT, 'node_modules', 'postject', 'dist', 'cli.js');
  execFileSync(
    process.execPath,
    [
      postjectCli,
      OUT_EXE,
      'NODE_SEA_BLOB',
      SEA_BLOB_PATH,
      '--sentinel-fuse',
      'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
      '--overwrite',
    ],
    {
      cwd: ROOT,
      stdio: 'inherit',
    }
  );

  const sizeMb = (fs.statSync(OUT_EXE).size / (1024 * 1024)).toFixed(1);
  console.log(`[4/4] Built standalone executable: ${OUT_EXE} (${sizeMb} MB)`);
}

main().catch((err) => {
  console.error('[build-exe] Failed:', err);
  process.exit(1);
});
