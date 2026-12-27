// Engraved collector reverse SVG encoded as a data URI so every card (graded or raw)
// always has a high-craft collector card back for the 180-degree 3D flip ceremony,
// even when a SKU does not have a dedicated back_image_url uploaded.

let cachedBackUri: string | null = null;

function buildEngravedSvg(): string {
  const petals = Array.from(
    { length: 48 },
    (_, i) => `<use href="#lpcb-p" transform="rotate(${i * 7.5} 100 140)"/>`,
  ).join('');

  const corners = [
    [22, 26, 0],
    [178, 26, 90],
    [178, 254, 180],
    [22, 254, 270],
  ]
    .map(
      ([x, y, a]) =>
        `<g transform="translate(${x} ${y}) rotate(${a})" stroke="url(#lpcb-g)" fill="none"><path d="M-7 36V-10h43M-3 25Q0 0 30-4M2 8Q17 5 15 0Q10-5 2 8Z"/><path d="m0-8 4 8-4 9-4-9z" fill="url(#lpcb-g)"/></g>`,
    )
    .join('');

  const filigree = [32, 248]
    .map(
      (y, idx) =>
        `<g transform="translate(100 ${y})${idx ? ' scale(1 -1)' : ''}" stroke="url(#lpcb-g)" fill="none" stroke-width="1"><path d="M-42 0h26M16 0h26"/><path d="M-26 0c6-7 14-7 20 0M6 0c6-7 14-7 20 0" opacity=".82"/><path d="m0-6 6 6-6 6-6-6z" fill="url(#lpcb-g)"/><circle cx="-30" cy="0" r="1.5" fill="url(#lpcb-g)"/><circle cx="30" cy="0" r="1.5" fill="url(#lpcb-g)"/></g>`,
    )
    .join('');

  const rays = Array.from(
    { length: 8 },
    (_, i) =>
      `<path transform="rotate(${i * 45})" d="M0-42 3.8-15 0-10-3.8-15Z" fill="url(#${i % 2 ? 'lpcb-g' : 'lpcb-g2'})" stroke-width=".45"/>`,
  ).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 280"><defs><radialGradient id="lpcb-b"><stop stop-color="#3a66aa"/><stop offset=".55" stop-color="#142d63"/><stop offset="1" stop-color="#070d24"/></radialGradient><linearGradient id="lpcb-g" x2=".84" y2="1"><stop stop-color="#fff4be"/><stop offset=".24" stop-color="#bf8e45"/><stop offset=".48" stop-color="#fae196"/><stop offset=".68" stop-color="#96662d"/><stop offset="1" stop-color="#ffeaab"/></linearGradient><linearGradient id="lpcb-g2" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a5d8ff"/><stop offset=".5" stop-color="#fff6cf"/><stop offset="1" stop-color="#d49b4b"/></linearGradient><pattern id="lpcb-w" width="8" height="8" patternUnits="userSpaceOnUse"><path d="m0 4 4-3 4 3-4 3z" stroke="#84a5d6" opacity=".36" stroke-width=".5" fill="none"/></pattern><path id="lpcb-p" d="M100 45C155 116 54 154 100 235C148 155 49 122 100 45Z"/><clipPath id="lpcb-c"><rect x="11" y="12" width="178" height="256" rx="4"/></clipPath></defs><rect x="1" y="1" width="198" height="278" rx="9" fill="url(#lpcb-b)" stroke="url(#lpcb-g)" stroke-width="2"/><rect x="6" y="6" width="188" height="268" rx="6" fill="url(#lpcb-w)" stroke="url(#lpcb-g)" stroke-width=".8"/><rect x="11" y="11" width="178" height="258" rx="4" fill="none" stroke="url(#lpcb-g)" stroke-width="1.3"/><g clip-path="url(#lpcb-c)" fill="none" stroke-width=".5"><g stroke="#87a9e6" opacity=".74">${petals}</g><g transform="translate(100 140) scale(1.55) translate(-100 -140)" stroke="url(#lpcb-g)" opacity=".38">${petals}</g></g>${corners}${filigree}<g transform="translate(100 140)" stroke="url(#lpcb-g)"><circle r="56" fill="#091834" stroke-width="1.7"/><circle r="51.5" fill="none" stroke-dasharray="1.2 3.2"/><path d="m0-47 33 14 14 33-14 33-33 14-33-14-14-33 14-33z" fill="#070f21" stroke-width="1.5"/>${rays}<circle r="24" fill="#0d1e3e" stroke-width="1.1"/><circle r="19" fill="none" stroke-width=".55" opacity=".7"/><path d="M0-17 7-5 17 0 7 5 0 17-7 5-17 0-7-5Z" fill="url(#lpcb-g)" stroke-width=".6"/><path d="M0-11 4.2-3 11 0 4.2 3 0 11-4.2 3-11 0-4.2-3Z" fill="#0d1e3e" stroke-width=".5"/><path d="M0-6.5 2.4-2.4 6.5 0 2.4 2.4 0 6.5-2.4 2.4-6.5 0-2.4-2.4Z" fill="url(#lpcb-g2)" stroke="none"/></g></svg>`;
}

export function getCollectorCardBackUri(): string {
  if (!cachedBackUri) {
    cachedBackUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildEngravedSvg())}`;
  }
  return cachedBackUri;
}
