import './styles/dashboard.css';
import type {
  AppConfig,
  ChannelAssignment,
  ConnectionStatus,
  DebugStateEntry,
  DeckNumber,
  DeckState,
  MultiDeckRule,
  NowPlayingState,
  OverlayAlign,
  OverlayLayout,
  OverlayTheme,
  SetlistEntry,
} from '../../shared/types';
import { OverlayWsClient } from './lib/ws-client';

interface PresetOption {
  id: string;
  artist: string;
  title: string;
  label: string;
  year: string;
}

let config: AppConfig | null = null;
let connection: ConnectionStatus | null = null;
let decks: DeckState[] = [];
let nowPlaying: NowPlayingState | null = null;
let setlist: SetlistEntry[] = [];
let debugEntries: DebugStateEntry[] = [];
let presets: PresetOption[] = [];

// DOM elements
const connPill = document.getElementById('connPill') as HTMLElement;
const connText = document.getElementById('connText') as HTMLElement;
const modeLiveBtn = document.getElementById('modeLiveBtn') as HTMLButtonElement;
const modeSimBtn = document.getElementById('modeSimBtn') as HTMLButtonElement;
const retriggerBtn = document.getElementById('retriggerBtn') as HTMLButtonElement;
const demoBlendBtn = document.getElementById('demoBlendBtn') as HTMLButtonElement;
const obsUrlText = document.getElementById('obsUrlText') as HTMLElement;
const copyObsUrlBtn = document.getElementById('copyObsUrlBtn') as HTMLButtonElement;
const decksGrid = document.getElementById('decksGrid') as HTMLElement;
const thresholdReadoutInline = document.getElementById('thresholdReadoutInline') as HTMLElement;
const crossfaderSlider = document.getElementById('crossfaderSlider') as HTMLInputElement;
const crossfaderVal = document.getElementById('crossfaderVal') as HTMLElement;
const setlistBody = document.getElementById('setlistBody') as HTMLElement;
const setlistCountBadge = document.getElementById('setlistCountBadge') as HTMLElement;
const clearSetlistBtn = document.getElementById('clearSetlistBtn') as HTMLButtonElement;
const setTitleInput = document.getElementById('setTitleInput') as HTMLInputElement;
const exportSoundcloudLink = document.getElementById('exportSoundcloudLink') as HTMLAnchorElement;
const dbList = document.getElementById('dbList') as HTMLElement;
const debugCount = document.getElementById('debugCount') as HTMLElement;
const debugFilter = document.getElementById('debugFilter') as HTMLInputElement;
const debugTable = document.getElementById('debugTable') as HTMLElement;

// Control elements
const themePicker = document.getElementById('themePicker') as HTMLElement;
const layoutSelect = document.getElementById('layoutSelect') as HTMLSelectElement;
const showcaseDurationSlider = document.getElementById('showcaseDurationSlider') as HTMLInputElement;
const showcaseDurationVal = document.getElementById('showcaseDurationVal') as HTMLElement;
const alignSelect = document.getElementById('alignSelect') as HTMLSelectElement;
const scaleSlider = document.getElementById('scaleSlider') as HTMLInputElement;
const scaleVal = document.getElementById('scaleVal') as HTMLElement;
const opacitySlider = document.getElementById('opacitySlider') as HTMLInputElement;
const opacityVal = document.getElementById('opacityVal') as HTMLElement;

const chkShowBpm = document.getElementById('chkShowBpm') as HTMLInputElement;
const chkShowKey = document.getElementById('chkShowKey') as HTMLInputElement;
const chkShowGenre = document.getElementById('chkShowGenre') as HTMLInputElement;
const chkShowProgress = document.getElementById('chkShowProgress') as HTMLInputElement;
const chkShowDeck = document.getElementById('chkShowDeck') as HTMLInputElement;
const chkShowHistory = document.getElementById('chkShowHistory') as HTMLInputElement;
const chkBeatPulse = document.getElementById('chkBeatPulse') as HTMLInputElement;
const chkAutoHide = document.getElementById('chkAutoHide') as HTMLInputElement;

