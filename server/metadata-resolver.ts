import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { FileTransfer } from 'stagelinq';
import { extractMetadataFromDevice } from 'stagelinq';
import { MetadataSource, TrackMetadata } from '../shared/types';

export interface ArtworkEntry {
  buf: Buffer;
  mime: string;
}

export interface ResolveInput {
  trackId: string;
  artist: string;
  title: string;
  genre?: string;
  key?: string;
  bpm?: number;
  durationSec?: number;
  networkPath?: string;
  trackUri?: string;
  dbSourceName?: string;
  trackPath?: string;
  trackPathAbsolute?: string;
  isStreaming?: boolean;
  fileTransfer?: FileTransfer | null;
  onlineFallback: boolean;
}

interface SqliteRow {
  [key: string]: unknown;
}

interface SimpleDb {
  queryOne(sql: string, ...params: unknown[]): SqliteRow | null;
  close(): void;
}

function openSqliteReadOnly(dbPath: string): SimpleDb | null {
  // Prefer Node 22.5+/24 built-in node:sqlite (zero native compilation needed)
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const nodeSqlite = require('node:sqlite') as {
      DatabaseSync: new (p: string, opts?: { readOnly?: boolean }) => {
        prepare(sql: string): { get(...args: unknown[]): SqliteRow | undefined };
        close(): void;
      };
    };
    const db = new nodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    return {
      queryOne(sql: string, ...params: unknown[]) {
        try {
          return db.prepare(sql).get(...params) ?? null;
        } catch {
          return null;
        }
      },
      close() {
        try {
          db.close();
        } catch {
          // ignore
        }
      },
    };
  } catch {
    // Fallback to better-sqlite3-multiple-ciphers bundled with stagelinq
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const BetterSqlite3 = require('better-sqlite3-multiple-ciphers') as new (
        p: string,
        opts?: { readonly?: boolean }
      ) => {
        prepare(sql: string): { get(...args: unknown[]): SqliteRow | undefined };
        close(): void;
      };
      const db = new BetterSqlite3(dbPath, { readonly: true });
      return {
        queryOne(sql: string, ...params: unknown[]) {
          try {
            return db.prepare(sql).get(...params) ?? null;
          } catch {
            return null;
          }
        },
        close() {
          try {
            db.close();
          } catch {
            // ignore
          }
        },
      };
    } catch (err) {
      console.warn('[Metadata] Could not open SQLite database:', dbPath, err);
      return null;
    }
  }
}

function detectMime(buf: Buffer): string {
  if (buf.length >= 4) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/webp';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
    const head = buf.subarray(0, 64).toString('utf-8').trimStart();
    if (head.startsWith('<svg') || head.startsWith('<?xml')) return 'image/svg+xml';
  }
  return 'image/jpeg';
}

