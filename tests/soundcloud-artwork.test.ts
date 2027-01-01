import { describe, it, expect } from 'vitest';
import {
  extractSoundCloudOEmbedTarget,
  upgradeSoundCloudArtworkUrl,
} from '../server/metadata-resolver';
import { computeDeckTrackId, isLocalNetworkPath } from '../server/stagelinq-bridge';

describe('SoundCloud artwork helpers', () => {
  it('extracts SoundCloud oEmbed targets from Engine OS / StageLinQ URIs', () => {
    expect(extractSoundCloudOEmbedTarget(['soundcloud://tracks/123456789'])).toBe(
      'https://api.soundcloud.com/tracks/123456789'
    );
    expect(extractSoundCloudOEmbedTarget(['soundcloud://track/987654321'])).toBe(
      'https://api.soundcloud.com/tracks/987654321'
    );
    expect(extractSoundCloudOEmbedTarget(['soundcloud:tracks:555444333'])).toBe(
      'https://api.soundcloud.com/tracks/555444333'
    );
    expect(extractSoundCloudOEmbedTarget(['streaming://soundcloud/tracks/2934567'])).toBe(
      'https://api.soundcloud.com/tracks/2934567'
    );
    expect(extractSoundCloudOEmbedTarget(['https://soundcloud.com/forss/flickermood'])).toBe(
      'https://soundcloud.com/forss/flickermood'
    );
    expect(extractSoundCloudOEmbedTarget(['streaming://12345678'], true)).toBe(
      'https://api.soundcloud.com/tracks/12345678'
    );
    expect(extractSoundCloudOEmbedTarget(['file:///USB/Music/track.mp3'], false)).toBeNull();
  });

  it('upgrades low-res SoundCloud CDN thumbnails to 500x500', () => {
    expect(
      upgradeSoundCloudArtworkUrl('https://i1.sndcdn.com/artworks-000067273316-smsiqx-large.jpg')
    ).toBe('https://i1.sndcdn.com/artworks-000067273316-smsiqx-t500x500.jpg');
    expect(
      upgradeSoundCloudArtworkUrl('https://i1.sndcdn.com/artworks-abc-t200x200.png?v=1')
    ).toBe('https://i1.sndcdn.com/artworks-abc-t500x500.png?v=1');
    // Non-SoundCloud URLs are untouched
    expect(upgradeSoundCloudArtworkUrl('https://example.com/cover-large.jpg')).toBe(
      'https://example.com/cover-large.jpg'
    );
  });

  it('assigns distinct trackIds to consecutive SoundCloud tracks even when TrackNetworkPath is shared/placeholder', () => {
    const sharedPlaceholder = 'net://device-uuid/(Unknown)/SoundCloud';
    expect(isLocalNetworkPath(sharedPlaceholder)).toBe(false);
    expect(isLocalNetworkPath('net://device-uuid/USB 1/Engine Library/Music/track.flac')).toBe(true);

    const id1 = computeDeckTrackId({
      networkPath: sharedPlaceholder,
      freshTrackUri: 'soundcloud://tracks/111111',
      artist: 'Artist One',
      title: 'Track One',
      isStreaming: true,
    });
    const id2 = computeDeckTrackId({
      networkPath: sharedPlaceholder,
      freshTrackUri: 'soundcloud://tracks/222222',
      artist: 'Artist Two',
      title: 'Track Two',
      isStreaming: true,
    });
    // Even if Track 2 arrives before its TrackUri updates
    const id2BeforeUri = computeDeckTrackId({
      networkPath: sharedPlaceholder,
      freshTrackUri: '',
      artist: 'Artist Two',
      title: 'Track Two',
      isStreaming: true,
    });

    expect(id1).not.toBe(id2);
    expect(id1).not.toBe(id2BeforeUri);
    expect(id2).not.toBe(id2BeforeUri);

    // Local tracks still preserve their exact networkPath as trackId
    const localId = computeDeckTrackId({
      networkPath: 'net://device-uuid/USB 1/Engine Library/Music/song.mp3',
      freshTrackUri: 'file:///USB 1/Engine Library/Music/song.mp3',
      artist: 'Local Artist',
      title: 'Local Track',
      isStreaming: false,
    });
    expect(localId).toBe('net://device-uuid/USB 1/Engine Library/Music/song.mp3');
  });
});