const thresholdSlider = document.getElementById('thresholdSlider') as HTMLInputElement;
const thresholdVal = document.getElementById('thresholdVal') as HTMLElement;
const switchDelaySlider = document.getElementById('switchDelaySlider') as HTMLInputElement;
const switchDelayVal = document.getElementById('switchDelayVal') as HTMLElement;
const hideDelaySlider = document.getElementById('hideDelaySlider') as HTMLInputElement;
const hideDelayVal = document.getElementById('hideDelayVal') as HTMLElement;
const multiDeckSelect = document.getElementById('multiDeckSelect') as HTMLSelectElement;
const chkRequirePlaying = document.getElementById('chkRequirePlaying') as HTMLInputElement;
const chkCrossfader = document.getElementById('chkCrossfader') as HTMLInputElement;
const chkOnlineFallback = document.getElementById('chkOnlineFallback') as HTMLInputElement;

const overlayUrl = `${window.location.origin}/overlay`;
obsUrlText.textContent = overlayUrl;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const wsClient = new OverlayWsClient((msg) => {
  switch (msg.type) {
    case 'snapshot':
      config = msg.data.config;
      connection = msg.data.connection;
      decks = msg.data.decks;
      nowPlaying = msg.data.nowPlaying;
      setlist = msg.data.setlist;
      renderAll();
      break;
    case 'config':
      config = msg.data;
      renderConfig();
      renderDecks();
      break;
    case 'connection':
      connection = msg.data;
      renderConnection();
      break;
    case 'decks':
      decks = msg.data;
      renderDecks();
      break;
    case 'nowPlaying':
      nowPlaying = msg.data;
      renderDecks();
      break;
    case 'setlist':
      setlist = msg.data;
      renderSetlist();
      break;
    case 'debug':
      debugEntries = msg.data;
      renderDebug();
      break;
  }
});

function patchConfig(patch: Partial<AppConfig>): void {
  wsClient.send({ type: 'updateConfig', patch });
}

function renderAll(): void {
  renderConfig();
  renderConnection();
  renderDecks();
  renderSetlist();
  renderDebug();
}

function renderConfig(): void {
  if (!config) return;

  modeLiveBtn.classList.toggle('active', !config.simulatorEnabled);
  modeSimBtn.classList.toggle('active', config.simulatorEnabled);
  demoBlendBtn.classList.toggle('hidden', !config.simulatorEnabled);
  crossfaderSlider.disabled = !config.simulatorEnabled;

  // Theme cards
  themePicker.querySelectorAll<HTMLButtonElement>('.theme-card').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.theme === config!.theme);
  });

  layoutSelect.value = config.layout;
  const sec = Math.round(config.showcaseDurationMs / 1000);
  showcaseDurationSlider.value = String(sec);
  showcaseDurationVal.textContent = `${sec}s`;

  alignSelect.value = config.align;
  const scalePct = Math.round(config.scale * 100);
  scaleSlider.value = String(scalePct);
  scaleVal.textContent = `${scalePct}%`;

  const opacityPct = Math.round((config.opacity ?? 0.8) * 100);
  opacitySlider.value = String(opacityPct);
  opacityVal.textContent = `${opacityPct}%`;

  chkShowBpm.checked = config.showBpm;
  chkShowKey.checked = config.showKey;
  chkShowGenre.checked = config.showGenre;
  chkShowProgress.checked = config.showProgress;
  chkShowDeck.checked = config.showDeckBadge;
  chkShowHistory.checked = config.showHistory;
  chkBeatPulse.checked = config.beatPulse;
  chkAutoHide.checked = config.autoHideWhenIdle;

  const threshPct = Math.round(config.faderThreshold * 100);
  thresholdSlider.value = String(threshPct);
  thresholdVal.textContent = `${threshPct}%`;
  thresholdReadoutInline.textContent = `${threshPct}%`;

  switchDelaySlider.value = String(config.switchDelayMs);
  switchDelayVal.textContent = `${(config.switchDelayMs / 1000).toFixed(2).replace(/\.00$/, '.0')}s`;

  hideDelaySlider.value = String(config.hideDelayMs);
  hideDelayVal.textContent = `${(config.hideDelayMs / 1000).toFixed(1)}s`;

  multiDeckSelect.value = config.multiDeckRule;
  chkRequirePlaying.checked = config.requirePlaying;
  chkCrossfader.checked = config.respectCrossfader;
  chkOnlineFallback.checked = config.onlineMetadataFallback;
}

