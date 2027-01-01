import './styles/overlay.css';
import {
  THEME_DEFAULT_OPACITY,
  type AppConfig,
  type NowPlayingState,
  type OverlayAlign,
  type OverlayLayout,
  type OverlayTheme,
  type SetlistEntry,
} from '../../shared/types';
import { extractColorsFromImage } from './lib/color-extract';
import { OverlayWsClient } from './lib/ws-client';

const params = new URLSearchParams(window.location.search);

if (params.get('preview') === '1') {
  document.body.classList.add('preview-mode');
}

function readUrlOverrides(): Partial<AppConfig> {
  const overrides: Partial<AppConfig> = {};
  const theme = params.get('theme');
  if (
    theme === 'glass' ||
    theme === 'minimal' ||
    theme === 'vinyl' ||
    theme === 'cyber' ||
    theme === 'cassette'
  ) {
    overrides.theme = theme as OverlayTheme;
  }
  const layout = params.get('layout');
  if (layout === 'showcase-to-compact' || layout === 'showcase' || layout === 'compact') {
    overrides.layout = layout as OverlayLayout;
  }
  const align = params.get('align');
  if (
    align === 'bottom-left' ||
    align === 'bottom-right' ||
    align === 'bottom-center' ||
    align === 'top-left' ||
    align === 'top-right'
  ) {
    overrides.align = align as OverlayAlign;
  }
  const scale = params.get('scale');
  if (scale && Number.isFinite(Number(scale))) {
    overrides.scale = Math.max(0.5, Math.min(2, Number(scale)));
  }
  const opacity = params.get('opacity');
  if (opacity && Number.isFinite(Number(opacity))) {
    const raw = Number(opacity);
    overrides.opacity = Math.max(0, Math.min(1, raw > 1 ? raw / 100 : raw));
  }
  const showcaseMs = params.get('showcaseMs');
  if (showcaseMs && Number.isFinite(Number(showcaseMs))) {
    overrides.showcaseDurationMs = Math.max(2000, Number(showcaseMs));
  }
  if (params.has('bpm')) overrides.showBpm = params.get('bpm') === '1';
  if (params.has('key')) overrides.showKey = params.get('key') === '1';
  if (params.has('genre')) overrides.showGenre = params.get('genre') === '1';
  if (params.has('progress')) overrides.showProgress = params.get('progress') === '1';
  if (params.has('deck')) overrides.showDeckBadge = params.get('deck') === '1';
  if (params.has('history')) overrides.showHistory = params.get('history') === '1';
  return overrides;
}

const urlOverrides = readUrlOverrides();

// DOM references
const stage = document.getElementById('stage') as HTMLElement;
const card = document.getElementById('card') as HTMLElement;
const coverImg = document.getElementById('coverImg') as HTMLImageElement;
const coverFallback = document.getElementById('coverFallback') as HTMLElement;
const deckBadge = document.getElementById('deckBadge') as HTMLElement;
const titleTrack = document.getElementById('titleTrack') as HTMLElement;
const titleText = document.getElementById('titleText') as HTMLElement;
const artistTrack = document.getElementById('artistTrack') as HTMLElement;
const artistText = document.getElementById('artistText') as HTMLElement;
const labelPill = document.getElementById('labelPill') as HTMLElement;
const labelText = document.getElementById('labelText') as HTMLElement;
const yearPill = document.getElementById('yearPill') as HTMLElement;
const yearText = document.getElementById('yearText') as HTMLElement;
const bpmPill = document.getElementById('bpmPill') as HTMLElement;
const bpmText = document.getElementById('bpmText') as HTMLElement;
const keyPill = document.getElementById('keyPill') as HTMLElement;
const keyText = document.getElementById('keyText') as HTMLElement;
const genrePill = document.getElementById('genrePill') as HTMLElement;
const genreText = document.getElementById('genreText') as HTMLElement;
const progressWrap = document.getElementById('progressWrap') as HTMLElement;
const progressFill = document.getElementById('progressFill') as HTMLElement;
const timeElapsed = document.getElementById('timeElapsed') as HTMLElement;
const timeTotal = document.getElementById('timeTotal') as HTMLElement;
const historyList = document.getElementById('historyList') as HTMLElement;
const cassetteTapeLeft = document.getElementById('cassetteTapeLeft') as unknown as SVGCircleElement;
const cassetteTapeRingLeft = document.getElementById('cassetteTapeRingLeft') as unknown as SVGCircleElement;
const cassetteHubLeft = document.getElementById('cassetteHubLeft') as unknown as SVGGElement;
const cassetteTapeRight = document.getElementById('cassetteTapeRight') as unknown as SVGCircleElement;
const cassetteTapeRingRight = document.getElementById('cassetteTapeRingRight') as unknown as SVGCircleElement;
const cassetteHubRight = document.getElementById('cassetteHubRight') as unknown as SVGGElement;

