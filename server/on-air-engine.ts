import { EventEmitter } from 'events';
import {
  AppConfig,
  ChannelAssignment,
  DeckNumber,
  DeckState,
  NowPlayingState,
  TrackMetadata,
} from '../shared/types';

export interface OnAirEngineEvents {
  nowPlayingChanged: (state: NowPlayingState) => void;
  trackBroadcasted: (deck: DeckNumber, track: TrackMetadata) => void;
}

/**
 * Computes effective deck volume factoring in channel fader and crossfader assignment.
 * Crossfader convention: 0.0 = full A (left), 0.5 = center, 1.0 = full B (right).
 */
export function computeEffectiveVolume(
  fader: number,
  crossfader: number,
  assignment: ChannelAssignment | null,
  respectCrossfader: boolean
): number {
  const clampedFader = Math.max(0, Math.min(1, fader));
  if (!respectCrossfader || !assignment || assignment === 'THRU') {
    return clampedFader;
  }
  const xf = Math.max(0, Math.min(1, crossfader));
  // Small center detent deadzone so physical center (~63/127 or 64/127) gives full gain to both A and B
  if (Math.abs(xf - 0.5) <= 0.015) {
    return clampedFader;
  }
  // DJ crossfader contour: full volume at center (0.5) and on own side, fades out on opposite half
  if (assignment === 'A') {
    const gain = xf <= 0.5 ? 1 : Math.max(0, 1 - (xf - 0.5) * 2);
    return clampedFader * gain;
  }
  if (assignment === 'B') {
    const gain = xf >= 0.5 ? 1 : Math.max(0, xf * 2);
    return clampedFader * gain;
  }
  return clampedFader;
}

/**
 * Determines which deck is currently "On Air" based on fader threshold (>80% default),
 * hysteresis (release threshold), debounce (switchDelayMs), play state, and multi-deck priority.
 */
export class OnAirEngine extends EventEmitter {
  private config: AppConfig;
  private crossfader = 0.5;
  private activeDeck: DeckNumber | null = null;
  private activeTrackId: string | null = null;
  private lastBroadcastTrackKey: string | null = null;
  private changeSeq = 0;
  private startedAt: number | null = null;
  private idleSince: number | null = null;
  private aboveThresholdSince: Map<DeckNumber, number> = new Map();
  private lastState: NowPlayingState;

  constructor(config: AppConfig) {
    super();
    this.config = { ...config };
    this.lastState = this.createEmptyState();
  }

  private createEmptyState(): NowPlayingState {
    return {
      visible: false,
      deck: null,
      track: null,
      startedAt: null,
      changeSeq: this.changeSeq,
      positionSec: 0,
      durationSec: 0,
      bpm: 0,
      beat: 0,
      playing: false,
    };
  }

  updateConfig(config: AppConfig): void {
    this.config = { ...config };
  }

  setCrossfader(value: number): void {
    this.crossfader = Math.max(0, Math.min(1, value));
  }

  getCrossfader(): number {
    return this.crossfader;
  }

  getState(): NowPlayingState {
    return {
      ...this.lastState,
      track: this.lastState.track ? { ...this.lastState.track } : null,
    };
  }

  reset(): void {
    this.activeDeck = null;
    this.activeTrackId = null;
    this.lastBroadcastTrackKey = null;
    this.startedAt = null;
    this.idleSince = null;
    this.aboveThresholdSince.clear();
    this.lastState = this.createEmptyState();
    this.emit('nowPlayingChanged', this.getState());
  }