function renderConnection(): void {
  if (!connection) return;

  connPill.classList.remove('connected', 'simulator', 'searching');
  if (connection.mode === 'simulator') {
    connPill.classList.add('simulator');
    connText.textContent = 'Virtual Prime 4+ Simulator Active';
  } else if (connection.connected) {
    connPill.classList.add('connected');
    connText.textContent = `Connected: ${connection.deviceName || 'Prime 4+'} (${connection.deviceIp || 'LAN'})`;
  } else {
    connPill.classList.add('searching');
    connText.textContent = 'Listening for Prime 4+ on UDP 51337…';
  }

  const xfPct = Math.round(connection.crossfader * 100);
  crossfaderSlider.value = String(xfPct);
  crossfaderVal.textContent = `${xfPct}%`;

  // Databases
  if (!connection.databases.length) {
    dbList.innerHTML = `<div class="empty-state-sm">No Engine DJ databases downloaded yet.</div>`;
  } else {
    dbList.innerHTML = connection.databases
      .map((db) => {
        const right =
          db.status === 'ready'
            ? `<span class="tag tag-onair">READY${db.trackCount ? ` • ${db.trackCount} tracks` : ''}</span>`
            : `<span class="tag tag-play">${db.percent}%</span>`;
        return `<div class="db-row"><span>${escapeHtml(db.source)}</span>${right}</div>`;
      })
      .join('');
  }
}

