import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { DeckNumber, SetlistEntry, TrackMetadata } from '../shared/types';

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

function formatHms(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

/**
 * Formats relative set time as MM:SS under 1 hour (e.g. 00:00, 05:09, 55:27)
 * and H:MM:SS at or above 1 hour (e.g. 1:00:06, 1:16:33) — matches YouTube & SoundCloud.
 */
function formatCompactTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${pad2(m)}:${pad2(s)}`;
  }
  return `${pad2(m)}:${pad2(s)}`;
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export class SetlistLogger extends EventEmitter {
  private dir: string;
  private sessionStartMs: number;
  private firstTrackMs: number | null = null;
  private sessionSlug: string;
  private entries: SetlistEntry[] = [];
  private lastEntryTrackId: string | null = null;

  constructor(baseDir: string) {
    super();
    this.dir = path.join(baseDir, 'setlists');
    this.sessionStartMs = Date.now();
    this.sessionSlug = this.makeSlug(new Date(this.sessionStartMs));
    fs.mkdirSync(this.dir, { recursive: true });
  }

  private makeSlug(date: Date): string {
    return (
      `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}_` +
      `${pad2(date.getHours())}-${pad2(date.getMinutes())}-${pad2(date.getSeconds())}`
    );
  }

  getDateStamp(date: Date = new Date(this.firstTrackMs ?? this.sessionStartMs)): string {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  getSessionStartedAt(): string {
    return new Date(this.sessionStartMs).toISOString();
  }

  getEntries(): SetlistEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  recordTrack(deck: DeckNumber, track: TrackMetadata, now: number = Date.now()): SetlistEntry | null {
    if (!track.title && !track.artist) return null;

    // Avoid consecutive duplicate entries if the same track briefly dips & returns
    if (this.lastEntryTrackId === track.trackId && this.entries.length > 0) {
      const latest = this.entries[this.entries.length - 1];
      // Still enrich metadata (label / year) if it arrived shortly after going on air
      let updated = false;
      if (!latest.label && track.label) {
        latest.label = track.label;
        updated = true;
      }
      if (!latest.year && track.year) {
        latest.year = track.year;
        updated = true;
      }
      if (updated) {
        this.persist();
        this.emit('change', this.getEntries());
      }
      return null;
    }

    if (this.firstTrackMs === null) {
      this.firstTrackMs = now;
    }

    this.lastEntryTrackId = track.trackId;
    const offsetMs = Math.max(0, now - this.firstTrackMs);
    const entry: SetlistEntry = {
      id: `${now}-${this.entries.length + 1}`,
      playedAt: new Date(now).toISOString(),
      elapsedFormatted: formatHms(offsetMs),
      deck,
      artist: track.artist || 'Unknown Artist',
      title: track.title || 'Unknown Title',
      label: track.label || '',
      year: track.year || '',
      bpm: track.bpm ? Math.round(track.bpm * 10) / 10 : 0,
      key: track.key || '',
    };

    this.entries.push(entry);
    this.persist();
    this.emit('change', this.getEntries());
    return entry;
  }

  /**
   * If enriched metadata (label/year) finishes resolving a second after the track went live,
   * backfill the matching latest setlist entry.
   */
  enrichLatest(track: TrackMetadata): void {
    if (this.entries.length === 0) return;
    const latest = this.entries[this.entries.length - 1];
    if (
      latest.artist.toLowerCase() !== (track.artist || 'Unknown Artist').toLowerCase() ||
      latest.title.toLowerCase() !== (track.title || 'Unknown Title').toLowerCase()
    ) {
      return;
    }
    let changed = false;
    if (!latest.label && track.label) {
      latest.label = track.label;
      changed = true;
    }
    if (!latest.year && track.year) {
      latest.year = track.year;
      changed = true;
    }
    if (changed) {
      this.persist();
      this.emit('change', this.getEntries());
    }
  }

  clear(): void {
    const prevDateStamp = this.getDateStamp();
    this.entries = [];
    this.lastEntryTrackId = null;
    this.firstTrackMs = null;
    this.sessionStartMs = Date.now();
    this.sessionSlug = this.makeSlug(new Date(this.sessionStartMs));
    for (const prefix of ['tracklist-mixcloud-', 'tracklist-youtube-', 'tracklist-soundcloud-']) {
      try {
        fs.rmSync(path.join(this.dir, `${prefix}${prevDateStamp}.txt`), { force: true });
      } catch {
        // ignore
      }
    }
    this.emit('change', this.getEntries());
  }

  private getOffsetMs(entry: SetlistEntry): number {
    if (this.entries.length === 0) return 0;
    const baseMs = this.firstTrackMs ?? Date.parse(this.entries[0].playedAt);
    const entryMs = Date.parse(entry.playedAt);
    if (!Number.isFinite(baseMs) || !Number.isFinite(entryMs)) return 0;
    return Math.max(0, entryMs - baseMs);
  }

  /**
   * Mixcloud format:
   * Artist - Title - HH:MM:SS
   */
  toMixcloud(): string {
    return this.entries
      .map((e) => `${e.artist} - ${e.title} - ${formatHms(this.getOffsetMs(e))}`)
      .join('\n');
  }

  /**
   * YouTube chapters format:
   * MM:SS Artist - Title [Label]   (or H:MM:SS >= 1 hour)
   */
  toYoutube(): string {
    return this.entries
      .map((e) => {
        const ts = formatCompactTime(this.getOffsetMs(e));
        const labelSuffix = e.label ? ` [${e.label}]` : '';
        return `${ts} ${e.artist} - ${e.title}${labelSuffix}`;
      })
      .join('\n');
  }

  /**
   * SoundCloud format:
   * Untitled Set
   * YYYY-MM-DD
   *
   *
   * Tracklist:
   * 1. MM:SS Artist - Title [Label]
   */
  toSoundcloud(setTitle: string = 'Untitled Set'): string {
    const cleanTitle = setTitle.trim() || 'Untitled Set';
    const dateStamp = this.getDateStamp();
    const lines = this.entries.map((e, i) => {
      const ts = formatCompactTime(this.getOffsetMs(e));
      const labelSuffix = e.label ? ` [${e.label}]` : '';
      return `${i + 1}. ${ts} ${e.artist} - ${e.title}${labelSuffix}`;
    });
    return [`${cleanTitle}`, `${dateStamp}`, '', '', 'Tracklist:', ...lines].join('\n');
  }

  toText(): string {
    const header = [
      `# Prime On Deck Overlay Setlist — Session ${this.sessionSlug}`,
      `# Started: ${this.getSessionStartedAt()}`,
      '',
    ];
    const lines = this.entries.map((e, i) => {
      const meta = [e.label, e.year].filter(Boolean).join(' • ');
      const suffix = meta ? ` [${meta}]` : '';
      return `${e.elapsedFormatted}  ${String(i + 1).padStart(2, '0')}. ${e.artist} - ${e.title}${suffix}`;
    });
    return [...header, ...lines].join('\n') + '\n';
  }

  toCsv(): string {
    const header = 'Index,Elapsed,Timestamp,Deck,Artist,Title,Label,Year,BPM,Key';
    const rows = this.entries.map((e, i) =>
      [
        String(i + 1),
        e.elapsedFormatted,
        e.playedAt,
        String(e.deck),
        csvEscape(e.artist),
        csvEscape(e.title),
        csvEscape(e.label),
        csvEscape(e.year),
        e.bpm ? String(e.bpm) : '',
        csvEscape(e.key),
      ].join(',')
    );
    return [header, ...rows].join('\n') + '\n';
  }

  private persist(): void {
    try {
      const base = path.join(this.dir, `setlist_${this.sessionSlug}`);
      const dateStamp = this.getDateStamp();
      fs.writeFileSync(`${base}.txt`, this.toText(), 'utf-8');
      fs.writeFileSync(
        `${base}.json`,
        JSON.stringify(
          {
            sessionStartedAt: this.getSessionStartedAt(),
            tracks: this.entries,
          },
          null,
          2
        ),
        'utf-8'
      );
      fs.writeFileSync(`${base}.csv`, this.toCsv(), 'utf-8');
      fs.writeFileSync(path.join(this.dir, `tracklist-mixcloud-${dateStamp}.txt`), this.toMixcloud(), 'utf-8');
      fs.writeFileSync(path.join(this.dir, `tracklist-youtube-${dateStamp}.txt`), this.toYoutube(), 'utf-8');
      fs.writeFileSync(path.join(this.dir, `tracklist-soundcloud-${dateStamp}.txt`), this.toSoundcloud(), 'utf-8');
    } catch (err) {
      console.warn('[Setlist] Failed to write setlist export:', err);
    }
  }
}