  /**
   * Evaluate all 4 decks and return whether NowPlaying changed meaningfully.
   */
  evaluate(decks: DeckState[], now: number = Date.now()): boolean {
    const threshold = this.config.faderThreshold;
    const release = Math.min(this.config.faderReleaseThreshold, threshold);

    // 1. Update effectiveVolume and above-threshold timestamps
    for (const d of decks) {
      d.effectiveVolume = computeEffectiveVolume(
        d.fader,
        this.crossfader,
        d.channelAssignment,
        this.config.respectCrossfader
      );

      const hasTrack = Boolean(d.track && (d.track.title || d.track.artist));
      const playOk = !this.config.requirePlaying || d.playing;
      const isCurrentActive = this.activeDeck === d.deck;
      const requiredLevel = isCurrentActive ? release : threshold;
      const qualifies = hasTrack && playOk && d.effectiveVolume >= requiredLevel;

      if (qualifies) {
        if (!this.aboveThresholdSince.has(d.deck)) {
          this.aboveThresholdSince.set(d.deck, now);
        }
        d.aboveThresholdSince = this.aboveThresholdSince.get(d.deck) ?? now;
      } else {
        this.aboveThresholdSince.delete(d.deck);
        d.aboveThresholdSince = null;
      }
    }

    // 2. Determine eligible candidates (must meet switchDelayMs unless already active)
    const eligible = decks.filter((d) => {
      if (d.aboveThresholdSince === null) return false;
      if (this.activeDeck === d.deck) return true;
      return now - d.aboveThresholdSince >= this.config.switchDelayMs;
    });

    let chosen: DeckState | null = null;

    if (eligible.length === 1) {
      chosen = eligible[0];
    } else if (eligible.length > 1) {
      if (this.config.multiDeckRule === 'master') {
        chosen =
          eligible.find((d) => d.master) ||
          eligible.slice().sort((a, b) => b.effectiveVolume - a.effectiveVolume)[0];
      } else if (this.config.multiDeckRule === 'highest') {
        chosen = eligible.slice().sort((a, b) => {
          if (Math.abs(b.effectiveVolume - a.effectiveVolume) > 0.02) {
            return b.effectiveVolume - a.effectiveVolume;
          }
          return (b.aboveThresholdSince ?? 0) - (a.aboveThresholdSince ?? 0);
        })[0];
      } else {
        // 'newest': prefer the deck most recently brought above threshold (incoming transition track)
        chosen = eligible
          .slice()
          .sort((a, b) => (b.aboveThresholdSince ?? 0) - (a.aboveThresholdSince ?? 0))[0];
      }
    }

    // 3. Apply chosen deck or handle idle grace period
    if (chosen && chosen.track) {
      this.idleSince = null;
      const incomingTrackId = chosen.track.trackId;
      const trackChanged =
        !this.lastState.visible ||
        this.activeTrackId !== incomingTrackId ||
        this.activeDeck !== chosen.deck;

      if (trackChanged) {
        this.activeDeck = chosen.deck;
        this.activeTrackId = incomingTrackId;
        this.startedAt = now;
        this.changeSeq += 1;
      }

      const prev = this.lastState;
      const next: NowPlayingState = {
        visible: true,
        deck: chosen.deck,
        track: { ...chosen.track },
        startedAt: this.startedAt,
        changeSeq: this.changeSeq,
        positionSec: chosen.positionSec,
        durationSec: chosen.durationSec || chosen.track.durationSec,
        bpm: chosen.bpm || chosen.track.bpm,
        beat: chosen.beat,
        playing: chosen.playing,
      };

      const changed = this.hasDisplayChanged(prev, next);
      this.lastState = next;

      // Record in setlist once per distinct on-air track appearance
      const broadcastKey = `${chosen.deck}:${incomingTrackId}:${this.changeSeq}`;
      if (trackChanged && this.lastBroadcastTrackKey !== broadcastKey) {
        this.lastBroadcastTrackKey = broadcastKey;
        this.emit('trackBroadcasted', chosen.deck, { ...chosen.track });
      }

      if (changed) {
        this.emit('nowPlayingChanged', this.getState());
        return true;
      }
      return false;
    }

    // No deck currently qualifies
    if (this.lastState.visible) {
      const activeDeckState =
        this.activeDeck !== null ? decks.find((d) => d.deck === this.activeDeck) : null;
      const stillPlaying = Boolean(activeDeckState?.playing);

      if (!this.config.autoHideWhenIdle) {
        // Keep last track visible, immediately reflect play/pause state
        if (this.lastState.playing !== stillPlaying) {
          this.lastState = { ...this.lastState, playing: stillPlaying };
          this.emit('nowPlayingChanged', this.getState());
          return true;
        }
        return false;
      }

      if (this.idleSince === null) {
        this.idleSince = now;
      }

      if (now - this.idleSince >= this.config.hideDelayMs) {
        this.activeDeck = null;
        this.activeTrackId = null;
        this.startedAt = null;
        this.lastState = this.createEmptyState();
        this.emit('nowPlayingChanged', this.getState());
        return true;
      }

      // Immediately propagate pause/stop to the overlay during the hide grace period
      // so spinning reels/vinyl/EQ stop the instant the deck stops
      if (this.lastState.playing !== stillPlaying) {
        this.lastState = { ...this.lastState, playing: stillPlaying };
        this.emit('nowPlayingChanged', this.getState());
        return true;
      }
    }

    return false;
  }

  private hasDisplayChanged(a: NowPlayingState, b: NowPlayingState): boolean {
    if (a.visible !== b.visible) return true;
    if (a.deck !== b.deck) return true;
    if (a.changeSeq !== b.changeSeq) return true;
    if (a.playing !== b.playing) return true;
    if (Math.round(a.bpm * 10) !== Math.round(b.bpm * 10)) return true;

    const at = a.track;
    const bt = b.track;
    if (!at && !bt) return false;
    if (!at || !bt) return true;

    return (
      at.trackId !== bt.trackId ||
      at.artist !== bt.artist ||
      at.title !== bt.title ||
      at.label !== bt.label ||
      at.year !== bt.year ||
      at.genre !== bt.genre ||
      at.key !== bt.key ||
      at.artworkUrl !== bt.artworkUrl ||
      at.artworkVersion !== bt.artworkVersion ||
      at.metadataSource !== bt.metadataSource
    );
  }
}