function renderDecks(): void {
  const threshPct = Math.round((config?.faderThreshold ?? 0.8) * 100);
  const sim = Boolean(config?.simulatorEnabled);

  decksGrid.innerHTML = decks
    .map((d) => {
      const isOnAir = Boolean(nowPlaying?.visible && nowPlaying.deck === d.deck);
      const effPct = Math.round((d.effectiveVolume ?? d.fader) * 100);
      const above = (d.effectiveVolume ?? d.fader) >= (config?.faderThreshold ?? 0.8);
      const t = d.track;
      const metaLine = t
        ? [t.label, t.year, t.bpm ? `${t.bpm.toFixed(1)} BPM` : '', t.key]
            .filter(Boolean)
            .join(' • ')
        : 'Empty Deck';

      const sourceBadge = t ? `<span class="tag">${escapeHtml(t.metadataSource)}</span>` : '';

      const presetOpts = presets
        .map(
          (p, i) =>
            `<option value="${i}" ${t?.trackId === p.id ? 'selected' : ''}>${escapeHtml(p.artist)} — ${escapeHtml(p.title)}</option>`
        )
        .join('');

      const simControls = sim
        ? `
          <div class="sim-controls">
            <div class="sim-row">
              <button class="btn btn-sm ${d.playing ? 'btn-accent' : ''}" data-sim-play="${d.deck}" type="button">
                ${d.playing ? '⏸ Pause' : '▶ Play'}
              </button>
              <button class="btn btn-sm ${d.master ? 'btn-accent' : ''}" data-sim-master="${d.deck}" type="button">
                Master
              </button>
              <select class="input-select" data-sim-assign="${d.deck}" style="max-width:84px">
                <option value="THRU" ${!d.channelAssignment || d.channelAssignment === 'THRU' ? 'selected' : ''}>THRU</option>
                <option value="A" ${d.channelAssignment === 'A' ? 'selected' : ''}>XF A</option>
                <option value="B" ${d.channelAssignment === 'B' ? 'selected' : ''}>XF B</option>
              </select>
            </div>
            <input type="range" min="0" max="100" value="${Math.round(d.fader * 100)}" data-sim-fader="${d.deck}" />
            <div class="sim-row">
              <select class="input-select" data-sim-preset="${d.deck}">
                ${presetOpts}
              </select>
            </div>
          </div>
        `
        : '';

      return `
        <article class="deck-card ${isOnAir ? 'on-air' : ''}">
          <div class="deck-top">
            <div class="deck-title-row">
              <span class="deck-num">DECK ${d.deck}</span>
              ${isOnAir ? '<span class="tag tag-onair">ON AIR</span>' : ''}
              ${d.playing ? '<span class="tag tag-play">PLAYING</span>' : ''}
              ${d.master ? '<span class="tag tag-master">MASTER</span>' : ''}
            </div>
            ${sourceBadge}
          </div>

          <div class="deck-track-row">
            ${
              t?.artworkUrl
                ? `<img class="deck-thumb" src="${escapeHtml(t.artworkUrl)}" alt="" />`
                : `<div class="deck-thumb"></div>`
            }
            <div class="deck-meta">
              <div class="deck-song">${escapeHtml(t?.title || 'No Track Loaded')}</div>
              <div class="deck-artist">${escapeHtml(t?.artist || '—')}</div>
              <div class="deck-submeta">${escapeHtml(metaLine)}</div>
            </div>
          </div>

          <div class="fader-meter-wrap">
            <div class="fader-meter-head">
              <span>Channel Fader${d.channelAssignment && d.channelAssignment !== 'THRU' ? ` (XF ${d.channelAssignment})` : ''}</span>
              <code>${effPct}%</code>
            </div>
            <div class="fader-track">
              <div class="fader-fill ${above ? 'above' : ''}" style="width:${effPct}%"></div>
              <div class="fader-threshold-pin" style="left:${threshPct}%" title="Trigger threshold: ${threshPct}%"></div>
            </div>
          </div>

          ${simControls}
        </article>
      `;
    })
    .join('');

  // Bind simulator deck interactions
  if (sim) {
    decksGrid.querySelectorAll<HTMLButtonElement>('[data-sim-play]').forEach((btn) => {
      btn.addEventListener('click', () => {
        wsClient.send({
          type: 'simAction',
          action: { kind: 'togglePlay', deck: Number(btn.dataset.simPlay) as DeckNumber },
        });
      });
    });

    decksGrid.querySelectorAll<HTMLButtonElement>('[data-sim-master]').forEach((btn) => {
      btn.addEventListener('click', () => {
        wsClient.send({
          type: 'simAction',
          action: { kind: 'setMaster', deck: Number(btn.dataset.simMaster) as DeckNumber },
        });
      });
    });

    decksGrid.querySelectorAll<HTMLInputElement>('[data-sim-fader]').forEach((slider) => {
      slider.addEventListener('input', () => {
        wsClient.send({
          type: 'simAction',
          action: {
            kind: 'setFader',
            deck: Number(slider.dataset.simFader) as DeckNumber,
            value: Number(slider.value) / 100,
          },
        });
      });
    });

    decksGrid.querySelectorAll<HTMLSelectElement>('[data-sim-preset]').forEach((sel) => {
      sel.addEventListener('change', () => {
        wsClient.send({
          type: 'simAction',
          action: {
            kind: 'loadTrack',
            deck: Number(sel.dataset.simPreset) as DeckNumber,
            presetIndex: Number(sel.value),
          },
        });
      });
    });

    decksGrid.querySelectorAll<HTMLSelectElement>('[data-sim-assign]').forEach((sel) => {
      sel.addEventListener('change', () => {
        wsClient.send({
          type: 'simAction',
          action: {
            kind: 'setAssignment',
            deck: Number(sel.dataset.simAssign) as DeckNumber,
            assignment: sel.value as ChannelAssignment,
          },
        });
      });
    });
  }
}