let serverConfig: AppConfig | null = null;
let nowPlaying: NowPlayingState | null = null;
let setlist: SetlistEntry[] = [];
let lastChangeSeq = -1;
let lastArtworkUrl: string | null = null;
let showcaseTimer: number | null = null;
let phase: 'hidden' | 'showcase' | 'compact' = 'hidden';

// Real-time cassette tape reel physics state (viewBox 580x172, centers at (168,86) and (468,86))
const CASSETTE_R_MIN = 46;
const CASSETTE_R_MAX = 136;
const CASSETTE_LEFT_CX = 168;
const CASSETTE_RIGHT_CX = 468;
const CASSETTE_CY = 86;
let cassetteRadiusLeft = 120;
let cassetteRadiusRight = 64;
let cassetteAngleLeft = 0;
let cassetteAngleRight = 0;
let cassetteRafId: number | null = null;
let cassetteLastFrameMs = 0;

function getEffectiveConfig(): AppConfig | null {
  if (!serverConfig) return null;
  const merged = { ...serverConfig, ...urlOverrides };
  // If URL locked a different theme without locking opacity, use that theme's original default opacity
  if (urlOverrides.theme && urlOverrides.opacity === undefined && urlOverrides.theme !== serverConfig.theme) {
    merged.opacity = THEME_DEFAULT_OPACITY[urlOverrides.theme];
  }
  return merged;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function setPhase(next: 'hidden' | 'showcase' | 'compact'): void {
  phase = next;
  stage.dataset.phase = next;
  // Re-evaluate marquee measurements after width morph settles
  window.setTimeout(updateMarquees, 760);
}

function scheduleShowcaseShrink(): void {
  if (showcaseTimer !== null) {
    window.clearTimeout(showcaseTimer);
    showcaseTimer = null;
  }
  const cfg = getEffectiveConfig();
  if (!cfg || !nowPlaying?.visible) return;

  if (cfg.layout === 'compact') {
    setPhase('compact');
    return;
  }
  if (cfg.layout === 'showcase') {
    setPhase('showcase');
    return;
  }

  // showcase-to-compact choreography
  setPhase('showcase');
  showcaseTimer = window.setTimeout(() => {
    showcaseTimer = null;
    if (nowPlaying?.visible && getEffectiveConfig()?.layout === 'showcase-to-compact') {
      setPhase('compact');
    }
  }, cfg.showcaseDurationMs);
}

function triggerSwapAnimation(): void {
  card.classList.remove('swapping');
  void card.offsetWidth;
  card.classList.add('swapping');
}

function updateMarqueeFor(trackEl: HTMLElement): void {
  const parent = trackEl.parentElement;
  if (!parent) return;
  trackEl.classList.remove('scrolling');
  trackEl.style.removeProperty('--marquee-offset');
  trackEl.style.removeProperty('--marquee-duration');

  const overflow = trackEl.scrollWidth - parent.clientWidth;
  if (overflow > 12) {
    const distance = overflow + 18;
    const duration = Math.max(7, Math.min(20, distance / 24 + 5));
    trackEl.style.setProperty('--marquee-offset', `-${distance}px`);
    trackEl.style.setProperty('--marquee-duration', `${duration.toFixed(1)}s`);
    trackEl.classList.add('scrolling');
  }
}

function updateMarquees(): void {
  updateMarqueeFor(titleTrack);
  updateMarqueeFor(artistTrack);
}

function applyConfig(): void {
  const cfg = getEffectiveConfig();
  if (!cfg) return;

  stage.dataset.theme = cfg.theme;
  stage.dataset.align = cfg.align;
  document.documentElement.style.setProperty('--overlay-scale', String(cfg.scale));

  const alpha = Math.max(0, Math.min(1, cfg.opacity ?? 0.8));
  const alphaSoft = alpha * alpha; // 0->0, 0.8->0.64 (original frosted glass), 1->1.0 (100% solid!)
  const alphaHi = Math.min(1, alpha * 1.12); // 0->0, 0.8->0.90, 1->1.0 (100% solid!)
  const blurFactor = alpha > 0.02 && alpha < 0.99 ? 1 : 0;
  document.documentElement.style.setProperty('--bg-alpha', alpha.toFixed(3));
  document.documentElement.style.setProperty('--bg-alpha-soft', alphaSoft.toFixed(3));
  document.documentElement.style.setProperty('--bg-alpha-hi', alphaHi.toFixed(3));
  document.documentElement.style.setProperty('--bg-blur-factor', String(blurFactor));

  // If layout mode switched while visible, apply immediately
  if (nowPlaying?.visible) {
    if (cfg.layout === 'compact' && phase !== 'compact') {
      if (showcaseTimer !== null) {
        window.clearTimeout(showcaseTimer);
        showcaseTimer = null;
      }
      setPhase('compact');
    } else if (cfg.layout === 'showcase' && phase !== 'showcase') {
      if (showcaseTimer !== null) {
        window.clearTimeout(showcaseTimer);
        showcaseTimer = null;
      }
      setPhase('showcase');
    }
  }

  renderNowPlaying(false);
  renderHistory();
  syncCassetteAnimationLoop();
}

/**
 * Updates left/right magnetic tape pack radii with constant-area physics:
 * Left reel starts thick (R_MAX) and unwinds to R_MIN; right reel grows from R_MIN to R_MAX.
 */
function updateCassetteTapePack(positionSec: number, durationSec: number): void {
  const progress =
    durationSec > 0 ? Math.max(0, Math.min(1, positionSec / durationSec)) : 0.25;
  const minSq = CASSETTE_R_MIN * CASSETTE_R_MIN;
  const spanSq = CASSETTE_R_MAX * CASSETTE_R_MAX - minSq;

  cassetteRadiusLeft = Math.sqrt(minSq + (1 - progress) * spanSq);
  cassetteRadiusRight = Math.sqrt(minSq + progress * spanSq);

  cassetteTapeLeft.setAttribute('r', cassetteRadiusLeft.toFixed(2));
  cassetteTapeRight.setAttribute('r', cassetteRadiusRight.toFixed(2));

  const ringL = Math.max(CASSETTE_R_MIN + 1, (CASSETTE_R_MIN + cassetteRadiusLeft) * 0.54);
  const ringR = Math.max(CASSETTE_R_MIN + 1, (CASSETTE_R_MIN + cassetteRadiusRight) * 0.54);
  cassetteTapeRingLeft.setAttribute('r', ringL.toFixed(2));
  cassetteTapeRingRight.setAttribute('r', ringR.toFixed(2));
}

function tickCassetteAnimation(ts: number): void {
  const cfg = getEffectiveConfig();
  if (!cfg || cfg.theme !== 'cassette' || !nowPlaying?.visible || !nowPlaying.playing) {
    cassetteRafId = null;
    return;
  }

  const dtSec = cassetteLastFrameMs ? Math.min(0.1, (ts - cassetteLastFrameMs) / 1000) : 0.016;
  cassetteLastFrameMs = ts;

  // Constant linear tape speed (1-7/8 IPS feel): smaller spool rotates faster (omega ~ 1 / R)
  const linearSpeed = 4800; // deg*px per second
  cassetteAngleLeft = (cassetteAngleLeft - (linearSpeed / cassetteRadiusLeft) * dtSec) % 360;
  cassetteAngleRight = (cassetteAngleRight - (linearSpeed / cassetteRadiusRight) * dtSec) % 360;

  cassetteHubLeft.setAttribute(
    'transform',
    `rotate(${cassetteAngleLeft.toFixed(2)} ${CASSETTE_LEFT_CX} ${CASSETTE_CY})`
  );
  cassetteHubRight.setAttribute(
    'transform',
    `rotate(${cassetteAngleRight.toFixed(2)} ${CASSETTE_RIGHT_CX} ${CASSETTE_CY})`
  );
  cassetteTapeRingLeft.setAttribute(
    'transform',
    `rotate(${cassetteAngleLeft.toFixed(2)} ${CASSETTE_LEFT_CX} ${CASSETTE_CY})`
  );
  cassetteTapeRingRight.setAttribute(
    'transform',
    `rotate(${cassetteAngleRight.toFixed(2)} ${CASSETTE_RIGHT_CX} ${CASSETTE_CY})`
  );

  cassetteRafId = window.requestAnimationFrame(tickCassetteAnimation);
}

function syncCassetteAnimationLoop(): void {
  const cfg = getEffectiveConfig();
  const shouldRun = Boolean(cfg?.theme === 'cassette' && nowPlaying?.visible && nowPlaying.playing);
  if (shouldRun && cassetteRafId === null) {
    cassetteLastFrameMs = performance.now();
    cassetteRafId = window.requestAnimationFrame(tickCassetteAnimation);
  } else if (!shouldRun && cassetteRafId !== null) {
    window.cancelAnimationFrame(cassetteRafId);
    cassetteRafId = null;
  }
}

function formatMinutesAgo(playedAtIso: string, nowMs: number): string {
  const ts = Date.parse(playedAtIso);
  if (!Number.isFinite(ts)) return '(0m ago)';
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60000));
  return mins < 1 ? '(<1m ago)' : `(${mins}m ago)`;
}

