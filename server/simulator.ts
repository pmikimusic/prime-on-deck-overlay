import { EventEmitter } from 'events';
import {
  ChannelAssignment,
  ConnectionStatus,
  DeckNumber,
  DeckState,
  SimulatorAction,
  TrackMetadata,
} from '../shared/types';
import { MetadataResolver } from './metadata-resolver';

export interface SimTrackPreset {
  id: string;
  artist: string;
  title: string;
  label: string;
  year: string;
  album: string;
  genre: string;
  bpm: number;
  key: string;
  durationSec: number;
  palette: [string, string, string];
  motif: 'rings' | 'prism' | 'horizon' | 'grid' | 'orbit' | 'wave';
}

export const SIM_PRESETS: SimTrackPreset[] = [
  {
    id: 'sim://afterlife-001',
    artist: 'Anyma & Chris Avantgarde',
    title: 'Consciousness (Extended Mix)',
    label: 'Afterlife Recordings',
    year: '2022',
    album: 'Genesys',
    genre: 'Melodic Techno',
    bpm: 126,
    key: '8A',
    durationSec: 368,
    palette: ['#0b1026', '#6d28d9', '#22d3ee'],
    motif: 'orbit',
  },
  {
    id: 'sim://drumcode-002',
    artist: 'Adam Beyer & Bart Skils',
    title: 'Your Mind',
    label: 'Drumcode',
    year: '2018',
    album: 'DC191',
    genre: 'Peak Time Techno',
    bpm: 132,
    key: '6A',
    durationSec: 492,
    palette: ['#18060c', '#e11d48', '#fb923c'],
    motif: 'rings',
  },
  {
    id: 'sim://anjuna-003',
    artist: 'Ben Böhmer',
    title: 'Breathing (feat. Nils Hoffmann & Malou)',
    label: 'Anjunadeep',
    year: '2019',
    album: 'Breathing',
    genre: 'Deep Progressive House',
    bpm: 122,
    key: '10A',
    durationSec: 342,
    palette: ['#051d24', '#0ea5e9', '#34d399'],
    motif: 'horizon',
  },
  {
    id: 'sim://hospital-004',
    artist: 'Sub Focus & Dimension',
    title: 'Ready To Fly (Extended Club Mix)',
    label: 'EMI / Positiva',
    year: '2022',
    album: 'Evolve',
    genre: 'Drum & Bass',
    bpm: 174,
    key: '4A',
    durationSec: 274,
    palette: ['#120829', '#ec4899', '#facc15'],
    motif: 'prism',
  },
  {
    id: 'sim://defected-005',
    artist: 'Peggy Gou',
    title: '(It Goes Like) Nanana',
    label: 'XL Recordings',
    year: '2023',
    album: 'I Hear You',
    genre: 'House',
    bpm: 130,
    key: '9A',
    durationSec: 367,
    palette: ['#1a0e05', '#f97316', '#fde047'],
    motif: 'wave',
  },
  {
    id: 'sim://innervisions-006',
    artist: 'RÜFÜS DU SOL',
    title: 'Innerbloom (Sasha Remix)',
    label: 'Sweat It Out',
    year: '2016',
    album: 'Bloom Remixes',
    genre: 'Progressive Electronic',
    bpm: 124,
    key: '11A',
    durationSec: 632,
    palette: ['#061325', '#3b82f6', '#c084fc'],
    motif: 'grid',
  },
];

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildArtworkSvg(preset: SimTrackPreset): Buffer {
  const [c1, c2, c3] = preset.palette;
  let artworkShape = '';

  if (preset.motif === 'rings') {
    artworkShape = `
      <circle cx="300" cy="300" r="220" fill="none" stroke="${c3}" stroke-width="2" opacity="0.35"/>
      <circle cx="300" cy="300" r="165" fill="none" stroke="${c2}" stroke-width="18" opacity="0.75"/>
      <circle cx="300" cy="300" r="105" fill="url(#glow)" opacity="0.9"/>
      <circle cx="300" cy="300" r="34" fill="${c1}"/>
    `;
  } else if (preset.motif === 'prism') {
    artworkShape = `
      <polygon points="300,75 510,455 90,455" fill="none" stroke="${c3}" stroke-width="4" opacity="0.8"/>
      <polygon points="300,135 455,425 145,425" fill="url(#glow)" opacity="0.7"/>
      <line x1="40" y1="310" x2="560" y2="260" stroke="#fff" stroke-width="2" opacity="0.55"/>
    `;
  } else if (preset.motif === 'horizon') {
    artworkShape = `
      <circle cx="300" cy="280" r="150" fill="url(#glow)" opacity="0.92"/>
      <rect x="0" y="320" width="600" height="280" fill="${c1}" opacity="0.84"/>
      <line x1="60" y1="340" x2="540" y2="340" stroke="${c3}" stroke-width="4" opacity="0.7"/>
      <line x1="110" y1="370" x2="490" y2="370" stroke="${c2}" stroke-width="3" opacity="0.5"/>
      <line x1="170" y1="400" x2="430" y2="400" stroke="${c3}" stroke-width="2" opacity="0.35"/>
    `;
  } else if (preset.motif === 'wave') {
    artworkShape = `
      <path d="M0 320 Q150 180 300 320 T600 320 L600 600 L0 600 Z" fill="${c2}" opacity="0.55"/>
      <path d="M0 370 Q150 240 300 370 T600 370 L600 600 L0 600 Z" fill="${c3}" opacity="0.45"/>
      <circle cx="420" cy="180" r="78" fill="url(#glow)" opacity="0.9"/>
    `;
  } else if (preset.motif === 'grid') {
    artworkShape = `
      <g stroke="${c3}" stroke-opacity="0.28" stroke-width="1.5">
        <line x1="0" y1="120" x2="600" y2="120"/><line x1="0" y1="240" x2="600" y2="240"/>
        <line x1="0" y1="360" x2="600" y2="360"/><line x1="0" y1="480" x2="600" y2="480"/>
        <line x1="120" y1="0" x2="120" y2="600"/><line x1="240" y1="0" x2="240" y2="600"/>
        <line x1="360" y1="0" x2="360" y2="600"/><line x1="480" y1="0" x2="480" y2="600"/>
      </g>
      <rect x="170" y="170" width="260" height="260" rx="28" transform="rotate(45 300 300)" fill="url(#glow)" opacity="0.82"/>
    `;
  } else {
    artworkShape = `
      <ellipse cx="300" cy="300" rx="235" ry="95" transform="rotate(-28 300 300)" fill="none" stroke="${c3}" stroke-width="3" opacity="0.7"/>
      <ellipse cx="300" cy="300" rx="235" ry="95" transform="rotate(28 300 300)" fill="none" stroke="${c2}" stroke-width="3" opacity="0.7"/>
      <circle cx="300" cy="300" r="110" fill="url(#glow)" opacity="0.92"/>
    `;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="600" height="600">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="55%" stop-color="${c2}" stop-opacity="0.72"/>
        <stop offset="100%" stop-color="${c1}"/>
      </linearGradient>
      <radialGradient id="glow" cx="35%" cy="35%" r="70%">
        <stop offset="0%" stop-color="${c3}"/>
        <stop offset="65%" stop-color="${c2}"/>
        <stop offset="100%" stop-color="${c1}" stop-opacity="0.2"/>
      </radialGradient>
    </defs>
    <rect width="600" height="600" fill="url(#bg)"/>
    ${artworkShape}
    <rect x="28" y="28" width="544" height="544" rx="18" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2"/>
    <text x="48" y="520" fill="#ffffff" fill-opacity="0.9" font-family="system-ui, -apple-system, sans-serif" font-size="24" font-weight="700" letter-spacing="2">${escapeXml(preset.label.toUpperCase())}</text>
    <text x="48" y="552" fill="#ffffff" fill-opacity="0.6" font-family="system-ui, -apple-system, sans-serif" font-size="18" font-weight="500" letter-spacing="4">${escapeXml(preset.year)} // ${escapeXml(preset.genre.toUpperCase())}</text>
  </svg>`;

  return Buffer.from(svg, 'utf-8');
}

export class PrimeSimulator extends EventEmitter {
  private metadataResolver: MetadataResolver;
  private decks: Map<DeckNumber, DeckState> = new Map();
  private crossfader = 0.5;
  private tickTimer: NodeJS.Timeout | null = null;
  private transitionTimer: NodeJS.Timeout | null = null;
  private active = false;
  private lastTickAt = Date.now();

  constructor(metadataResolver: MetadataResolver) {
    super();
    this.metadataResolver = metadataResolver;

    for (const n of [1, 2, 3, 4] as DeckNumber[]) {
      this.decks.set(n, {
        deck: n,
        loaded: false,
        playing: false,
        master: n === 1,
        fader: n === 1 ? 1.0 : 0,
        rawExternalVolume: n === 1 ? 1.0 : 0,
        rawChannelFader: n === 1 ? 1.0 : 0,
        channelAssignment: 'THRU',
        effectiveVolume: n === 1 ? 1.0 : 0,
        bpm: 126,
        beat: 0,
        positionSec: 0,
        durationSec: 300,
        speed: 1,
        networkPath: '',
        trackUri: '',
        dbSourceName: 'sim://Prime4Plus',
        trackPath: '',
        trackPathAbsolute: '',
        deviceId: 'sim://prime4plus',
        track: null,
        aboveThresholdSince: null,
      });
    }

    // Preload 4 distinct tracks onto Decks 1–4
    this.loadPreset(1, 0, false);
    this.loadPreset(2, 1, false);
    this.loadPreset(3, 2, false);
    this.loadPreset(4, 3, false);

    // Start with Deck 1 playing at 100% fader so simulator immediately showcases the overlay
    const d1 = this.decks.get(1)!;
    d1.playing = true;
    d1.fader = 1.0;
    d1.positionSec = 42;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.lastTickAt = Date.now();
    this.tickTimer = setInterval(() => this.tick(), 50);
    this.emit('connectionChanged', this.getConnectionStatus());
    this.emit('decksUpdated', this.getDecks());
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.transitionTimer) {
      clearInterval(this.transitionTimer);
      this.transitionTimer = null;
    }
  }

  getConnectionStatus(): ConnectionStatus {
    return {
      mode: 'simulator',
      connected: true,
      deviceName: 'Denon Prime 4+ (Virtual Simulator)',
      deviceIp: '127.0.0.1',
      softwareName: 'Engine OS Simulator',
      softwareVersion: '4.2.0',
      crossfader: this.crossfader,
      databases: [
        {
          source: 'Virtual SSD (Internal)',
          status: 'ready',
          percent: 100,
          trackCount: SIM_PRESETS.length,
        },
      ],
    };
  }

  getDecks(): DeckState[] {
    return ([1, 2, 3, 4] as DeckNumber[]).map((n) => {
      const d = this.decks.get(n)!;
      return { ...d, track: d.track ? { ...d.track } : null };
    });
  }

  getCrossfader(): number {
    return this.crossfader;
  }

  handleAction(action: SimulatorAction): void {
    switch (action.kind) {
      case 'setFader': {
        const d = this.decks.get(action.deck);
        if (!d) return;
        const clamped = Math.max(0, Math.min(1, action.value));
        d.fader = clamped;
        d.rawChannelFader = clamped;
        d.rawExternalVolume = clamped;
        this.emit('decksUpdated', this.getDecks());
        break;
      }
      case 'setCrossfader': {
        this.crossfader = Math.max(0, Math.min(1, action.value));
        this.emit('crossfaderChanged', this.crossfader);
        this.emit('connectionChanged', this.getConnectionStatus());
        this.emit('decksUpdated', this.getDecks());
        break;
      }
      case 'setAssignment': {
        const d = this.decks.get(action.deck);
        if (!d) return;
        d.channelAssignment = action.assignment as ChannelAssignment;
        this.emit('decksUpdated', this.getDecks());
        break;
      }
      case 'togglePlay': {
        const d = this.decks.get(action.deck);
        if (!d) return;
        d.playing = !d.playing;
        this.emit('decksUpdated', this.getDecks());
        break;
      }
      case 'setMaster': {
        for (const [n, d] of this.decks.entries()) {
          d.master = n === action.deck;
        }
        this.emit('decksUpdated', this.getDecks());
        break;
      }
      case 'loadTrack': {
        this.loadPreset(action.deck, action.presetIndex, true);
        break;
      }
      case 'loadCustomTrack': {
        const d = this.decks.get(action.deck);
        if (!d) return;
        const id = `sim://custom/${Date.now()}/${action.artist}|${action.title}`;
        const customPreset: SimTrackPreset = {
          id,
          artist: action.artist || 'Custom Artist',
          title: action.title || 'Custom Track',
          label: action.label || 'Independent',
          year: action.year || String(new Date().getFullYear()),
          album: '',
          genre: 'Electronic',
          bpm: action.bpm || 128,
          key: action.key || '8A',
          durationSec: 360,
          palette: ['#0f172a', '#06b6d4', '#a855f7'],
          motif: 'orbit',
        };
        const stored = this.metadataResolver.setArtworkBuffer(id, buildArtworkSvg(customPreset), 'image/svg+xml');
        d.loaded = true;
        d.bpm = customPreset.bpm;
        d.durationSec = customPreset.durationSec;
        d.positionSec = 0;
        d.beat = 0;
        d.networkPath = id;
        d.track = {
          trackId: id,
          artist: customPreset.artist,
          title: customPreset.title,
          label: customPreset.label,
          year: customPreset.year,
          album: '',
          genre: customPreset.genre,
          key: customPreset.key,
          bpm: customPreset.bpm,
          durationSec: customPreset.durationSec,
          artworkUrl: stored?.url ?? null,
          artworkVersion: stored?.version ?? 1,
          metadataSource: 'simulator',
          isStreaming: false,
        };
        this.emit('decksUpdated', this.getDecks());
        break;
      }
      case 'runDemoTransition': {
        this.runDemoTransition();
        break;
      }
    }
  }

  private loadPreset(deckNum: DeckNumber, presetIndex: number, emitUpdate: boolean): void {
    const preset = SIM_PRESETS[((presetIndex % SIM_PRESETS.length) + SIM_PRESETS.length) % SIM_PRESETS.length];
    const d = this.decks.get(deckNum)!;
    const stored = this.metadataResolver.setArtworkBuffer(preset.id, buildArtworkSvg(preset), 'image/svg+xml');

    const track: TrackMetadata = {
      trackId: preset.id,
      artist: preset.artist,
      title: preset.title,
      label: preset.label,
      year: preset.year,
      album: preset.album,
      genre: preset.genre,
      key: preset.key,
      bpm: preset.bpm,
      durationSec: preset.durationSec,
      artworkUrl: stored?.url ?? null,
      artworkVersion: stored?.version ?? 1,
      metadataSource: 'simulator',
      isStreaming: false,
    };

    d.loaded = true;
    d.bpm = preset.bpm;
    d.durationSec = preset.durationSec;
    d.positionSec = 0;
    d.beat = 0;
    d.networkPath = preset.id;
    d.track = track;

    if (emitUpdate) {
      this.emit('decksUpdated', this.getDecks());
    }
  }

  /**
   * Simulates a smooth 4-second DJ fader transition between the highest deck and the next deck.
   */
  private runDemoTransition(): void {
    if (this.transitionTimer) {
      clearInterval(this.transitionTimer);
      this.transitionTimer = null;
    }

    const decks = Array.from(this.decks.values());
    const current = decks.find((d) => d.fader >= 0.7 && d.playing) || this.decks.get(1)!;
    const nextNum = ((current.deck % 4) + 1) as DeckNumber;
    const next = this.decks.get(nextNum)!;

    current.playing = true;
    next.playing = true;
    next.fader = 0;
    this.emit('decksUpdated', this.getDecks());

    let step = 0;
    const totalSteps = 40; // 4s at 100ms
    this.transitionTimer = setInterval(() => {
      step += 1;
      const t = step / totalSteps;
      // Bring incoming deck cleanly up to 100%, fade outgoing down in second half
      next.fader = Math.min(1, t * 1.4);
      next.rawChannelFader = next.fader;
      if (t > 0.45) {
        current.fader = Math.max(0, 1 - (t - 0.45) / 0.55);
        current.rawChannelFader = current.fader;
      }
      if (step >= totalSteps) {
        next.fader = 1;
        current.fader = 0;
        current.playing = false;
        for (const d of this.decks.values()) {
          d.master = d.deck === next.deck;
        }
        clearInterval(this.transitionTimer!);
        this.transitionTimer = null;
      }
      this.emit('decksUpdated', this.getDecks());
    }, 100);
  }

  private tick(): void {
    const now = Date.now();
    const dtSec = Math.min(0.25, (now - this.lastTickAt) / 1000);
    this.lastTickAt = now;

    for (const d of this.decks.values()) {
      if (!d.playing || !d.track) continue;
      d.positionSec += dtSec;
      if (d.durationSec > 0 && d.positionSec >= d.durationSec) {
        d.positionSec = 0;
      }
      d.beat += dtSec * ((d.bpm || 126) / 60);
      this.emit('beat', {
        deck: d.deck,
        bpm: d.bpm,
        beat: d.beat,
        positionSec: d.positionSec,
        durationSec: d.durationSec,
        playing: d.playing,
      });
    }
  }
}
