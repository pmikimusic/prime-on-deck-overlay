import { describe, it, expect } from 'vitest';
import { DEFAULT_CONFIG, DeckNumber, DeckState } from '../shared/types';
import { computeEffectiveVolume, OnAirEngine } from '../server/on-air-engine';
import { normalizeMixerPosition } from '../server/stagelinq-bridge';

function makeDeck(
  deck: DeckNumber,
  opts: Partial<DeckState> & { title?: string; artist?: string; label?: string; year?: string } = {}
): DeckState {
  return {
    deck,
    loaded: true,
    playing: opts.playing ?? true,
    master: opts.master ?? false,
    fader: opts.fader ?? 0,
    rawExternalVolume: opts.fader ?? 0,
    rawChannelFader: opts.fader ?? 0,
    channelAssignment: opts.channelAssignment ?? 'THRU',
    effectiveVolume: opts.fader ?? 0,
    bpm: 128,
    beat: 0,
    positionSec: 10,
    durationSec: 300,
    speed: 1,
    networkPath: `net://prime4/USB/track-${deck}.flac`,
    trackUri: '',
    dbSourceName: 'net://prime4/USB',
    trackPath: `track-${deck}.flac`,
    trackPathAbsolute: `/USB/Engine Library/track-${deck}.flac`,
    deviceId: 'net://prime4',
    aboveThresholdSince: null,
    track: {
      trackId: `track-${deck}`,
      artist: opts.artist ?? `Artist ${deck}`,
      title: opts.title ?? `Track ${deck}`,
      label: opts.label ?? 'Afterlife',
      year: opts.year ?? '2024',
      album: '',
      genre: 'Techno',
      key: '8A',
      bpm: 128,
      durationSec: 300,
      artworkUrl: `/api/artwork/art${deck}`,
      artworkVersion: 1,
      metadataSource: 'engine-db',
      isStreaming: false,
    },
  };
}

describe('computeEffectiveVolume', () => {
  it('returns raw fader when crossfader is THRU or disabled', () => {
    expect(computeEffectiveVolume(0.85, 1.0, 'THRU', true)).toBeCloseTo(0.85);
    expect(computeEffectiveVolume(0.85, 1.0, 'A', false)).toBeCloseTo(0.85);
  });

  it('attenuates channel A when crossfader moves past center toward B', () => {
    expect(computeEffectiveVolume(1.0, 0.0, 'A', true)).toBeCloseTo(1.0);
    expect(computeEffectiveVolume(1.0, 0.5, 'A', true)).toBeCloseTo(1.0);
    expect(computeEffectiveVolume(1.0, 0.75, 'A', true)).toBeCloseTo(0.5);
    expect(computeEffectiveVolume(1.0, 1.0, 'A', true)).toBeCloseTo(0.0);
  });

  it('attenuates channel B when crossfader moves left of center toward A', () => {
    expect(computeEffectiveVolume(1.0, 1.0, 'B', true)).toBeCloseTo(1.0);
    expect(computeEffectiveVolume(1.0, 0.5, 'B', true)).toBeCloseTo(1.0);
    expect(computeEffectiveVolume(1.0, 0.25, 'B', true)).toBeCloseTo(0.5);
    expect(computeEffectiveVolume(1.0, 0.0, 'B', true)).toBeCloseTo(0.0);
  });

  it('normalizes Engine OS 0..1.27 MIDI fader and crossfader values accurately (0.635 -> 50%)', () => {
    expect(normalizeMixerPosition(0)).toBe(0);
    expect(Math.round(normalizeMixerPosition(0.63) * 100)).toBe(50);
    expect(Math.round(normalizeMixerPosition(0.635) * 100)).toBe(50);
    expect(Math.round(normalizeMixerPosition(0.64) * 100)).toBe(50);
    expect(normalizeMixerPosition(1.27)).toBe(1);
    // Physical center (0.63/1.27) should not attenuate either A or B
    const center = normalizeMixerPosition(0.63);
    expect(computeEffectiveVolume(1.0, center, 'A', true)).toBe(1.0);
    expect(computeEffectiveVolume(1.0, center, 'B', true)).toBe(1.0);
  });
});