function renderHistory(): void {
  const cfg = getEffectiveConfig();
  if (!cfg || !cfg.showHistory) {
    historyList.classList.add('hidden');
    historyList.textContent = '';
    return;
  }

  // Exclude the currently playing track from the "previous 5 tracks" list
  let previous = setlist.slice();
  if (nowPlaying?.visible && nowPlaying.track && previous.length > 0) {
    const latest = previous[previous.length - 1];
    const sameArtist =
      latest.artist.toLowerCase() === (nowPlaying.track.artist || 'Unknown Artist').toLowerCase();
    const sameTitle =
      latest.title.toLowerCase() === (nowPlaying.track.title || 'Unknown Title').toLowerCase();
    if (sameArtist && sameTitle) {
      previous = previous.slice(0, -1);
    }
  }

  const lastFive = previous.slice(-5).reverse();
  if (lastFive.length === 0) {
    historyList.classList.add('hidden');
    historyList.textContent = '';
    return;
  }

  const nowMs = Date.now();
  historyList.textContent = '';
  for (const entry of lastFive) {
    const line = document.createElement('div');
    line.className = 'np-history-line';
    const parts = [
      formatMinutesAgo(entry.playedAt, nowMs),
      entry.artist,
      entry.title,
      entry.label,
      entry.year,
    ].filter((part) => Boolean(part && part.trim()));
    line.textContent = parts.join(' - ');
    historyList.appendChild(line);
  }
  historyList.classList.remove('hidden');
}

