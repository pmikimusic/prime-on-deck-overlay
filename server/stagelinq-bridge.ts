import { EventEmitter } from 'events';
import {
  ActingAsDevice,
  ConnectionHealth,
  StageLinqInstance,
  type BeatData,
  type ConnectionInfo,
  type PlayerStatus,
  type ServiceMessage,
  type StateData,
} from 'stagelinq';
import {
  ChannelAssignment,
  ConnectionStatus,
  DatabaseStatus,
  DebugStateEntry,
  DeckNumber,
  DeckState,
} from '../shared/types';
import { MetadataResolver } from './metadata-resolver';

const LAYER_TO_DECK: Record<string, DeckNumber> = {
  A: 1,
  B: 2,
  C: 3,
  D: 4,
};

/**
 * Engine OS reports /Mixer/CrossfaderPosition and /Mixer/CH*faderPosition as
 * 7-bit MIDI values divided by 100 (0.00..1.27, with physical center at ~0.635).
 */
export const MIXER_MIDI_SCALE_MAX = 1.27;

export function normalizeMixerPosition(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  if (raw > 1.35) {
    return Math.max(0, Math.min(1, raw / 127));
  }
  return Math.max(0, Math.min(1, raw / MIXER_MIDI_SCALE_MAX));
}

export function isLocalNetworkPath(networkPath: string): boolean {
  if (!networkPath) return false;
  if (/\(Unknown\)/i.test(networkPath)) return false;
  if (/^streaming:\/\//i.test(networkPath)) return false;
  if (/(?:soundcloud|tidal|beatport|beatsource|apple|dropbox|amazon)/i.test(networkPath)) {
    return false;
  }
  return true;
}

/**
 * Computes a collision-free trackId:
 * - Local USB/SSD files keep their exact TrackNetworkPath (unchanged behavior).
 * - Streaming tracks (SoundCloud, TIDAL, Beatport, etc.) key on fresh TrackUri + Artist + Title
 *   so consecutive or multi-deck streaming tracks never collide on a shared/placeholder TrackNetworkPath.
 */
export function computeDeckTrackId(params: {
  networkPath: string;
  freshTrackUri: string;
  artist: string;
  title: string;
  isStreaming: boolean;
}): string {
  const { networkPath, freshTrackUri, artist, title, isStreaming } = params;
  if (!isStreaming && isLocalNetworkPath(networkPath)) {
    return networkPath;
  }
  if (freshTrackUri && !freshTrackUri.startsWith('file://')) {
    return `${freshTrackUri}|${artist}|${title}`;
  }
  return `stream://${artist}|${title}`;
}

function createEmptyDeck(deck: DeckNumber): DeckState {
  return {
    deck,
    loaded: false,
    playing: false,
    master: false,
    fader: 0,
    rawExternalVolume: null,
    rawChannelFader: null,
    channelAssignment: null,
    effectiveVolume: 0,
    bpm: 0,
    beat: 0,
    positionSec: 0,
    durationSec: 0,
    speed: 1,
    networkPath: '',
    trackUri: '',
    dbSourceName: '',
    trackPath: '',
    trackPathAbsolute: '',
    deviceId: '',
    track: null,
    aboveThresholdSince: null,
  };
}

function resolveDeckNumber(status: PlayerStatus): DeckNumber | null {
  const layer = String(status.layer || '').trim().toUpperCase();
  if (LAYER_TO_DECK[layer]) return LAYER_TO_DECK[layer];

  const deckStr = String(status.deck || '').trim().toUpperCase();
  const suffix = deckStr.slice(-1);
  if (LAYER_TO_DECK[suffix]) return LAYER_TO_DECK[suffix];

  const num = Number(status.player || parseInt(deckStr, 10) || 0);
  if (num >= 1 && num <= 4) return num as DeckNumber;
  return null;
}

function parseAssignment(json: Record<string, unknown>): ChannelAssignment | null {
  const rawStr = typeof json.string === 'string' ? json.string.toUpperCase() : null;
  if (rawStr) {
    if (rawStr.includes('THRU') || rawStr.includes('THROUGH')) return 'THRU';
    if (rawStr === 'A' || rawStr.includes('LEFT')) return 'A';
    if (rawStr === 'B' || rawStr.includes('RIGHT')) return 'B';
  }
  const val = typeof json.value === 'number' ? Math.round(json.value) : null;
  if (val === 0) return 'A';
  if (val === 1) return 'THRU';
  if (val === 2) return 'B';
  return null;
}

export class StageLinqBridge extends EventEmitter {
  private stageLinq: StageLinqInstance | null = null;
  private health: ConnectionHealth | null = null;
  private metadataResolver: MetadataResolver;
  private getOnlineFallback: () => boolean;
  private decks: Map<DeckNumber, DeckState> = new Map();
  private trackUriMeta: Map<DeckNumber, { uri: string; updatedAt: number; fresh: boolean }> = new Map();
  private databases: Map<string, DatabaseStatus> = new Map();
  private debugStates: Map<string, DebugStateEntry> = new Map();
  private connection: ConnectionStatus;
  private lastBeatEmitAt = 0;
  private running = false;

  constructor(metadataResolver: MetadataResolver, getOnlineFallback: () => boolean) {
    super();
    this.metadataResolver = metadataResolver;
    this.getOnlineFallback = getOnlineFallback;
    for (const n of [1, 2, 3, 4] as DeckNumber[]) {
      this.decks.set(n, createEmptyDeck(n));
      this.trackUriMeta.set(n, { uri: '', updatedAt: 0, fresh: false });
    }
    this.connection = {
      mode: 'live',
      connected: false,
      deviceName: null,
      deviceIp: null,
      softwareName: null,
      softwareVersion: null,
      crossfader: 0.5,
      databases: [],
    };
  }

  getDecks(): DeckState[] {
    return ([1, 2, 3, 4] as DeckNumber[]).map((n) => {
      const d = this.decks.get(n)!;
      return { ...d, track: d.track ? { ...d.track } : null };
    });
  }

  getConnectionStatus(): ConnectionStatus {
    return {
      ...this.connection,
      databases: Array.from(this.databases.values()),
    };
  }

  getDebugEntries(): DebugStateEntry[] {
    return Array.from(this.debugStates.values()).sort((a, b) => a.path.localeCompare(b.path));
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.connectInstance();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.health?.stop();
    this.health = null;
    if (this.stageLinq) {
      try {
        await this.stageLinq.disconnect();
      } catch {
        // ignore disconnect errors on shutdown
      }
      this.stageLinq = null;
    }
    this.connection.connected = false;
    this.emit('connectionChanged', this.getConnectionStatus());
  }

  private async connectInstance(): Promise<void> {
    const instance = new StageLinqInstance({
      downloadDbSources: true,
      enableFileTranfer: true,
      maxRetries: 5,
      actingAs: ActingAsDevice.NowPlaying,
    });
    this.stageLinq = instance;

    instance.devices.on('connected', (info: ConnectionInfo) => {
      this.connection.connected = true;
      this.connection.deviceName = info.source || 'Denon Prime 4+';
      this.connection.deviceIp = info.address;
      this.connection.softwareName = info.software?.name || 'Engine OS';
      this.connection.softwareVersion = info.software?.version || '';
      console.log(
        `[StageLinQ] Connected to ${this.connection.deviceName} (${info.address}) [${this.connection.softwareName} ${this.connection.softwareVersion}]`
      );
      this.emit('connectionChanged', this.getConnectionStatus());
    });

    instance.devices.on('ready', () => {
      console.log('[StageLinQ] Ready and receiving state updates');
      this.emit('connectionChanged', this.getConnectionStatus());
    });

    instance.databases.on('dbDownloading', (sourceName: string, dbPath: string) => {
      this.databases.set(sourceName, {
        source: sourceName,
        status: 'downloading',
        percent: 0,
        dbPath,
      });
      this.emit('connectionChanged', this.getConnectionStatus());
    });

    instance.databases.on('dbProgress', (sourceName: string, _total: number, _bytes: number, percent: number) => {
      const existing = this.databases.get(sourceName);
      if (existing) {
        existing.percent = Math.min(100, Math.round(percent));
        this.emit('connectionChanged', this.getConnectionStatus());
      }
    });

    instance.databases.on('dbDownloaded', (sourceName: string, dbPath: string) => {
      const trackCount = this.metadataResolver.registerDatabase(sourceName, dbPath);
      this.databases.set(sourceName, {
        source: sourceName,
        status: 'ready',
        percent: 100,
        dbPath,
        trackCount,
      });
      console.log(`[StageLinQ] Database ready: ${sourceName} (${trackCount ?? '?'} tracks)`);
      this.emit('connectionChanged', this.getConnectionStatus());

      // Re-enrich any currently loaded decks now that m.db has arrived
      for (const d of this.decks.values()) {
        if (d.track) {
          void this.enrichDeckMetadata(d);
        }
      }
    });

    instance.devices.on('stateChanged', (status: PlayerStatus) => this.handlePlayerStatus(status));
    instance.devices.on('nowPlaying', (status: PlayerStatus) => this.handlePlayerStatus(status));
    instance.devices.on('trackLoaded', (status: PlayerStatus) => this.handlePlayerStatus(status));
    instance.devices.on('message', (info: ConnectionInfo, msg: ServiceMessage<StateData>) =>
      this.handleRawStateMessage(info, msg)
    );
    instance.devices.on('beatMessage', (info: ConnectionInfo, data: BeatData) =>
      this.handleBeatMessage(info, data)
    );

    // Health monitor with auto-reconnection
    const health = new ConnectionHealth({
      heartbeatInterval: 5000,
      staleTimeout: 25000,
      maxReconnectAttempts: 10,
      reconnectDelay: 3000,
    });
    health.setReconnectCallback(async () => {
      if (!this.running) return false;
      console.warn('[StageLinQ] Connection stale — attempting reconnect...');
      this.connection.connected = false;
      this.emit('connectionChanged', this.getConnectionStatus());
      try {
        await instance.disconnect();
      } catch {
        // ignore
      }
      if (!this.running) return false;
      await this.connectInstance();
      return true;
    });
    this.health = health;

    try {
      await instance.connect();
      console.log('[StageLinQ] Listening on UDP 51337 for Denon Prime 4+...');
    } catch (err) {
      console.error('[StageLinQ] Failed to start listener:', err);
    }
  }

  private normalizeExternalVolume(raw: number): number {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    if (raw > 1.05 && raw <= 1.35) {
      return Math.max(0, Math.min(1, raw / MIXER_MIDI_SCALE_MAX));
    }
    return Math.max(0, Math.min(1, raw));
  }

  private recordDebug(pathName: string, json: unknown): void {
    const valStr = typeof json === 'string' ? json : JSON.stringify(json);
    this.debugStates.set(pathName, {
      path: pathName,
      value: valStr.length > 160 ? `${valStr.slice(0, 160)}…` : valStr,
      updatedAt: Date.now(),
    });
    if (this.debugStates.size > 150) {
      const firstKey = this.debugStates.keys().next().value;
      if (firstKey) this.debugStates.delete(firstKey);
    }
  }

  private handleRawStateMessage(info: ConnectionInfo, msg: ServiceMessage<StateData>): void {
    this.health?.recordActivity();
    if (!this.connection.connected) {
      this.connection.connected = true;
      this.connection.deviceIp = info.address;
      this.connection.deviceName = info.source || 'Denon Prime 4+';
      this.emit('connectionChanged', this.getConnectionStatus());
    }

    const name = msg.message?.name;
    const json = msg.message?.json as Record<string, unknown> | undefined;
    if (!name || !json) return;

    this.recordDebug(name, json);

    // Channel faders: /Mixer/CH1faderPosition .. /Mixer/CH4faderPosition (0.00..1.27)
    const chFaderMatch = /\/(?:Client\/)?Mixer\/CH([1-4])faderPosition$/i.exec(name);
    if (chFaderMatch && typeof json.value === 'number') {
      const deckNum = Number(chFaderMatch[1]) as DeckNumber;
      const d = this.decks.get(deckNum)!;
      d.rawChannelFader = json.value;
      d.fader = normalizeMixerPosition(json.value);
      this.emit('decksUpdated', this.getDecks());
      return;
    }

    // Crossfader position (0.00..1.27, center ~0.635 -> 0.50 / 50%)
    if (/\/Mixer\/CrossfaderPosition$/i.test(name) && typeof json.value === 'number') {
      const xf = normalizeMixerPosition(json.value);
      this.connection.crossfader = xf;
      this.emit('crossfaderChanged', xf);
      this.emit('connectionChanged', this.getConnectionStatus());
      return;
    }

    // Channel crossfader assignments
    const assignMatch = /\/Mixer\/ChannelAssignment([1-4])$/i.exec(name);
    if (assignMatch) {
      const deckNum = Number(assignMatch[1]) as DeckNumber;
      const d = this.decks.get(deckNum)!;
      d.channelAssignment = parseAssignment(json);
      this.emit('decksUpdated', this.getDecks());
      return;
    }

    // DeckIsMaster
    const masterMatch = /\/Engine\/Deck([1-4])\/DeckIsMaster$/i.exec(name);
    if (masterMatch && typeof json.state === 'boolean') {
      const deckNum = Number(masterMatch[1]) as DeckNumber;
      const d = this.decks.get(deckNum)!;
      d.master = json.state;
      this.emit('decksUpdated', this.getDecks());
      return;
    }

    // Direct TrackUri capture (arrives immediately without waiting for Player queue)
    const trackUriMatch = /\/Engine\/Deck([1-4])\/Track\/TrackUri$/i.exec(name);
    if (trackUriMatch && typeof json.string === 'string') {
      const deckNum = Number(trackUriMatch[1]) as DeckNumber;
      const newUri = json.string.trim();
      const meta = this.trackUriMeta.get(deckNum)!;
      if (newUri !== meta.uri) {
        meta.uri = newUri;
        meta.updatedAt = Date.now();
        meta.fresh = Boolean(newUri);
        const d = this.decks.get(deckNum)!;
        d.trackUri = newUri;
        if (d.track && (d.track.title || d.track.artist)) {
          const isStreaming =
            !isLocalNetworkPath(d.networkPath) ||
            Boolean(newUri && !newUri.startsWith('file://')) ||
            d.trackPath.startsWith('streaming://') ||
            !d.dbSourceName;
          const nextTrackId = computeDeckTrackId({
            networkPath: d.networkPath,
            freshTrackUri: meta.fresh ? newUri : '',
            artist: d.track.artist,
            title: d.track.title,
            isStreaming,
          });
          if (nextTrackId !== d.track.trackId) {
            d.track = {
              ...d.track,
              trackId: nextTrackId,
              isStreaming,
              artworkUrl: null,
              artworkVersion: 0,
            };
          }
          void this.enrichDeckMetadata(d);
          this.emit('decksUpdated', this.getDecks());
        }
      }
      return;
    }
  }

  private handlePlayerStatus(status: PlayerStatus): void {
    this.health?.recordActivity();
    if (!this.connection.connected) {
      this.connection.connected = true;
      this.connection.deviceIp = status.address || this.connection.deviceIp;
      this.connection.deviceName = this.connection.deviceName || 'Denon Prime 4+';
      this.emit('connectionChanged', this.getConnectionStatus());
    }

    const deckNum = resolveDeckNumber(status);
    if (!deckNum) return;

    const d = this.decks.get(deckNum)!;
    let trackChanged = false;

    if (typeof status.playState === 'boolean') {
      d.playing = status.playState;
    } else if (typeof status.play === 'boolean') {
      d.playing = status.play;
    }

    if (typeof status.songLoaded === 'boolean') {
      d.loaded = status.songLoaded;
    }
    if (typeof status.masterStatus === 'boolean') {
      d.master = status.masterStatus;
    }
    if (typeof status.currentBpm === 'number' && status.currentBpm > 0) {
      d.bpm = status.currentBpm;
    }
    if (typeof status.trackLength === 'number' && status.trackLength > 0) {
      // Engine OS can report samples (at 44.1kHz > 100000) or seconds
      d.durationSec = status.trackLength > 100000 ? status.trackLength / 44100 : status.trackLength;
    }

    if (typeof status.externalMixerVolume === 'number') {
      d.rawExternalVolume = status.externalMixerVolume;
      // Use ExternalMixerVolume if channel fader path hasn't reported, or keep in sync
      if (d.rawChannelFader === null) {
        d.fader = this.normalizeExternalVolume(status.externalMixerVolume);
      }
    }

    const netPath = typeof status.trackNetworkPath === 'string' ? status.trackNetworkPath.trim() : '';
    const statusUri = typeof status.trackUri === 'string' ? status.trackUri.trim() : '';
    const title = typeof status.title === 'string' ? status.title.trim() : d.track?.title || '';
    const artist = typeof status.artist === 'string' ? status.artist.trim() : d.track?.artist || '';
    const uriMeta = this.trackUriMeta.get(deckNum)!;

    const titleChanged = Boolean(title && d.track?.title !== title);
    const artistChanged = Boolean(artist && d.track?.artist !== artist);
    const netPathChanged = Boolean(netPath && d.networkPath !== netPath);

    if (netPathChanged) {
      d.networkPath = netPath;
      trackChanged = true;
    }

    if (statusUri && statusUri !== uriMeta.uri) {
      uriMeta.uri = statusUri;
      uriMeta.updatedAt = Date.now();
      uriMeta.fresh = true;
      d.trackUri = statusUri;
      trackChanged = true;
    } else if ((titleChanged || artistChanged || netPathChanged) && Date.now() - uriMeta.updatedAt > 5000) {
      // A new track loaded before a new TrackUri arrived: do not reuse the previous track's URI
      uriMeta.fresh = false;
      if (isLocalNetworkPath(netPath)) {
        d.trackUri = '';
        uriMeta.uri = '';
      }
    }

    if (status.dbSourceName !== undefined) d.dbSourceName = status.dbSourceName;
    if (status.trackPath !== undefined) d.trackPath = status.trackPath;
    if (status.trackPathAbsolute !== undefined) d.trackPathAbsolute = status.trackPathAbsolute;
    if (status.deviceId) d.deviceId = status.deviceId;

    if (titleChanged || artistChanged) trackChanged = true;

    const activeTrackUri = uriMeta.fresh ? d.trackUri : '';
    const isStreaming =
      !isLocalNetworkPath(d.networkPath) ||
      Boolean(activeTrackUri && !activeTrackUri.startsWith('file://')) ||
      d.trackPath.startsWith('streaming://') ||
      !d.dbSourceName;

    const trackId = computeDeckTrackId({
      networkPath: d.networkPath,
      freshTrackUri: activeTrackUri,
      artist,
      title,
      isStreaming,
    });

    if ((title || artist) && (trackChanged || !d.track || d.track.trackId !== trackId)) {
      const sameTrack = d.track?.trackId === trackId;

      d.track = {
        trackId,
        artist,
        title,
        label: sameTrack ? d.track!.label : '',
        year: sameTrack ? d.track!.year : '',
        album: sameTrack ? d.track!.album : '',
        genre: status.genre || (sameTrack ? d.track!.genre : ''),
        key: status.key || (sameTrack ? d.track!.key : ''),
        bpm: d.bpm,
        durationSec: d.durationSec,
        artworkUrl: sameTrack ? d.track!.artworkUrl : null,
        artworkVersion: sameTrack ? d.track!.artworkVersion : 0,
        metadataSource: sameTrack ? d.track!.metadataSource : 'statemap',
        isStreaming,
      };

      void this.enrichDeckMetadata(d);
    } else if (d.track) {
      if (status.genre) d.track.genre = status.genre;
      if (status.key) d.track.key = status.key;
      if (d.bpm > 0) d.track.bpm = d.bpm;
      if (d.durationSec > 0) d.track.durationSec = d.durationSec;
    }

    this.emit('decksUpdated', this.getDecks());
  }

  private async enrichDeckMetadata(deck: DeckState): Promise<void> {
    if (!deck.track) return;
    const targetTrackId = deck.track.trackId;
    const uriMeta = this.trackUriMeta.get(deck.deck);
    const safeTrackUri = uriMeta?.fresh ? deck.trackUri : '';
    const fileTransfer =
      this.stageLinq && deck.deviceId ? this.stageLinq.devices.getFileTransferService(deck.deviceId) : null;

    const resolved = await this.metadataResolver.resolveTrack({
      trackId: targetTrackId,
      artist: deck.track.artist,
      title: deck.track.title,
      genre: deck.track.genre,
      key: deck.track.key,
      bpm: deck.bpm || deck.track.bpm,
      durationSec: deck.durationSec || deck.track.durationSec,
      networkPath: deck.networkPath,
      trackUri: safeTrackUri,
      dbSourceName: deck.dbSourceName,
      trackPath: deck.trackPath,
      trackPathAbsolute: deck.trackPathAbsolute,
      isStreaming: deck.track.isStreaming,
      fileTransfer,
      onlineFallback: this.getOnlineFallback(),
    });

    // Only apply if this deck still has the same track loaded
    const current = this.decks.get(deck.deck);
    if (!current || !current.track || current.track.trackId !== targetTrackId) return;

    current.track = {
      ...current.track,
      ...resolved,
      bpm: current.bpm || resolved.bpm,
      durationSec: current.durationSec || resolved.durationSec,
    };

    this.emit('metadataEnriched', current.deck, current.track);
    this.emit('decksUpdated', this.getDecks());
  }

  private handleBeatMessage(_info: ConnectionInfo, data: BeatData): void {
    this.health?.recordActivity();
    const raw = data as unknown as {
      decks?: Array<{ deck?: number; player?: number; bpm?: number; beat?: number; samples?: number }>;
      players?: Array<{ deck?: number; player?: number; bpm?: number; beat?: number; samples?: number }>;
    };
    const players = raw.decks || raw.players || [];
    if (!players.length) return;

    const now = Date.now();
    const shouldEmitBeat = now - this.lastBeatEmitAt >= 50; // 20 Hz max

    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const deckNum = Number(p.deck || p.player || i + 1) as DeckNumber;
      if (deckNum < 1 || deckNum > 4) continue;
      const d = this.decks.get(deckNum)!;

      if (typeof p.bpm === 'number' && p.bpm > 0) d.bpm = p.bpm;
      if (typeof p.beat === 'number' && Number.isFinite(p.beat)) d.beat = p.beat;
      if (typeof p.samples === 'number' && Number.isFinite(p.samples)) {
        d.positionSec = Math.max(0, p.samples / 44100);
      }

      if (shouldEmitBeat && d.playing) {
        this.emit('beat', {
          deck: deckNum,
          bpm: d.bpm,
          beat: d.beat,
          positionSec: d.positionSec,
          durationSec: d.durationSec,
          playing: d.playing,
        });
      }
    }

    if (shouldEmitBeat) {
      this.lastBeatEmitAt = now;
    }
  }
}