describe('OnAirEngine (>80% fader logic)', () => {
  it('does not show a deck below 80% fader, and triggers after switchDelayMs at >=80%', () => {
    const engine = new OnAirEngine({ ...DEFAULT_CONFIG, faderThreshold: 0.8, switchDelayMs: 1500 });
    const decks = [makeDeck(1, { fader: 0.79, playing: true }), makeDeck(2, { fader: 0, playing: false })];

    engine.evaluate(decks, 1000);
    expect(engine.getState().visible).toBe(false);

    // Raise deck 1 to 82%
    decks[0].fader = 0.82;
    engine.evaluate(decks, 2000);
    expect(engine.getState().visible).toBe(false); // debounce not elapsed yet

    engine.evaluate(decks, 3500);
    const state = engine.getState();
    expect(state.visible).toBe(true);
    expect(state.deck).toBe(1);
    expect(state.track?.title).toBe('Track 1');
    expect(state.changeSeq).toBe(1);
  });

  it('applies hysteresis so riding fader between 65% and 80% does not flicker', () => {
    const engine = new OnAirEngine({
      ...DEFAULT_CONFIG,
      faderThreshold: 0.8,
      faderReleaseThreshold: 0.65,
      switchDelayMs: 1000,
      hideDelayMs: 3000,
    });
    const decks = [makeDeck(1, { fader: 0.9, playing: true })];

    engine.evaluate(decks, 0);
    engine.evaluate(decks, 1000);
    expect(engine.getState().visible).toBe(true);

    // Dip slightly to 72% (above 65% release threshold) -> stays visible
    decks[0].fader = 0.72;
    engine.evaluate(decks, 5000);
    expect(engine.getState().visible).toBe(true);

    // Drop below 65% -> hides after hideDelayMs
    decks[0].fader = 0.4;
    engine.evaluate(decks, 6000);
    expect(engine.getState().visible).toBe(true); // within grace period
    engine.evaluate(decks, 9500);
    expect(engine.getState().visible).toBe(false);
  });

  it('switches cleanly to the newly raised incoming deck during a 2-deck blend', () => {
    const engine = new OnAirEngine({
      ...DEFAULT_CONFIG,
      faderThreshold: 0.8,
      switchDelayMs: 1500,
      multiDeckRule: 'newest',
    });
    const decks = [makeDeck(1, { fader: 1.0, playing: true }), makeDeck(2, { fader: 0.0, playing: true })];

    engine.evaluate(decks, 0);
    engine.evaluate(decks, 1500);
    expect(engine.getState().deck).toBe(1);

    // Bring deck 2 above 80% while deck 1 is still at 100%
    decks[1].fader = 0.85;
    engine.evaluate(decks, 3000);
    expect(engine.getState().deck).toBe(1); // still waiting debounce

    engine.evaluate(decks, 4600);
    expect(engine.getState().deck).toBe(2);
    expect(engine.getState().changeSeq).toBe(2);
  });

  it('ignores paused decks when requirePlaying is enabled', () => {
    const engine = new OnAirEngine({ ...DEFAULT_CONFIG, faderThreshold: 0.8, switchDelayMs: 0, requirePlaying: true });
    const decks = [makeDeck(1, { fader: 1.0, playing: false })];
    engine.evaluate(decks, 1000);
    expect(engine.getState().visible).toBe(false);

    decks[0].playing = true;
    engine.evaluate(decks, 2000);
    expect(engine.getState().visible).toBe(true);
    expect(engine.getState().playing).toBe(true);

    // Pausing immediately sets playing=false even while still inside hideDelayMs grace window
    decks[0].playing = false;
    engine.evaluate(decks, 2500);
    expect(engine.getState().visible).toBe(true);
    expect(engine.getState().playing).toBe(false);
  });
});