function updateCover(artworkUrl: string | null): void {
  if (artworkUrl === lastArtworkUrl) return;
  lastArtworkUrl = artworkUrl;

  if (!artworkUrl) {
    coverImg.classList.remove('loaded');
    coverImg.removeAttribute('src');
    coverFallback.classList.remove('hidden');
    document.documentElement.style.setProperty('--accent-rgb', '56, 189, 248');
    document.documentElement.style.setProperty('--secondary-rgb', '168, 85, 247');
    return;
  }

  coverImg.onload = () => {
    coverImg.classList.add('loaded');
    coverFallback.classList.add('hidden');
    const colors = extractColorsFromImage(coverImg);
    document.documentElement.style.setProperty('--accent-rgb', colors.accentRgb);
    document.documentElement.style.setProperty('--secondary-rgb', colors.secondaryRgb);
  };
  coverImg.onerror = () => {
    coverImg.classList.remove('loaded');
    coverFallback.classList.remove('hidden');
  };
  coverImg.src = artworkUrl;
}

function updateProgress(positionSec: number, durationSec: number): void {
  if (durationSec > 0) {
    const pct = Math.max(0, Math.min(100, (positionSec / durationSec) * 100));
    progressFill.style.width = `${pct.toFixed(2)}%`;
    timeElapsed.textContent = formatTime(positionSec);
    timeTotal.textContent = formatTime(durationSec);
  } else {
    progressFill.style.width = '0%';
    timeElapsed.textContent = formatTime(positionSec);
    timeTotal.textContent = '--:--';
  }
}

