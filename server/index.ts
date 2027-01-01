import { execFile } from 'child_process';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import {
  AppConfig,
  DeckNumber,
  ServerSnapshot,
  TrackMetadata,
  WsClientMessage,
  WsServerMessage,
} from '../shared/types';
import { ConfigStore } from './config-store';
import { MetadataResolver } from './metadata-resolver';
import { OnAirEngine } from './on-air-engine';
import { SetlistLogger } from './setlist-logger';
import { PrimeSimulator, SIM_PRESETS } from './simulator';
import { StageLinqBridge } from './stagelinq-bridge';

function parseArg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const PORT = Number(parseArg('--port', process.env.PORT || '8090'));
const HOST = parseArg('--bind', process.env.HOST || '0.0.0.0');
const START_SIMULATOR = process.argv.includes('--sim');
const NO_OPEN = process.argv.includes('--no-open');
const EXPLICIT_DATA_DIR = parseArg('--data-dir', process.env.PRIME_DATA_DIR || '');

interface NodeSeaApi {
  isSea(): boolean;
  getRawAsset(key: string): ArrayBuffer;
}

let seaApi: NodeSeaApi | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  seaApi = require('node:sea') as NodeSeaApi;
} catch {
  seaApi = null;
}
const IS_SEA = Boolean(seaApi?.isSea());

