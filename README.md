# Prime On Deck Overlay — OBS Broadcast Suite for Denon DJ Prime 4+

A state-of-the-art, real-time OBS Browser Source overlay and control dashboard for **Twitch DJ streaming** on a **Denon DJ Prime 4+** over StageLinQ.

## Features

- **Direct StageLinQ Integration (Prime 4+):** Connects directly over LAN (UDP 51337 + TCP services) with automatic reconnection.
- **3-Tier Metadata & Cover Art Waterfall:**
  1. **Instant StateMap** — Artist, Title, BPM, Musical Key, Genre, Track Length.
  2. **Engine DJ `m.db` SQLite Download (FileTransfer)** — Exact **Record Label**, **Release Year**, and embedded **AlbumArt** straight from your Prime 4+ drives.
  3. **Partial Audio Header Tag Read** — Reads only header bytes over StageLinQ `FileTransfer` if `m.db` hasn't finished downloading.
  4. **Cached Online Fallback** — iTunes Search + MusicBrainz + Cover Art Archive for streaming tracks (TIDAL, Beatport, Beatsource, SoundCloud, Apple Music) or untagged files.
- **Smart `>80%` Fader On-Air Engine:**
  - Tracks both `/Mixer/CH1–4faderPosition` and `/Engine/Deck1–4/ExternalMixerVolume` plus crossfader assignments (`A` / `B` / `THRU`).
  - Built-in debounce (`1.5s` default) and release hysteresis (`65%`) prevent fader-tease flicker.
- **5 Broadcast Themes + Showcase → Compact Choreography:**
  - **Modern Glassmorphism** (`glass`) — dynamic ambient glow sampled from cover art.
  - **Broadcast Minimal** (`minimal`) — razor-sharp editorial lower-third bar.
  - **Vinyl Club Showcase** (`vinyl`) — spinning 12" vinyl peeking out from the sleeve with subtle beat-synced glow.
  - **Cyber Circuit HUD** (`cyber`) — futuristic chamfered hacker terminal with animated PCB circuit traces, scanlines, corner reticles, and glitch track-swap transitions.
  - **Retro Clear Cassette** (`cassette`) — translucent clear cassette shell (Maxell UR-90 style) with twin spinning 6-tooth sprocket reels whose magnetic tape pack thickness and rotation speed react in real time to song progress.
  - Pops in as a large showcase card on track change, then smoothly shrinks into a compact bar after a configurable duration (`10s` default).
- **Optional Toggleable Pills (OFF by default):** BPM, Musical Key, Progress Bar, and Deck Badge.
- **Live Control Dashboard + Built-in Virtual Prime 4+ Simulator:** Test transitions and calibrate thresholds without powering on your controller.
- **Automatic Session Setlist Export:** Continuously writes timestamped **Mixcloud**, **YouTube**, **SoundCloud**, `.txt`, `.json`, and `.csv` tracklists to `setlists/` and lets you download any format from the Dashboard.

---

## Windows Installer & Standalone EXE

To build the self-contained Windows `.exe` (no Node.js required on target PCs) and the **Windows Setup Installer** (`PrimeOnDeckOverlay-Setup-1.0.0.exe` with Desktop/Start Menu shortcuts, Uninstaller, and automatic StageLinQ Windows Firewall rules):

```powershell
# Standalone portable EXE -> dist/release/PrimeOnDeckOverlay.exe
npm.cmd run build:exe

# Full Windows Setup Installer -> dist/release/PrimeOnDeckOverlay-Setup-1.0.0.exe
# (Requires Inno Setup 6: winget install -e --id JRSoftware.InnoSetup)
npm.cmd run build:installer
```

When running the packaged `.exe`, user settings, cover art cache, and exported setlists are automatically saved in `Documents\Prime On Deck Overlay\` (so it runs cleanly from `Program Files` without admin prompts), and the Control Dashboard opens automatically in your browser.

---

## Quick Start (From Source)

```powershell
cd "g:\My Codes\StageLinq\prime-overlay"
npm.cmd run build
npm.cmd start
```

Or launch immediately in **Virtual Simulator Mode** (to preview without the Prime 4+ connected):

```powershell
node dist/server/server/index.js --sim
```

### URLs

- **OBS Browser Source:** `http://localhost:8090/overlay`
- **Live Control Dashboard:** `http://localhost:8090/dashboard`

### OBS Setup

1. Add a **Browser** source in OBS Studio.
2. Set URL to `http://localhost:8090/overlay` (or override per-scene, e.g. `http://localhost:8090/overlay?theme=vinyl&align=bottom-right&scale=1.1`).
3. Set Width to `1920`, Height to `1080` (transparent background — no Custom CSS needed).
4. Open `http://localhost:8090/dashboard` on your second monitor or phone to switch themes, adjust the fader threshold, or download your setlist.

### Windows Network Setup for Denon Prime 4+

1. Connect your PC and **Denon Prime 4+** to the same LAN/router (or direct Ethernet cable).
2. Set the Windows Ethernet network profile to **Private**.
3. Allow `Node.js` through Windows Defender Firewall for **Private networks** (StageLinQ uses UDP port `51337` for discovery plus ephemeral TCP ports).
