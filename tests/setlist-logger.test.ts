import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, afterEach } from 'vitest';
import { SetlistLogger } from '../server/setlist-logger';
import { TrackMetadata } from '../shared/types';

function makeTrack(overrides: Partial<TrackMetadata> = {}): TrackMetadata {
  return {
    trackId: 'track-1',
    artist: 'Anyma & Chris Avantgarde',
    title: 'Consciousness',
    label: 'Afterlife Recordings',
    year: '2022',
    album: 'Genesys',
    genre: 'Melodic Techno',
    key: '8A',
    bpm: 126,
    durationSec: 368,
    artworkUrl: null,
    artworkVersion: 0,
    metadataSource: 'engine-db',
    isStreaming: false,
    ...overrides,
  };
}

describe('SetlistLogger', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('logs tracks, deduplicates consecutive repeats, backfills label/year, and exports TXT/CSV/JSON', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prime-overlay-test-'));
    dirs.push(tmp);

    const logger = new SetlistLogger(tmp);

    // Track goes live before label/year finished resolving
    const first = logger.recordTrack(1, makeTrack({ label: '', year: '' }));
    expect(first).not.toBeNull();
    expect(logger.getEntries()).toHaveLength(1);

    // Consecutive duplicate should not add a second row
    const dup = logger.recordTrack(1, makeTrack({ label: '', year: '' }));
    expect(dup).toBeNull();
    expect(logger.getEntries()).toHaveLength(1);

    // Metadata enrichment arrives 1s later and backfills the entry
    logger.enrichLatest(makeTrack({ label: 'Afterlife Recordings', year: '2022' }));
    expect(logger.getEntries()[0].label).toBe('Afterlife Recordings');
    expect(logger.getEntries()[0].year).toBe('2022');

    // Second track
    logger.recordTrack(
      2,
      makeTrack({
        trackId: 'track-2',
        artist: 'Ben Böhmer',
        title: 'Breathing, Live',
        label: 'Anjunadeep',
        year: '2019',
      })
    );
    expect(logger.getEntries()).toHaveLength(2);

    const txt = logger.toText();
    expect(txt).toContain('Anyma & Chris Avantgarde - Consciousness [Afterlife Recordings • 2022]');
    expect(txt).toContain('Ben Böhmer - Breathing, Live [Anjunadeep • 2019]');

    const csv = logger.toCsv();
    expect(csv).toContain('"Breathing, Live"');

    // Verify files written on disk
    const files = fs.readdirSync(path.join(tmp, 'setlists'));
    expect(files.some((f) => f.endsWith('.txt'))).toBe(true);
    expect(files.some((f) => f.endsWith('.json'))).toBe(true);
    expect(files.some((f) => f.endsWith('.csv'))).toBe(true);
    expect(files.some((f) => f.startsWith('tracklist-mixcloud-'))).toBe(true);
    expect(files.some((f) => f.startsWith('tracklist-youtube-'))).toBe(true);
    expect(files.some((f) => f.startsWith('tracklist-soundcloud-'))).toBe(true);
  });

  it('matches Mixcloud, YouTube, and SoundCloud export formats exactly across <1h and >=1h timestamps', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prime-overlay-export-'));
    dirs.push(tmp);

    const logger = new SetlistLogger(tmp);
    const t0 = Date.UTC(2026, 11, 8, 20, 0, 0); // 2026-12-08

    // 00:00:00
    logger.recordTrack(
      1,
      makeTrack({
        trackId: 't1',
        artist: 'P.B.K',
        title: 'The New Dawn (Original Mix)',
        label: 'Omni Music (UK)',
      }),
      t0
    );
    // 00:05:09 (+309s)
    logger.recordTrack(
      2,
      makeTrack({
        trackId: 't2',
        artist: 'Ben Soundscape',
        title: 'Desert Swim (Original Mix)',
        label: 'Dispatch Recordings',
      }),
      t0 + (5 * 60 + 9) * 1000
    );
    // 01:00:06 (+3606s)
    logger.recordTrack(
      1,
      makeTrack({
        trackId: 't3',
        artist: 'Sikey & Speedwagon',
        title: 'Close Enough (Original Mix)',
        label: 'Celsius Recordings',
      }),
      t0 + (60 * 60 + 6) * 1000
    );
    // 01:16:33 (+4593s) with no label
    logger.recordTrack(
      2,
      makeTrack({
        trackId: 't4',
        artist: 'Geety',
        title: 'Recupa8 #3 (Original Mix)',
        label: '',
      }),
      t0 + (76 * 60 + 33) * 1000
    );

    expect(logger.toMixcloud()).toBe(
      [
        'P.B.K - The New Dawn (Original Mix) - 00:00:00',
        'Ben Soundscape - Desert Swim (Original Mix) - 00:05:09',
        'Sikey & Speedwagon - Close Enough (Original Mix) - 01:00:06',
        'Geety - Recupa8 #3 (Original Mix) - 01:16:33',
      ].join('\n')
    );

    expect(logger.toYoutube()).toBe(
      [
        '00:00 P.B.K - The New Dawn (Original Mix) [Omni Music (UK)]',
        '05:09 Ben Soundscape - Desert Swim (Original Mix) [Dispatch Recordings]',
        '1:00:06 Sikey & Speedwagon - Close Enough (Original Mix) [Celsius Recordings]',
        '1:16:33 Geety - Recupa8 #3 (Original Mix)',
      ].join('\n')
    );

    expect(logger.toSoundcloud()).toBe(
      [
        'Untitled Set',
        logger.getDateStamp(),
        '',
        '',
        'Tracklist:',
        '1. 00:00 P.B.K - The New Dawn (Original Mix) [Omni Music (UK)]',
        '2. 05:09 Ben Soundscape - Desert Swim (Original Mix) [Dispatch Recordings]',
        '3. 1:00:06 Sikey & Speedwagon - Close Enough (Original Mix) [Celsius Recordings]',
        '4. 1:16:33 Geety - Recupa8 #3 (Original Mix)',
      ].join('\n')
    );

    expect(logger.toSoundcloud('Liquid DnB Session #12').startsWith('Liquid DnB Session #12\n')).toBe(true);

    // Clear / Reset should empty the tracklist and reset the next track back to 00:00 / 00:00:00
    logger.clear();
    expect(logger.getEntries()).toHaveLength(0);
    expect(logger.toMixcloud()).toBe('');
    expect(logger.toYoutube()).toBe('');

    const tNewSet = t0 + 9999000;
    logger.recordTrack(
      1,
      makeTrack({
        trackId: 't-new-1',
        artist: 'Calibre',
        title: 'Even If',
        label: 'Signature Recordings',
      }),
      tNewSet
    );
    expect(logger.toMixcloud()).toBe('Calibre - Even If - 00:00:00');
    expect(logger.toYoutube()).toBe('00:00 Calibre - Even If [Signature Recordings]');
  });
});