function renderSetlist(): void {
  setlistCountBadge.textContent = `${setlist.length} ${setlist.length === 1 ? 'track' : 'tracks'}`;
  if (!setlist.length) {
    setlistBody.innerHTML = `<div class="empty-state">No tracks broadcasted yet. Raise a playing deck above ${Math.round((config?.faderThreshold ?? 0.8) * 100)}% to log your setlist.</div>`;
    return;
  }

  setlistBody.innerHTML = setlist
    .slice()
    .reverse()
    .map((e) => {
      const meta = [e.label, e.year].filter(Boolean).join(' • ');
      return `
        <div class="setlist-row">
          <span class="setlist-time">${escapeHtml(e.elapsedFormatted)}</span>
          <span class="setlist-track"><strong>${escapeHtml(e.artist)}</strong> — ${escapeHtml(e.title)}</span>
          <span class="setlist-meta">${escapeHtml(meta || `Deck ${e.deck}`)}</span>
        </div>
      `;
    })
    .join('');
}

function renderDebug(): void {
  debugCount.textContent = String(debugEntries.length);
  const filter = debugFilter.value.trim().toLowerCase();
  const visible = filter
    ? debugEntries.filter((e) => e.path.toLowerCase().includes(filter) || e.value.toLowerCase().includes(filter))
    : debugEntries;

  debugTable.innerHTML = visible
    .slice(0, 80)
    .map(
      (e) => `
      <div class="debug-row">
        <span class="debug-path">${escapeHtml(e.path)}</span>
        <span class="debug-val">${escapeHtml(e.value)}</span>
      </div>
    `
    )
    .join('');
}

// Event Listeners
modeLiveBtn.addEventListener('click', () => patchConfig({ simulatorEnabled: false }));
modeSimBtn.addEventListener('click', () => patchConfig({ simulatorEnabled: true }));

retriggerBtn.addEventListener('click', () => {
  wsClient.send({ type: 'retriggerShowcase' });
});

demoBlendBtn.addEventListener('click', () => {
  wsClient.send({ type: 'simAction', action: { kind: 'runDemoTransition' } });
});

copyObsUrlBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(overlayUrl);
    copyObsUrlBtn.textContent = 'Copied!';
    window.setTimeout(() => {
      copyObsUrlBtn.textContent = 'Copy URL';
    }, 1500);
  } catch {
    copyObsUrlBtn.textContent = 'Copy failed';
  }
});

let confirmClearTimer: number | null = null;
let awaitingClearConfirm = false;

clearSetlistBtn.addEventListener('click', () => {
  if (!awaitingClearConfirm) {
    awaitingClearConfirm = true;
    clearSetlistBtn.textContent = 'Confirm Reset?';
    if (confirmClearTimer !== null) window.clearTimeout(confirmClearTimer);
    confirmClearTimer = window.setTimeout(() => {
      awaitingClearConfirm = false;
      clearSetlistBtn.textContent = 'Clear / Reset Tracklist';
      confirmClearTimer = null;
    }, 4000);
    return;
  }

  if (confirmClearTimer !== null) {
    window.clearTimeout(confirmClearTimer);
    confirmClearTimer = null;
  }
  awaitingClearConfirm = false;
  wsClient.send({ type: 'clearSetlist' });
  setTitleInput.value = '';
  exportSoundcloudLink.href = '/api/setlist/export?format=soundcloud';
  clearSetlistBtn.textContent = 'Tracklist Reset!';
  window.setTimeout(() => {
    clearSetlistBtn.textContent = 'Clear / Reset Tracklist';
  }, 1600);
});

setTitleInput.addEventListener('input', () => {
  const title = setTitleInput.value.trim();
  exportSoundcloudLink.href = title
    ? `/api/setlist/export?format=soundcloud&title=${encodeURIComponent(title)}`
    : '/api/setlist/export?format=soundcloud';
});

