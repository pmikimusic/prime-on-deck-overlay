import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ISS_FILE = path.join(ROOT, 'installer', 'PrimeOnDeckOverlay.iss');

function findIscc() {
  const candidates = [
    process.env.ISCC_PATH,
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const iscc = findIscc();
if (!iscc) {
  console.error('[build-installer] Inno Setup 6 (ISCC.exe) not found.');
  console.error('Install it via: winget install -e --id JRSoftware.InnoSetup');
  process.exit(1);
}

console.log(`[Installer] Compiling ${ISS_FILE} with ${iscc}...`);
execFileSync(iscc, [ISS_FILE], { cwd: ROOT, stdio: 'inherit' });

const releaseDir = path.join(ROOT, 'dist', 'release');
const setupFiles = fs.readdirSync(releaseDir).filter((f) => f.startsWith('PrimeOnDeckOverlay-Setup-') && f.endsWith('.exe'));
for (const f of setupFiles) {
  const full = path.join(releaseDir, f);
  const mb = (fs.statSync(full).size / (1024 * 1024)).toFixed(1);
  console.log(`[Installer] Built Windows Setup Installer: ${full} (${mb} MB)`);
}
