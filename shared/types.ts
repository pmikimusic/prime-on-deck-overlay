export type DeckNumber = 1 | 2 | 3 | 4;

export type OverlayTheme = 'glass' | 'minimal' | 'vinyl' | 'cyber' | 'cassette';

export const THEME_DEFAULT_OPACITY: Record<OverlayTheme, number> = {
  glass: 0.78,
  minimal: 0.9,
  vinyl: 0.85,
  cyber: 0.9,
  cassette: 0.75,
};
export type OverlayLayout = 'showcase-to-compact' | 'showcase' | 'compact';
export type OverlayAlign =
  | 'bottom-left'
  | 'bottom-right'
  | 'bottom-center'
  | 'top-left'
  | 'top-right';
export type MultiDeckRule = 'newest' | 'highest' | 'master';
export type MetadataSource = 'statemap' | 'engine-db' | 'file-tags' | 'online' | 'simulator';
export type ChannelAssignment = 'A' | 'B' | 'THRU';

export interface AppConfig {
  faderThreshold: number;
  faderReleaseThreshold: number;
  switchDelayMs: number;
  hideDelayMs: number;
  requirePlaying: boolean;
  respectCrossfader: boolean;
  multiDeckRule: MultiDeckRule;

  theme: OverlayTheme;
  layout: OverlayLayout;
  showcaseDurationMs: number;
  align: OverlayAlign;
  scale: number;
  opacity: number;

  showBpm: boolean;
  showKey: boolean;
  showGenre: boolean;
  showProgress: boolean;
  showDeckBadge: boolean;
  showHistory: boolean;
  beatPulse: boolean;
  autoHideWhenIdle: boolean;

  onlineMetadataFallback: boolean;
  simulatorEnabled: boolean;
}

export const DEFAULT_CONFIG: AppConfig = {
  faderThreshold: 0.8,
  faderReleaseThreshold: 0.65,
  switchDelayMs: 1500,
  hideDelayMs: 4000,
  requirePlaying: true,
  respectCrossfader: true,
  multiDeckRule: 'newest',

  theme: 'glass',
  layout: 'showcase-to-compact',
  showcaseDurationMs: 10000,
  align: 'bottom-left',
  scale: 1.0,
  opacity: THEME_DEFAULT_OPACITY.glass,

  showBpm: false,
  showKey: false,
  showGenre: false,
  showProgress: false,
  showDeckBadge: false,
  showHistory: false,
  beatPulse: true,
  autoHideWhenIdle: true,

  onlineMetadataFallback: true,
  simulatorEnabled: false,
};

export interface TrackMetadata {
  trackId: string;
  artist: string;
  title: string;
  label: string;
  year: string;
  album: string;
  genre: string;
  key: string;
  bpm: number;
  durationSec: number;
  artworkUrl: string | null;
  artworkVersion: number;
  metadataSource: MetadataSource;
  isStreaming: boolean;
}

export interface DeckState {
  deck: DeckNumber;
  loaded: boolean;
  playing: boolean;
  master: boolean;
  fader: number;
  rawExternalVolume: number | null;
  rawChannelFader: number | null;
  channelAssignment: ChannelAssignment | null;
  effectiveVolume: number;
  bpm: number;
  beat: number;
  positionSec: number;
  durationSec: number;
  speed: number;
  networkPath: string;
  trackUri: string;
  dbSourceName: string;
  trackPath: string;
  trackPathAbsolute: string;
  deviceId: string;
  track: TrackMetadata | null;
  aboveThresholdSince: number | null;
}

export interface NowPlayingState {
  visible: boolean;
  deck: DeckNumber | null;
  track: TrackMetadata | null;
  startedAt: number | null;
  changeSeq: number;
  positionSec: number;
  durationSec: number;
  bpm: number;
  beat: number;
  playing: boolean;
}

export interface SetlistEntry {
  id: string;
  playedAt: string;
  elapsedFormatted: string;
  deck: DeckNumber;
  artist: string;
  title: string;
  label: string;
  year: string;
  bpm: number;
  key: string;
}

export interface DatabaseStatus {
  source: string;
  status: 'downloading' | 'ready' | 'error';
  percent: number;
  dbPath?: string;
  trackCount?: number;
}

export interface ConnectionStatus {
  mode: 'live' | 'simulator';
  connected: boolean;
  deviceName: string | null;
  deviceIp: string | null;
  softwareName: string | null;
  softwareVersion: string | null;
  crossfader: number;
  databases: DatabaseStatus[];
}

export interface DebugStateEntry {
  path: string;
  value: string;
  updatedAt: number;
}

export interface ServerSnapshot {
  config: AppConfig;
  connection: ConnectionStatus;
  decks: DeckState[];
  nowPlaying: NowPlayingState;
  setlist: SetlistEntry[];
  sessionStartedAt: string;
}

export type WsServerMessage =
  | { type: 'snapshot'; data: ServerSnapshot }
  | { type: 'config'; data: AppConfig }
  | { type: 'connection'; data: ConnectionStatus }
  | { type: 'decks'; data: DeckState[] }
  | { type: 'nowPlaying'; data: NowPlayingState }
  | {
      type: 'beat';
      data: {
        deck: DeckNumber;
        bpm: number;
        beat: number;
        positionSec: number;
        durationSec: number;
        playing: boolean;
      };
    }
  | { type: 'setlist'; data: SetlistEntry[] }
  | { type: 'debug'; data: DebugStateEntry[] }
  | { type: 'retriggerShowcase' };

export type WsClientMessage =
  | { type: 'updateConfig'; patch: Partial<AppConfig> }
  | { type: 'retriggerShowcase' }
  | { type: 'clearSetlist' }
  | { type: 'simAction'; action: SimulatorAction };

export type SimulatorAction =
  | { kind: 'setFader'; deck: DeckNumber; value: number }
  | { kind: 'setCrossfader'; value: number }
  | { kind: 'setAssignment'; deck: DeckNumber; assignment: ChannelAssignment }
  | { kind: 'togglePlay'; deck: DeckNumber }
  | { kind: 'setMaster'; deck: DeckNumber }
  | { kind: 'loadTrack'; deck: DeckNumber; presetIndex: number }
  | { kind: 'loadCustomTrack'; deck: DeckNumber; artist: string; title: string; label: string; year: string; bpm: number; key: string }
  | { kind: 'runDemoTransition' };