crossfaderSlider.addEventListener('input', () => {
  wsClient.send({
    type: 'simAction',
    action: { kind: 'setCrossfader', value: Number(crossfaderSlider.value) / 100 },
  });
});

themePicker.querySelectorAll<HTMLButtonElement>('.theme-card').forEach((btn) => {
  btn.addEventListener('click', () => {
    const theme = btn.dataset.theme as OverlayTheme;
    patchConfig({ theme });
  });
});

layoutSelect.addEventListener('change', () => {
  patchConfig({ layout: layoutSelect.value as OverlayLayout });
});

showcaseDurationSlider.addEventListener('input', () => {
  const sec = Number(showcaseDurationSlider.value);
  showcaseDurationVal.textContent = `${sec}s`;
  patchConfig({ showcaseDurationMs: sec * 1000 });
});

alignSelect.addEventListener('change', () => {
  patchConfig({ align: alignSelect.value as OverlayAlign });
});

scaleSlider.addEventListener('input', () => {
  const pct = Number(scaleSlider.value);
  scaleVal.textContent = `${pct}%`;
  patchConfig({ scale: pct / 100 });
});

opacitySlider.addEventListener('input', () => {
  const pct = Number(opacitySlider.value);
  opacityVal.textContent = `${pct}%`;
  patchConfig({ opacity: pct / 100 });
});

chkShowBpm.addEventListener('change', () => patchConfig({ showBpm: chkShowBpm.checked }));
chkShowKey.addEventListener('change', () => patchConfig({ showKey: chkShowKey.checked }));
chkShowGenre.addEventListener('change', () => patchConfig({ showGenre: chkShowGenre.checked }));
chkShowProgress.addEventListener('change', () => patchConfig({ showProgress: chkShowProgress.checked }));
chkShowDeck.addEventListener('change', () => patchConfig({ showDeckBadge: chkShowDeck.checked }));
chkShowHistory.addEventListener('change', () => patchConfig({ showHistory: chkShowHistory.checked }));
chkBeatPulse.addEventListener('change', () => patchConfig({ beatPulse: chkBeatPulse.checked }));
chkAutoHide.addEventListener('change', () => patchConfig({ autoHideWhenIdle: chkAutoHide.checked }));

thresholdSlider.addEventListener('input', () => {
  const pct = Number(thresholdSlider.value);
  thresholdVal.textContent = `${pct}%`;
  thresholdReadoutInline.textContent = `${pct}%`;
  patchConfig({ faderThreshold: pct / 100 });
});

switchDelaySlider.addEventListener('input', () => {
  const ms = Number(switchDelaySlider.value);
  switchDelayVal.textContent = `${(ms / 1000).toFixed(2).replace(/\.00$/, '.0')}s`;
  patchConfig({ switchDelayMs: ms });
});

hideDelaySlider.addEventListener('input', () => {
  const ms = Number(hideDelaySlider.value);
  hideDelayVal.textContent = `${(ms / 1000).toFixed(1)}s`;
  patchConfig({ hideDelayMs: ms });
});

multiDeckSelect.addEventListener('change', () => {
  patchConfig({ multiDeckRule: multiDeckSelect.value as MultiDeckRule });
});

chkRequirePlaying.addEventListener('change', () => patchConfig({ requirePlaying: chkRequirePlaying.checked }));
chkCrossfader.addEventListener('change', () => patchConfig({ respectCrossfader: chkCrossfader.checked }));
chkOnlineFallback.addEventListener('change', () =>
  patchConfig({ onlineMetadataFallback: chkOnlineFallback.checked })
);

debugFilter.addEventListener('input', renderDebug);

// Fetch simulator presets and connect WebSocket
fetch('/api/presets')
  .then((r) => r.json())
  .then((data: PresetOption[]) => {
    presets = data;
    renderDecks();
  })
  .catch(() => {})
  .finally(() => {
    wsClient.connect();
  });
