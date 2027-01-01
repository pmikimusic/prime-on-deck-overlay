import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { AppConfig, DEFAULT_CONFIG, THEME_DEFAULT_OPACITY } from '../shared/types';

export class ConfigStore extends EventEmitter {
  private configPath: string;
  private config: AppConfig;

  constructor(baseDir: string) {
    super();
    this.configPath = path.join(baseDir, 'config.json');
    this.config = this.load();
  }

  private load(): AppConfig {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<AppConfig>;
        return this.sanitize({ ...DEFAULT_CONFIG, ...parsed });
      }
    } catch (err) {
      console.warn('[Config] Failed to load config.json, using defaults:', err);
    }
    return { ...DEFAULT_CONFIG };
  }

  private sanitize(cfg: AppConfig): AppConfig {
    const faderThreshold = Math.max(0.05, Math.min(1, Number(cfg.faderThreshold) || 0.8));
    const maxRelease = Math.max(0, faderThreshold - 0.02);
    const faderReleaseThreshold = Math.max(
      0,
      Math.min(maxRelease, Number(cfg.faderReleaseThreshold ?? faderThreshold - 0.15))
    );

    return {
      ...DEFAULT_CONFIG,
      ...cfg,
      faderThreshold,
      faderReleaseThreshold,
      switchDelayMs: Math.max(0, Math.min(15000, Math.round(Number(cfg.switchDelayMs) || 0))),
      hideDelayMs: Math.max(0, Math.min(60000, Math.round(Number(cfg.hideDelayMs) || 0))),
      showcaseDurationMs: Math.max(2000, Math.min(60000, Math.round(Number(cfg.showcaseDurationMs) || 10000))),
      scale: Math.max(0.5, Math.min(2.0, Number(cfg.scale) || 1.0)),
      opacity: Math.max(
        0,
        Math.min(
          1.0,
          cfg.opacity !== undefined && Number.isFinite(Number(cfg.opacity))
            ? Number(cfg.opacity)
            : (THEME_DEFAULT_OPACITY[cfg.theme] ?? 0.8)
        )
      ),
    };
  }

  get(): AppConfig {
    return { ...this.config };
  }

  update(patch: Partial<AppConfig>): AppConfig {
    const merged: AppConfig = { ...this.config, ...patch };
    // Keep release hysteresis automatically below threshold if only threshold was moved
    if (patch.faderThreshold !== undefined && patch.faderReleaseThreshold === undefined) {
      merged.faderReleaseThreshold = Math.max(0, Number((patch.faderThreshold - 0.15).toFixed(2)));
    }
    // When switching themes without an explicit opacity override, restore that theme's original opacity
    if (patch.theme !== undefined && patch.theme !== this.config.theme && patch.opacity === undefined) {
      merged.opacity = THEME_DEFAULT_OPACITY[patch.theme] ?? 0.8;
    }
    this.config = this.sanitize(merged);
    this.save();
    this.emit('change', this.get());
    return this.get();
  }

  private save(): void {
    try {
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[Config] Failed to save config.json:', err);
    }
  }
}