// Resolve project root when running from source (tsx or compiled dist)
const PROJECT_ROOT = fs.existsSync(path.resolve(__dirname, '../package.json'))
  ? path.resolve(__dirname, '..')
  : path.resolve(__dirname, '../../..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'dist', 'public');

// Writable data directory for config.json, cache/, and setlists/
// Packaged .exe stores user data in Documents\Prime On Deck Overlay so it works from Program Files without UAC issues.
const DATA_DIR = EXPLICIT_DATA_DIR
  ? path.resolve(EXPLICIT_DATA_DIR)
  : IS_SEA
    ? path.join(os.homedir(), 'Documents', 'Prime On Deck Overlay')
    : PROJECT_ROOT;
fs.mkdirSync(DATA_DIR, { recursive: true });

function openBrowserUrl(url: string): void {
  if (NO_OPEN) return;
  try {
    if (process.platform === 'win32') {
      execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {});
    } else if (process.platform === 'darwin') {
      execFile('open', [url], () => {});
    } else {
      execFile('xdg-open', [url], () => {});
    }
  } catch {
    // non-fatal
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

const configStore = new ConfigStore(DATA_DIR);
if (START_SIMULATOR) {
  configStore.update({ simulatorEnabled: true });
}

const metadataResolver = new MetadataResolver(DATA_DIR);
const setlistLogger = new SetlistLogger(DATA_DIR);
const onAirEngine = new OnAirEngine(configStore.get());

const liveBridge = new StageLinqBridge(metadataResolver, () => configStore.get().onlineMetadataFallback);
const simulator = new PrimeSimulator(metadataResolver);

function isSim(): boolean {
  return configStore.get().simulatorEnabled;
}

function getActiveDecks() {
  return isSim() ? simulator.getDecks() : liveBridge.getDecks();
}

function getActiveConnection() {
  return isSim() ? simulator.getConnectionStatus() : liveBridge.getConnectionStatus();
}

function buildSnapshot(): ServerSnapshot {
  return {
    config: configStore.get(),
    connection: getActiveConnection(),
    decks: getActiveDecks(),
    nowPlaying: onAirEngine.getState(),
    setlist: setlistLogger.getEntries(),
    sessionStartedAt: setlistLogger.getSessionStartedAt(),
  };
}

const clients = new Set<WebSocket>();

function broadcast(msg: WsServerMessage): void {
  if (clients.size === 0) return;
  const payload = JSON.stringify(msg);
  for (const ws of clients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function sendTo(ws: WebSocket, msg: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function evaluateNow(): void {
  const decks = getActiveDecks();
  onAirEngine.evaluate(decks, Date.now());
}

// Wire On-Air Engine events
onAirEngine.on('nowPlayingChanged', (state) => {
  broadcast({ type: 'nowPlaying', data: state });
});

onAirEngine.on('trackBroadcasted', (deck: DeckNumber, track: TrackMetadata) => {
  setlistLogger.recordTrack(deck, track);
});

setlistLogger.on('change', (entries) => {
  broadcast({ type: 'setlist', data: entries });
});

// Wire Live Bridge events
liveBridge.on('connectionChanged', (status) => {
  if (!isSim()) {
    broadcast({ type: 'connection', data: status });
  }
});

liveBridge.on('crossfaderChanged', (xf: number) => {
  if (!isSim()) {
    onAirEngine.setCrossfader(xf);
    evaluateNow();
  }
});

liveBridge.on('decksUpdated', (decks) => {
  if (!isSim()) {
    onAirEngine.evaluate(decks, Date.now());
    broadcast({ type: 'decks', data: decks });
  }
});

liveBridge.on('metadataEnriched', (_deck: DeckNumber, track: TrackMetadata) => {
  if (!isSim()) {
    setlistLogger.enrichLatest(track);
  }
});

liveBridge.on('beat', (beatData) => {
  if (!isSim()) {
    const active = onAirEngine.getState();
    if (active.visible && active.deck === beatData.deck) {
      broadcast({ type: 'beat', data: beatData });
    }
  }
});

// Wire Simulator events
simulator.on('connectionChanged', (status) => {
  if (isSim()) {
    broadcast({ type: 'connection', data: status });
  }
});

simulator.on('crossfaderChanged', (xf: number) => {
  if (isSim()) {
    onAirEngine.setCrossfader(xf);
    evaluateNow();
  }
});

simulator.on('decksUpdated', (decks) => {
  if (isSim()) {
    onAirEngine.evaluate(decks, Date.now());
    broadcast({ type: 'decks', data: decks });
  }
});

simulator.on('beat', (beatData) => {
  if (isSim()) {
    const active = onAirEngine.getState();
    if (active.visible && active.deck === beatData.deck) {
      broadcast({ type: 'beat', data: beatData });
    }
  }
});

// Handle Config updates (including switching between Live StageLinQ and Simulator)
let lastSimMode = isSim();
configStore.on('change', (newCfg: AppConfig) => {
  onAirEngine.updateConfig(newCfg);

  if (newCfg.simulatorEnabled !== lastSimMode) {
    lastSimMode = newCfg.simulatorEnabled;
    onAirEngine.reset();
    if (newCfg.simulatorEnabled) {
      simulator.start();
      onAirEngine.setCrossfader(simulator.getCrossfader());
    } else {
      simulator.stop();
      onAirEngine.setCrossfader(liveBridge.getConnectionStatus().crossfader);
    }
    evaluateNow();
    broadcast({ type: 'snapshot', data: buildSnapshot() });
    return;
  }

  evaluateNow();
  broadcast({ type: 'config', data: newCfg });
  broadcast({ type: 'decks', data: getActiveDecks() });
});

// Periodic 10Hz evaluator so switchDelayMs and hideDelayMs trigger accurately even when idle
const evalTimer = setInterval(() => {
  evaluateNow();
}, 100);

// Periodic 1Hz debug inspector push when live
const debugTimer = setInterval(() => {
  if (!isSim() && clients.size > 0) {
    const entries = liveBridge.getDebugEntries();
    if (entries.length > 0) {
      broadcast({ type: 'debug', data: entries });
    }
  }
}, 1000);

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8');
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(json);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  // API Routes
  if (pathname === '/api/snapshot' && req.method === 'GET') {
    return sendJson(res, 200, buildSnapshot());
  }

  if (pathname === '/api/config' && req.method === 'GET') {
    return sendJson(res, 200, configStore.get());
  }

  if (pathname === '/api/config' && req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const updated = configStore.update(body as Partial<AppConfig>);
      return sendJson(res, 200, updated);
    } catch {
      return sendJson(res, 400, { error: 'Invalid JSON body' });
    }
  }

  if (pathname === '/api/presets' && req.method === 'GET') {
    return sendJson(res, 200, SIM_PRESETS);
  }

  if (pathname === '/api/debug' && req.method === 'GET') {
    return sendJson(res, 200, liveBridge.getDebugEntries());
  }

  if (pathname === '/api/retrigger' && req.method === 'POST') {
    broadcast({ type: 'retriggerShowcase' });
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/setlist/clear' && req.method === 'POST') {
    setlistLogger.clear();
    return sendJson(res, 200, { ok: true, tracks: [] });
  }

  if (pathname === '/api/setlist/export' && req.method === 'GET') {
    const format = (url.searchParams.get('format') || 'txt').toLowerCase();
    const setTitle = url.searchParams.get('title') || undefined;
    const dateStamp = setlistLogger.getDateStamp();

    if (format === 'mixcloud') {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="tracklist-mixcloud-${dateStamp}.txt"`,
      });
      return res.end(setlistLogger.toMixcloud());
    }
    if (format === 'youtube') {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="tracklist-youtube-${dateStamp}.txt"`,
      });
      return res.end(setlistLogger.toYoutube());
    }
    if (format === 'soundcloud') {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="tracklist-soundcloud-${dateStamp}.txt"`,
      });
      return res.end(setlistLogger.toSoundcloud(setTitle));
    }
    if (format === 'json') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="setlist-${dateStamp}.json"`,
      });
      return res.end(
        JSON.stringify(
          {
            sessionStartedAt: setlistLogger.getSessionStartedAt(),
            tracks: setlistLogger.getEntries(),
          },
          null,
          2
        )
      );
    }
    if (format === 'csv') {
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="setlist-${dateStamp}.csv"`,
      });
      return res.end(setlistLogger.toCsv());
    }
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="setlist-${dateStamp}.txt"`,
    });
    return res.end(setlistLogger.toText());
  }

  // Artwork endpoint
  const artMatch = /^\/api\/artwork\/([a-f0-9]+)$/i.exec(pathname);
  if (artMatch && req.method === 'GET') {
    const art = metadataResolver.getArtwork(artMatch[1]);
    if (!art) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': art.mime,
      'Content-Length': art.buf.length,
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(art.buf);
  }

  // Static Frontend Routing (/overlay, /dashboard, /)
  let targetRel = pathname;
  if (pathname === '/' || pathname === '/dashboard') {
    targetRel = '/dashboard.html';
  } else if (pathname === '/overlay') {
    targetRel = '/overlay.html';
  }

  const safeRel = path.posix.normalize(targetRel.replace(/\\/g, '/')).replace(/^(\.\.\/)+/, '');

  // When packaged as a standalone SEA .exe, serve embedded frontend assets from inside the binary
  if (IS_SEA && seaApi) {
    const assetKey = `public${safeRel.startsWith('/') ? safeRel : '/' + safeRel}`;
    try {
      const raw = seaApi.getRawAsset(assetKey);
      const data = Buffer.from(raw);
      const ext = path.extname(safeRel).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      });
      return res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
  }

  const safePath = path.normalize(targetRel).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(
        'Frontend build not found yet. Run `npm run build` first, or use Vite dev server on http://localhost:5173.'
      );
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  });
});

