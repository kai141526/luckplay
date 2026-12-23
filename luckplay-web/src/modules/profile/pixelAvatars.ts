export interface PixelAvatarPreset {
  id: string;
  label: string;
  bg: string;
  fg: string;
  accent: string;
}

const PALETTES: Array<[string, string, string, string, string]> = [
  ['px-01', 'Pikachu Gold', '#1e1b4b', '#facc15', '#ef4444'],
  ['px-02', 'Charizard Flame', '#2c0a0a', '#fb923c', '#fde047'],
  ['px-03', 'Blastoise Hydro', '#0c243c', '#38bdf8', '#e0f2fe'],
  ['px-04', 'Venusaur Leaf', '#052e16', '#4ade80', '#f472b6'],
  ['px-05', 'Gengar Shadow', '#1e1035', '#a855f7', '#ef4444'],
  ['px-06', 'Dragonite Sky', '#2e1a05', '#f59e0b', '#34d399'],
  ['px-07', 'Mewtwo Nova', '#1f102e', '#e879f9', '#f8fafc'],
  ['px-08', 'Eevee Velvet', '#2a180d', '#d97706', '#fef3c7'],
  ['px-09', 'Umbreon Moon', '#0f172a', '#fbbf24', '#38bdf8'],
  ['px-10', 'Rayquaza Jade', '#062c1e', '#10b981', '#facc15'],
  ['px-11', 'Straw Hat Red', '#2c0b0e', '#f43f5e', '#fde047'],
  ['px-12', 'Zoro Emerald', '#052e1e', '#22c55e', '#e2e8f0'],
  ['px-13', 'Nami Citrus', '#2b1404', '#fb923c', '#38bdf8'],
  ['px-14', 'Law Indigo', '#111827', '#6366f1', '#fbbf24'],
  ['px-15', 'Shanks Crimson', '#2b0909', '#dc2626', '#f8fafc'],
  ['px-16', 'Gear Five Cloud', '#1e293b', '#f8fafc', '#c084fc'],
  ['px-17', 'PSA Gem Mint', '#0f172a', '#e2e8f0', '#ef4444'],
  ['px-18', 'BGS Black Label', '#09090b', '#facc15', '#a1a1aa'],
  ['px-19', 'CGC Pristine', '#082f49', '#22d3ee', '#facc15'],
  ['px-20', 'Crown Vault', '#1c1917', '#d4af37', '#fef08a'],
];

export const PIXEL_AVATAR_PRESETS: PixelAvatarPreset[] = PALETTES.map(([id, label, bg, fg, accent]) => ({
  id,
  label,
  bg,
  fg,
  accent,
}));

export function renderPixelAvatarDataURI(presetId: string): string {
  const idx = Math.max(0, PIXEL_AVATAR_PRESETS.findIndex((p) => p.id === presetId));
  const p = PIXEL_AVATAR_PRESETS[idx] ?? PIXEL_AVATAR_PRESETS[0];
  // Symmetric 5x5 pixel sprite seeded deterministically by preset index
  const seed = (idx + 1) * 2654435761;
  const rects: string[] = [`<rect width="8" height="8" rx="1.5" fill="${p.bg}"/>`];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      const bit = (seed >> ((y * 3 + x) % 28)) & 1;
      const isEye = y === 2 && x === 1;
      if (bit === 1 || isEye) {
        const fill = isEye ? p.accent : p.fg;
        const rx1 = x + 1.5;
        const rx2 = 5.5 - x;
        const ry = y + 1.5;
        rects.push(`<rect x="${rx1}" y="${ry}" width="1" height="1" fill="${fill}"/>`);
        if (rx2 !== rx1) {
          rects.push(`<rect x="${rx2}" y="${ry}" width="1" height="1" fill="${fill}"/>`);
        }
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">${rects.join('')}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
