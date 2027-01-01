export interface ExtractedColors {
  accentRgb: string;
  secondaryRgb: string;
}

const DEFAULT_COLORS: ExtractedColors = {
  accentRgb: '56, 189, 248',
  secondaryRgb: '168, 85, 247',
};

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

/**
 * Extracts vibrant primary and secondary RGB accents from a loaded cover art <img>.
 * Boosts lightness/saturation slightly so dark album covers still produce glowing accents.
 */
export function extractColorsFromImage(img: HTMLImageElement): ExtractedColors {
  try {
    const canvas = document.createElement('canvas');
    const size = 28;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return DEFAULT_COLORS;

    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    interface Bucket {
      r: number;
      g: number;
      b: number;
      score: number;
      hue: number;
    }

    const buckets = new Map<number, Bucket>();

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);
      // Skip near-black and near-white pixels
      if (l < 0.12 || l > 0.92) continue;

      const hueBin = Math.floor(h * 18);
      const weight = (s * 1.6 + 0.15) * (1 - Math.abs(l - 0.52));
      const prev = buckets.get(hueBin);
      if (prev) {
        prev.r += r * weight;
        prev.g += g * weight;
        prev.b += b * weight;
        prev.score += weight;
      } else {
        buckets.set(hueBin, { r: r * weight, g: g * weight, b: b * weight, score: weight, hue: h });
      }
    }

    const ranked = Array.from(buckets.values()).sort((a, b) => b.score - a.score);
    if (ranked.length === 0) return DEFAULT_COLORS;

    const toVibrantRgb = (b: Bucket): string => {
      const avgR = b.r / b.score;
      const avgG = b.g / b.score;
      const avgB = b.b / b.score;
      const [h, s, l] = rgbToHsl(avgR, avgG, avgB);
      const boostedS = Math.min(0.95, Math.max(0.55, s * 1.15));
      const boostedL = Math.min(0.68, Math.max(0.48, l));
      const [vr, vg, vb] = hslToRgb(h, boostedS, boostedL);
      return `${vr}, ${vg}, ${vb}`;
    };

    const primary = ranked[0];
    const secondary =
      ranked.find((b) => {
        const diff = Math.abs(b.hue - primary.hue);
        return Math.min(diff, 1 - diff) > 0.14;
      }) || ranked[1] || primary;

    return {
      accentRgb: toVibrantRgb(primary),
      secondaryRgb: toVibrantRgb(secondary),
    };
  } catch {
    return DEFAULT_COLORS;
  }
}