function renderNowPlaying(allowChoreography: boolean): void {
  const cfg = getEffectiveConfig();
  if (!cfg || !nowPlaying) return;

  stage.classList.toggle('paused', !nowPlaying.playing);

  if (!nowPlaying.visible || !nowPlaying.track) {
    if (showcaseTimer !== null) {
      window.clearTimeout(showcaseTimer);
      showcaseTimer = null;
    }
    setPhase('hidden');
    syncCassetteAnimationLoop();
    return;
  }

  const t = nowPlaying.track;
  const isNewTrack = nowPlaying.changeSeq !== lastChangeSeq;

  titleText.textContent = t.title || 'Untitled Track';
  artistText.textContent = t.artist || 'Unknown Artist';

  // Primary metadata: Label & Release Year
  if (t.label) {
    labelText.textContent = t.label;
    labelPill.classList.remove('hidden');
  } else {
    labelPill.classList.add('hidden');
  }

  if (t.year) {
    yearText.textContent = t.year;
    yearPill.classList.remove('hidden');
  } else {
    yearPill.classList.add('hidden');
  }

  // Optional pills (all OFF by default)
  if (cfg.showDeckBadge && nowPlaying.deck) {
    deckBadge.textContent = `DECK ${nowPlaying.deck}`;
    deckBadge.classList.remove('hidden');
  } else {
    deckBadge.classList.add('hidden');
  }

  const bpmVal = nowPlaying.bpm || t.bpm;
  if (cfg.showBpm && bpmVal > 0) {
    bpmText.textContent = `${bpmVal.toFixed(1)} BPM`;
    bpmPill.classList.remove('hidden');
  } else {
    bpmPill.classList.add('hidden');
  }

  if (cfg.showKey && t.key) {
    keyText.textContent = t.key;
    keyPill.classList.remove('hidden');
  } else {
    keyPill.classList.add('hidden');
  }

  if (cfg.showGenre && t.genre) {
    genreText.textContent = t.genre;
    genrePill.classList.remove('hidden');
  } else {
    genrePill.classList.add('hidden');
  }

  if (cfg.showProgress) {
    progressWrap.classList.remove('hidden');
    updateProgress(nowPlaying.positionSec, nowPlaying.durationSec || t.durationSec);
  } else {
    progressWrap.classList.add('hidden');
  }

  updateCassetteTapePack(nowPlaying.positionSec, nowPlaying.durationSec || t.durationSec);
  syncCassetteAnimationLoop();

  updateCover(t.artworkUrl);

  if (allowChoreography && (isNewTrack || phase === 'hidden')) {
    lastChangeSeq = nowPlaying.changeSeq;
    triggerSwapAnimation();
    scheduleShowcaseShrink();
  }

  window.requestAnimationFrame(updateMarquees);
  renderHistory();
}

// Connect WebSocket
const wsClient = new OverlayWsClient((msg) => {
  switch (msg.type) {
    case 'snapshot': {
      serverConfig = msg.data.config;
      nowPlaying = msg.data.nowPlaying;
      setlist = msg.data.setlist || [];
      applyConfig();
      renderNowPlaying(true);
      break;
    }
    case 'config': {
      serverConfig = msg.data;
      applyConfig();
      break;
    }
    case 'nowPlaying': {
      nowPlaying = msg.data;
      renderNowPlaying(true);
      break;
    }
    case 'setlist': {
      setlist = msg.data || [];
      renderHistory();
      break;
    }
    case 'beat': {
      const cfg = getEffectiveConfig();
      if (!nowPlaying || !nowPlaying.visible || nowPlaying.deck !== msg.data.deck) return;
      nowPlaying.positionSec = msg.data.positionSec;
      nowPlaying.durationSec = msg.data.durationSec;
      nowPlaying.bpm = msg.data.bpm;
      nowPlaying.beat = msg.data.beat;
      nowPlaying.playing = msg.data.playing;

      if (cfg?.showProgress) {
        updateProgress(msg.data.positionSec, msg.data.durationSec);
      }
      if (cfg?.theme === 'cassette') {
        updateCassetteTapePack(msg.data.positionSec, msg.data.durationSec);
        syncCassetteAnimationLoop();
      }
      if (cfg?.showBpm && msg.data.bpm > 0) {
        bpmText.textContent = `${msg.data.bpm.toFixed(1)} BPM`;
      }
      if (cfg?.beatPulse && msg.data.playing) {
        const frac = ((msg.data.beat % 1) + 1) % 1;
        const kick = Math.exp(-frac * 6.5);
        document.documentElement.style.setProperty('--beat-kick', kick.toFixed(3));
      } else {
        document.documentElement.style.setProperty('--beat-kick', '0');
      }
      break;
    }
    case 'retriggerShowcase': {
      if (nowPlaying?.visible) {
        triggerSwapAnimation();
        scheduleShowcaseShrink();
      }
      break;
    }
  }
});

window.addEventListener('resize', updateMarquees);
window.setInterval(renderHistory, 15000);
wsClient.connect();