// WebSocket Hub
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  clients.add(ws);
  sendTo(ws, { type: 'snapshot', data: buildSnapshot() });
  if (!isSim()) {
    const entries = liveBridge.getDebugEntries();
    if (entries.length > 0) sendTo(ws, { type: 'debug', data: entries });
  }

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf-8')) as WsClientMessage;
      if (msg.type === 'updateConfig') {
        configStore.update(msg.patch);
      } else if (msg.type === 'retriggerShowcase') {
        broadcast({ type: 'retriggerShowcase' });
      } else if (msg.type === 'clearSetlist') {
        setlistLogger.clear();
      } else if (msg.type === 'simAction') {
        if (!isSim()) {
          configStore.update({ simulatorEnabled: true });
        }
        simulator.handleAction(msg.action);
      }
    } catch {
      // ignore malformed client messages
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
  });
});

async function bootstrap(): Promise<void> {
  if (isSim()) {
    simulator.start();
  }

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      const dashboardUrl = `http://localhost:${PORT}/dashboard`;
      console.log('');
      console.log(`  Prime On Deck Overlay is already running on port ${PORT}.`);
      console.log(`  Opening Dashboard: ${dashboardUrl}`);
      console.log('');
      openBrowserUrl(dashboardUrl);
      setTimeout(() => process.exit(0), 2500);
      return;
    }
    console.error('[PrimeOnDeckOverlay] Server error:', err);
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    const dashboardUrl = `http://localhost:${PORT}/dashboard`;
    console.log('');
    console.log('  ╔══════════════════════════════════════════════════════════╗');
    console.log('  ║      PRIME ON DECK OVERLAY — Denon Prime 4+ Suite       ║');
    console.log('  ╠══════════════════════════════════════════════════════════╣');
    console.log(`  ║  OBS Browser Source:  http://localhost:${PORT}/overlay      ║`);
    console.log(`  ║  Control Dashboard:   http://localhost:${PORT}/dashboard    ║`);
    console.log(`  ║  Mode:                ${(isSim() ? 'Virtual Simulator' : 'Live StageLinQ').padEnd(34)} ║`);
    console.log('  ╚══════════════════════════════════════════════════════════╝');
    console.log(`  Data & Setlists folder: ${DATA_DIR}`);
    console.log('  Keep this window open while streaming. Close it (or Ctrl+C) to stop.');
    console.log('');

    if (IS_SEA) {
      openBrowserUrl(dashboardUrl);
    }
  });

  liveBridge.start().catch((err) => {
    console.warn('[StageLinQ] Listener startup warning:', err instanceof Error ? err.message : err);
  });
}

process.on('SIGINT', async () => {
  console.log('\n[PrimeOnDeckOverlay] Shutting down...');
  clearInterval(evalTimer);
  clearInterval(debugTimer);
  simulator.stop();
  await liveBridge.stop();
  wss.close();
  server.close(() => process.exit(0));
});

void bootstrap();