function cleanSearchTerm(str: string): string {
  return str
    .replace(/\([^)]*(intro|outro|extended|radio|club|edit|mix|remix|bootleg|dirty|clean|vip|dub|original|master|remaster)[^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\b(feat\.?|ft\.?|featuring)\b.*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashKey(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, 20);
}

function extractYear(val: unknown): string {
  if (typeof val === 'number' && val >= 1900 && val <= 2100) {
    return String(Math.floor(val));
  }
  if (typeof val === 'string') {
    const m = /\b(19\d{2}|20\d{2})\b/.exec(val);
    if (m) return m[1];
  }
  return '';
}

/**
 * Upgrades small SoundCloud CDN artwork thumbnails (-large, -t200x200, etc.) to 500x500.
 */
export function upgradeSoundCloudArtworkUrl(url: string): string {
  if (!url || !/sndcdn\.com/i.test(url)) return url;
  return url.replace(/-(?:large|badge|small|tiny|mini|crop|t50x50|t67x67|t120x120|t200x200|t300x300)(\.[a-z]+)(\?.*)?$/i, '-t500x500$1$2');
}

/**
 * Extracts a SoundCloud URL suitable for https://soundcloud.com/oembed from
 * Engine OS / StageLinQ URIs, network paths, or Engine DB rows.
 */
export function extractSoundCloudOEmbedTarget(
  candidates: Array<string | undefined | null>,
  isSoundCloudHint = false
): string | null {
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const s = raw.trim();
    if (!s) continue;

    // 1. Direct SoundCloud permalink or API track URL
    const directUrl = /https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[^\s"'<>]+/i.exec(s);
    if (directUrl) return directUrl[0];

    const apiTrackUrl = /https?:\/\/api(?:-v2)?\.soundcloud\.com\/tracks\/(\d+)/i.exec(s);
    if (apiTrackUrl) return `https://api.soundcloud.com/tracks/${apiTrackUrl[1]}`;

    // 2. Engine OS / StageLinQ SoundCloud URI schemes:
    //    soundcloud://tracks/123456, soundcloud://track/123456, soundcloud:tracks:123456,
    //    streaming://soundcloud/tracks/123456, streaming://soundcloud/123456
    const scSchemeMatch =
      /soundcloud(?::\/\/|:|\/)(?:tracks?(?:\/|:))?(\d{4,})/i.exec(s) ||
      /soundcloud[^0-9]*\/tracks?\/(\d{4,})/i.exec(s);
    if (scSchemeMatch) {
      return `https://api.soundcloud.com/tracks/${scSchemeMatch[1]}`;
    }

    // 3. If Engine DB explicitly tagged streamingSource as SoundCloud, extract trailing numeric track ID
    if (isSoundCloudHint) {
      const trailingId = /(?:tracks?[/:]|\/|:)(\d{5,})(?:$|[?#])/i.exec(s) || /^(\d{5,})$/.exec(s);
      if (trailingId) {
        return `https://api.soundcloud.com/tracks/${trailingId[1]}`;
      }
    }
  }
  return null;
}

interface CachedOnlineMeta {
  label: string;
  year: string;
  album: string;
  genre?: string;
  hasArt: boolean;
  fetchedAt: number;
}

export class MetadataResolver {
  private cacheDir: string;
  private artCacheDir: string;
  private metaCacheDir: string;
  private databases: Map<string, string> = new Map();
  private artMemory: Map<string, ArtworkEntry> = new Map();
  private artVersions: Map<string, number> = new Map();
  private inflight: Map<string, Promise<TrackMetadata>> = new Map();
  private lastMusicBrainzCall = 0;

  constructor(baseDir: string) {
    this.cacheDir = path.join(baseDir, 'cache');
    this.artCacheDir = path.join(this.cacheDir, 'art');
    this.metaCacheDir = path.join(this.cacheDir, 'meta');
    fs.mkdirSync(this.artCacheDir, { recursive: true });
    fs.mkdirSync(this.metaCacheDir, { recursive: true });
  }

  registerDatabase(sourceName: string, dbPath: string): number | undefined {
    this.databases.set(sourceName, dbPath);
    const db = openSqliteReadOnly(dbPath);
    if (!db) return undefined;
    try {
      const row = db.queryOne('SELECT COUNT(*) as cnt FROM Track');
      return typeof row?.cnt === 'number' ? row.cnt : undefined;
    } finally {
      db.close();
    }
  }

  getArtworkKey(trackId: string): string {
    return hashKey(trackId);
  }

  setArtworkBuffer(trackId: string, raw: Buffer | Uint8Array, explicitMime?: string): { url: string; version: number } | null {
    if (!trackId || !raw) return null;
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (buf.length < 32) return null;
    const mime = explicitMime || detectMime(buf);
    const key = this.getArtworkKey(trackId);

    this.putMemoryArt(key, { buf, mime });
    try {
      const ext =
        mime === 'image/png'
          ? 'png'
          : mime === 'image/webp'
            ? 'webp'
            : mime === 'image/svg+xml'
              ? 'svg'
              : 'jpg';
      fs.writeFileSync(path.join(this.artCacheDir, `${key}.${ext}`), buf);
    } catch {
      // non-fatal disk cache failure
    }

    const version = (this.artVersions.get(key) ?? 0) + 1;
    this.artVersions.set(key, version);
    return { url: `/api/artwork/${key}?v=${version}`, version };
  }

  getArtwork(key: string): ArtworkEntry | null {
    const safeKey = key.replace(/[^a-f0-9]/gi, '');
    if (!safeKey) return null;

    const mem = this.artMemory.get(safeKey);
    if (mem) return mem;

    for (const [ext, mime] of [
      ['jpg', 'image/jpeg'],
      ['png', 'image/png'],
      ['webp', 'image/webp'],
      ['svg', 'image/svg+xml'],
    ] as const) {
      const p = path.join(this.artCacheDir, `${safeKey}.${ext}`);
      if (fs.existsSync(p)) {
        try {
          const buf = fs.readFileSync(p);
          const entry: ArtworkEntry = { buf, mime };
          this.putMemoryArt(safeKey, entry);
          return entry;
        } catch {
          // ignore
        }
      }
    }
    return null;
  }

  private putMemoryArt(key: string, entry: ArtworkEntry): void {
    if (this.artMemory.size >= 100) {
      const oldest = this.artMemory.keys().next().value;
      if (oldest) this.artMemory.delete(oldest);
    }
    this.artMemory.set(key, entry);
  }

  async resolveTrack(input: ResolveInput): Promise<TrackMetadata> {
    const inflightKey = `${input.trackId}|${input.trackUri || ''}|${input.artist}|${input.title}|${this.databases.size}`;
    const existing = this.inflight.get(inflightKey);
    if (existing) return existing;

    const job = this.doResolve(input).finally(() => {
      this.inflight.delete(inflightKey);
    });
    this.inflight.set(inflightKey, job);
    return job;
  }

  private async doResolve(input: ResolveInput): Promise<TrackMetadata> {
    const artKey = this.getArtworkKey(input.trackId);
    const existingArt = this.getArtwork(artKey);
    const existingVer = this.artVersions.get(artKey) ?? (existingArt ? 1 : 0);

    const meta: TrackMetadata = {
      trackId: input.trackId,
      artist: input.artist || '',
      title: input.title || '',
      label: '',
      year: '',
      album: '',
      genre: input.genre || '',
      key: input.key || '',
      bpm: input.bpm || 0,
      durationSec: input.durationSec || 0,
      artworkUrl: existingArt ? `/api/artwork/${artKey}?v=${existingVer}` : null,
      artworkVersion: existingVer,
      metadataSource: 'statemap',
      isStreaming: Boolean(input.isStreaming),
    };

    // Tier 1: Engine DJ SQLite m.db
    const dbResult = this.queryEngineDatabases(input);
    if (dbResult) {
      if (dbResult.title && !meta.title) meta.title = dbResult.title;
      if (dbResult.artist && !meta.artist) meta.artist = dbResult.artist;
      if (dbResult.label) meta.label = dbResult.label;
      if (dbResult.year) meta.year = dbResult.year;
      if (dbResult.album) meta.album = dbResult.album;
      if (dbResult.genre && !meta.genre) meta.genre = dbResult.genre;
      if (dbResult.artwork) {
        const stored = this.setArtworkBuffer(input.trackId, dbResult.artwork);
        if (stored) {
          meta.artworkUrl = stored.url;
          meta.artworkVersion = stored.version;
        }
      }
      meta.metadataSource = 'engine-db';
    }

    // Tier 1b: Direct artwork URL stored in Engine DB Track.albumArt (used by streaming tracks)
    if (!meta.artworkUrl && dbResult?.artworkUrl && input.onlineFallback) {
      const fetched = await this.fetchAndCacheImage(
        input.trackId,
        upgradeSoundCloudArtworkUrl(dbResult.artworkUrl)
      );
      if (fetched) {
        meta.artworkUrl = fetched.url;
        meta.artworkVersion = fetched.version;
      }
    }

    // Tier 2: Direct partial audio header read via StageLinQ FileTransfer (local files only)
    const needsMoreLocal = !meta.label || !meta.year || !meta.artworkUrl;
    if (
      needsMoreLocal &&
      !input.isStreaming &&
      input.fileTransfer &&
      input.trackPathAbsolute &&
      !input.trackPathAbsolute.startsWith('streaming://')
    ) {
      try {
        const extracted = await extractMetadataFromDevice(input.fileTransfer, input.trackPathAbsolute);
        if (extracted) {
          if (!meta.title && extracted.title) meta.title = extracted.title;
          if (!meta.artist && extracted.artist) meta.artist = extracted.artist;
          if (!meta.label && extracted.label) meta.label = extracted.label;
          if (!meta.year && extracted.year) meta.year = extractYear(extracted.year);
          if (!meta.album && extracted.album) meta.album = extracted.album;
          if (!meta.genre && extracted.genre) meta.genre = extracted.genre;
          if (!meta.artworkUrl && extracted.artwork) {
            const stored = this.setArtworkBuffer(input.trackId, extracted.artwork, extracted.artworkMimeType);
            if (stored) {
              meta.artworkUrl = stored.url;
              meta.artworkVersion = stored.version;
            }
          }
          if (meta.metadataSource === 'statemap') {
            meta.metadataSource = 'file-tags';
          }
        }
      } catch {
        // FileTransfer range reads can fail if drive disconnects; continue gracefully
      }
    }

    // Tier 2b: SoundCloud public oEmbed artwork lookup (exact cover art for SoundCloud streams)
    if (!meta.artworkUrl && input.onlineFallback) {
      const isScHint = Boolean(
        (dbResult?.streamingSource && /soundcloud/i.test(dbResult.streamingSource)) ||
          (input.trackUri && /soundcloud/i.test(input.trackUri)) ||
          (input.networkPath && /soundcloud/i.test(input.networkPath))
      );
      const scTarget = extractSoundCloudOEmbedTarget(
        [input.trackUri, dbResult?.uri, input.networkPath, input.trackPath],
        isScHint
      );
      if (scTarget) {
        const scArt = await this.fetchSoundCloudOEmbedArtwork(input.trackId, scTarget);
        if (scArt) {
          meta.artworkUrl = scArt.url;
          meta.artworkVersion = scArt.version;
          if (meta.metadataSource === 'statemap') {
            meta.metadataSource = 'online';
          }
        }
      }
    }

    // Tier 3: Online fallback (iTunes + MusicBrainz) for streaming tracks or missing fields
    const needsOnline = !meta.label || !meta.year || !meta.artworkUrl;
    if (needsOnline && input.onlineFallback && (meta.artist || meta.title)) {
      const online = await this.lookupOnline(input.trackId, meta.artist, meta.title, !meta.artworkUrl);
      if (online) {
        if (!meta.label && online.label) meta.label = online.label;
        if (!meta.year && online.year) meta.year = online.year;
        if (!meta.album && online.album) meta.album = online.album;
        if (!meta.genre && online.genre) meta.genre = online.genre;
        if (!meta.artworkUrl && online.artworkUrl) {
          meta.artworkUrl = online.artworkUrl;
          meta.artworkVersion = online.artworkVersion;
        }
        if (meta.metadataSource === 'statemap') {
          meta.metadataSource = 'online';
        }
      }
    }

    return meta;
  }

  private queryEngineDatabases(input: ResolveInput): {
    title?: string;
    artist?: string;
    label?: string;
    year?: string;
    album?: string;
    genre?: string;
    uri?: string;
    streamingSource?: string;
    artworkUrl?: string;
    artwork?: Buffer;
  } | null {
    if (this.databases.size === 0) return null;

    // Try matching source DB first, then fall back to any other downloaded DB (e.g. Internal)
    const orderedPaths: string[] = [];
    if (input.dbSourceName && this.databases.has(input.dbSourceName)) {
      orderedPaths.push(this.databases.get(input.dbSourceName)!);
    }
    for (const [src, p] of this.databases.entries()) {
      if (src !== input.dbSourceName && !orderedPaths.includes(p)) {
        orderedPaths.push(p);
      }
    }

    for (const dbPath of orderedPaths) {
      const db = openSqliteReadOnly(dbPath);
      if (!db) continue;
      try {
        let row: SqliteRow | null = null;
        if (input.trackUri && !input.trackUri.startsWith('file://')) {
          row = db.queryOne('SELECT * FROM Track WHERE uri = ? LIMIT 1', input.trackUri);
        }
        if (!row && input.trackPath) {
          if (input.trackPath.startsWith('streaming://')) {
            row = db.queryOne('SELECT * FROM Track WHERE uri = ? LIMIT 1', input.trackPath);
          } else {
            row = db.queryOne('SELECT * FROM Track WHERE path = ? LIMIT 1', input.trackPath);
            if (!row) {
              const filename = path.posix.basename(input.trackPath.replace(/\\/g, '/'));
              if (filename) {
                row = db.queryOne('SELECT * FROM Track WHERE filename = ? LIMIT 1', filename);
              }
            }
          }
        }
        if (!row && input.title && input.artist) {
          row = db.queryOne(
            'SELECT * FROM Track WHERE LOWER(title) = LOWER(?) AND LOWER(artist) = LOWER(?) LIMIT 1',
            input.title,
            input.artist
          );
        }

        if (!row) continue;

        let artwork: Buffer | undefined;
        const artId = Number(row.albumArtId);
        if (Number.isFinite(artId) && artId > 0) {
          const artRow = db.queryOne('SELECT albumArt FROM AlbumArt WHERE id = ? LIMIT 1', artId);
          if (artRow?.albumArt instanceof Uint8Array && artRow.albumArt.byteLength > 32) {
            artwork = Buffer.from(artRow.albumArt);
          }
        }

        const rawArtStr = typeof row.albumArt === 'string' ? row.albumArt.trim() : '';
        const artworkUrl = /^https?:\/\//i.test(rawArtStr) ? rawArtStr : undefined;

        return {
          title: typeof row.title === 'string' ? row.title.trim() : undefined,
          artist: typeof row.artist === 'string' ? row.artist.trim() : undefined,
          label: typeof row.label === 'string' ? row.label.trim() : undefined,
          year: extractYear(row.year),
          album: typeof row.album === 'string' ? row.album.trim() : undefined,
          genre: typeof row.genre === 'string' ? row.genre.trim() : undefined,
          uri: typeof row.uri === 'string' ? row.uri.trim() : undefined,
          streamingSource: typeof row.streamingSource === 'string' ? row.streamingSource.trim() : undefined,
          artworkUrl,
          artwork,
        };
      } finally {
        db.close();
      }
    }

    return null;
  }

  private async fetchAndCacheImage(
    trackId: string,
    imageUrl: string
  ): Promise<{ url: string; version: number } | null> {
    try {
      const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(5000) });
      if (!imgRes.ok) return null;
      const buf = Buffer.from(await imgRes.arrayBuffer());
      return this.setArtworkBuffer(trackId, buf, imgRes.headers.get('content-type') || undefined);
    } catch {
      return null;
    }
  }

  private async fetchSoundCloudOEmbedArtwork(
    trackId: string,
    scTargetUrl: string
  ): Promise<{ url: string; version: number } | null> {
    try {
      const oembedUrl = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(scTargetUrl)}`;
      const res = await fetch(oembedUrl, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const json = (await res.json()) as { thumbnail_url?: string };
      if (!json.thumbnail_url || !/^https?:\/\//i.test(json.thumbnail_url)) return null;
      const hiResUrl = upgradeSoundCloudArtworkUrl(json.thumbnail_url);
      return await this.fetchAndCacheImage(trackId, hiResUrl);
    } catch {
      return null;
    }
  }

  private async lookupOnline(
    trackId: string,
    artist: string,
    title: string,
    needArtwork: boolean
  ): Promise<{ label: string; year: string; album: string; genre: string; artworkUrl: string | null; artworkVersion: number } | null> {
    const cleanArtist = cleanSearchTerm(artist);
    const cleanTitle = cleanSearchTerm(title);
    const term = `${cleanArtist} ${cleanTitle}`.trim();
    if (!term) return null;

    const cacheKey = hashKey(`online:${cleanArtist.toLowerCase()}|${cleanTitle.toLowerCase()}`);
    const cachePath = path.join(this.metaCacheDir, `${cacheKey}.json`);

    // Reuse cached online lookup (valid for 14 days)
    if (fs.existsSync(cachePath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as CachedOnlineMeta;
        if (Date.now() - cached.fetchedAt < 14 * 86400 * 1000) {
          const artKey = this.getArtworkKey(trackId);
          const art = this.getArtwork(artKey);
          const ver = this.artVersions.get(artKey) ?? (art ? 1 : 0);
          return {
            label: cached.label,
            year: cached.year,
            album: cached.album,
            genre: cached.genre || '',
            artworkUrl: art ? `/api/artwork/${artKey}?v=${ver}` : null,
            artworkVersion: ver,
          };
        }
      } catch {
        // ignore corrupt cache
      }
    }

    let label = '';
    let year = '';
    let album = '';
    let genre = '';
    let artworkUrl: string | null = null;
    let artworkVersion = 0;

    // Step 3a: iTunes Search API (fast artwork + release year + genre)
    try {
      const itunesUrl = `https://itunes.apple.com/search?media=music&entity=song&limit=3&term=${encodeURIComponent(term)}`;
      const res = await fetch(itunesUrl, { signal: AbortSignal.timeout(4500) });
      if (res.ok) {
        const json = (await res.json()) as {
          results?: Array<{
            artistName?: string;
            trackName?: string;
            collectionName?: string;
            primaryGenreName?: string;
            releaseDate?: string;
            artworkUrl100?: string;
          }>;
        };
        const hit = json.results?.[0];
        if (hit) {
          year = extractYear(hit.releaseDate);
          album = hit.collectionName || '';
          genre = hit.primaryGenreName || '';
          if (needArtwork && hit.artworkUrl100) {
            const hiRes = hit.artworkUrl100.replace(/100x100bb/i, '600x600bb');
            const imgRes = await fetch(hiRes, { signal: AbortSignal.timeout(4500) });
            if (imgRes.ok) {
              const buf = Buffer.from(await imgRes.arrayBuffer());
              const stored = this.setArtworkBuffer(trackId, buf, imgRes.headers.get('content-type') || undefined);
              if (stored) {
                artworkUrl = stored.url;
                artworkVersion = stored.version;
              }
            }
          }
        }
      }
    } catch {
      // network offline or timeout; continue
    }

    // Step 3b: MusicBrainz API (record label + year + Cover Art Archive fallback)
    if (!label || !year || (needArtwork && !artworkUrl)) {
      try {
        const sinceLast = Date.now() - this.lastMusicBrainzCall;
        if (sinceLast < 1100) {
          await new Promise((r) => setTimeout(r, 1100 - sinceLast));
        }
        this.lastMusicBrainzCall = Date.now();

        const queryParts: string[] = [];
        if (cleanTitle) queryParts.push(`recording:"${cleanTitle.replace(/"/g, '')}"`);
        if (cleanArtist) queryParts.push(`artist:"${cleanArtist.replace(/"/g, '')}"`);
        const mbUrl = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(queryParts.join(' AND '))}&fmt=json&limit=3`;
        const mbRes = await fetch(mbUrl, {
          headers: { 'User-Agent': 'PrimeOnDeckOverlay/1.0.0 (https://github.com/local/prime-on-deck-overlay)' },
          signal: AbortSignal.timeout(5000),
        });

        if (mbRes.ok) {
          const mbJson = (await mbRes.json()) as {
            recordings?: Array<{
              'first-release-date'?: string;
              releases?: Array<{
                id: string;
                date?: string;
                title?: string;
              }>;
            }>;
          };
          const rec = mbJson.recordings?.[0];
          if (rec) {
            if (!year) year = extractYear(rec['first-release-date']);
            const release = rec.releases?.[0];
            if (release) {
              if (!year) year = extractYear(release.date);
              if (!album && release.title) album = release.title;

              // Look up release label-info
              if (!label && release.id) {
                const waitMs = Math.max(0, 1100 - (Date.now() - this.lastMusicBrainzCall));
                if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
                this.lastMusicBrainzCall = Date.now();

                const relUrl = `https://musicbrainz.org/ws/2/release/${release.id}?inc=labels&fmt=json`;
                const relRes = await fetch(relUrl, {
                  headers: { 'User-Agent': 'PrimeOnDeckOverlay/1.0.0 (https://github.com/local/prime-on-deck-overlay)' },
                  signal: AbortSignal.timeout(5000),
                });
                if (relRes.ok) {
                  const relJson = (await relRes.json()) as {
                    date?: string;
                    'label-info'?: Array<{ label?: { name?: string } }>;
                  };
                  const foundLabel = relJson['label-info']?.find((li) => li.label?.name)?.label?.name;
                  if (foundLabel && foundLabel !== '[no label]') {
                    label = foundLabel;
                  }
                  if (!year) year = extractYear(relJson.date);
                }
              }

              // Cover Art Archive fallback if still missing art
              if (needArtwork && !artworkUrl && release.id) {
                try {
                  const caaRes = await fetch(`https://coverartarchive.org/release/${release.id}/front-500`, {
                    signal: AbortSignal.timeout(4500),
                  });
                  if (caaRes.ok) {
                    const buf = Buffer.from(await caaRes.arrayBuffer());
                    const stored = this.setArtworkBuffer(trackId, buf, caaRes.headers.get('content-type') || undefined);
                    if (stored) {
                      artworkUrl = stored.url;
                      artworkVersion = stored.version;
                    }
                  }
                } catch {
                  // no cover art archive entry
                }
              }
            }
          }
        }
      } catch {
        // MusicBrainz unavailable
      }
    }

    const cacheRecord: CachedOnlineMeta = {
      label,
      year,
      album,
      genre,
      hasArt: Boolean(artworkUrl),
      fetchedAt: Date.now(),
    };
    try {
      fs.writeFileSync(cachePath, JSON.stringify(cacheRecord, null, 2), 'utf-8');
    } catch {
      // ignore
    }

    return { label, year, album, genre, artworkUrl, artworkVersion };
  }
}
