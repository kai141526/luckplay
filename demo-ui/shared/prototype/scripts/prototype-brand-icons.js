// V11.0 AUTHENTIC LOCAL OFFICIAL VECTOR BRAND ASSETS (100% Offline CSP Safe · 24pay MYR Channels & Banks/eWallets)
window.PV_BRAND_ICONS = (function () {
  'use strict';

  function imgTag(src, size, alt) {
    const s = Number(size) || 40;
    return `<img class="brand-logo-svg" src="${src}" width="${s}" height="${s}" alt="${alt || ''}" decoding="async" style="width:${s}px;height:${s}px;display:block;object-fit:contain;border-radius:${Math.round(s * 0.25)}px">`;
  }

  function svgBadge(sz, bg, inner, stroke) {
    const s = Number(sz) || 28;
    const rim = stroke ? ` stroke="${stroke}" stroke-width="1"` : '';
    return `<svg class="brand-logo-svg" width="${s}" height="${s}" viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect x="0.5" y="0.5" width="39" height="39" rx="9.5" fill="${bg}"${rim}/>${inner}</svg>`;
  }

  const CHANNEL_SVGS = {
    qrscan: ['#ED2E67',
      '<path d="M9 14V11a2 2 0 0 1 2-2h3M26 9h3a2 2 0 0 1 2 2v3M31 26v3a2 2 0 0 1-2 2h-3M14 31h-3a2 2 0 0 1-2-2v-3" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round"/>'
      + '<rect x="13" y="13" width="6" height="6" rx="1.2" fill="#FFFFFF"/><rect x="21" y="13" width="6" height="6" rx="1.2" fill="#FFFFFF"/>'
      + '<rect x="13" y="21" width="6" height="6" rx="1.2" fill="#FFFFFF"/><rect x="21" y="21" width="2.6" height="2.6" rx="0.6" fill="#FFFFFF"/><rect x="24.4" y="24.4" width="2.6" height="2.6" rx="0.6" fill="#FFFFFF"/>'
      + '<rect x="14.7" y="14.7" width="2.6" height="2.6" fill="#ED2E67"/><rect x="22.7" y="14.7" width="2.6" height="2.6" fill="#ED2E67"/><rect x="14.7" y="22.7" width="2.6" height="2.6" fill="#ED2E67"/>'],
    fpxbank: ['#1D4ED8',
      '<path d="M20 9 9 15h22L20 9Z" fill="#FFFFFF"/><rect x="11.5" y="17.5" width="3" height="9.5" rx="0.8" fill="#FFFFFF"/>'
      + '<rect x="18.5" y="17.5" width="3" height="9.5" rx="0.8" fill="#FFFFFF"/><rect x="25.5" y="17.5" width="3" height="9.5" rx="0.8" fill="#FFFFFF"/>'
      + '<rect x="9" y="28.5" width="22" height="2.8" rx="1.2" fill="#93C5FD"/>']
  };

  const BANK_SVGS = [
    [['GRAB', 'grab'], '#00B14F', '<path d="M26.5 16.2A8 8 0 1 0 28 21h-7.8v-3h10.6c.1.7.2 1.4.2 2.2A11 11 0 1 1 20 9c3.4 0 6.5 1.5 8.5 4l-2 3.2Z" fill="#FFFFFF"/>'],
    [['RHB', 'rhb'], '#0067B1', '<path d="M10 26V14h6.8c2.6 0 4.2 1.4 4.2 3.7 0 1.7-.9 2.9-2.4 3.4L21.5 26h-3.3l-2.4-4.4H13V26h-3Zm3-7h3.3c1 0 1.6-.5 1.6-1.3s-.6-1.3-1.6-1.3H13V19Zm10.5 7V14h3v4.5h3.5V14h3v12h-3v-4.8h-3.5V26h-3Z" fill="#FFFFFF"/>'],
    [['HLB', 'hong leong', 'hlb'], '#002D72', '<rect x="0" y="31" width="40" height="9" rx="2" fill="#E31837"/><path d="M11 25V12h3.2v5h4.6v-5H22v13h-3.2v-5.2h-4.6V25H11Zm13 0V12h3.2v10.2H32V25h-8Z" fill="#FFFFFF"/>'],
    [['AM', 'AMBG', 'ambank'], '#D9232E', '<rect x="0" y="31" width="40" height="9" rx="2" fill="#FFCD00"/><path d="M10 25l4.8-13h3.4L23 25h-3.3l-.9-2.6h-4.6L13.3 25H10Zm5.1-5.2h2.8l-1.4-4.3-1.4 4.3ZM24 25V12h3.1l2.4 6.8L32 12h3v13h-2.8v-7.5L30.1 23h-1.8l-1.9-5.5V25H24Z" fill="#FFFFFF"/>'],
    [['BIMB', 'bank islam', 'islam'], '#9E1B32', '<path d="M23.5 11.2a9 9 0 1 0 0 17.6 7.4 7.4 0 1 1 0-17.6Z" fill="#FFFFFF"/><path d="M24.5 15.5 28 20l-3.5 4.5L21 20l3.5-4.5Z" fill="#FCD34D"/>'],
    [['ALLIANCE', 'ABMB', 'alliance'], '#003B73', '<path d="M20 10 10.5 29h4.1l2.1-4.6h6.6l2.1 4.6h4.1L20 10Zm0 6.8 2 4.4h-4l2-4.4Z" fill="#FFFFFF"/><rect x="11" y="31.5" width="18" height="2.6" rx="1.3" fill="#38BDF8"/>'],
    [['UOB', 'uob'], '#0033A0', '<rect x="9.5" y="11" width="3" height="18" rx="1" fill="#E4002B"/><rect x="14" y="11" width="3" height="18" rx="1" fill="#E4002B"/><rect x="18.5" y="11" width="3" height="18" rx="1" fill="#E4002B"/><rect x="23" y="11" width="3" height="18" rx="1" fill="#E4002B"/><rect x="27.5" y="11" width="3" height="18" rx="1" fill="#E4002B"/>'],
    [['GXBANK', 'gxbank'], '#111827', '<path d="M18.5 13.5a6.5 6.5 0 1 0 1 12.9v-5.2h-4.5v-2.6h7.2v9.2A9.3 9.3 0 1 1 18.5 10.8v2.7Z" fill="#A78BFA"/><path d="m23.5 13 6.5 14h-3.1l-6.5-14h3.1Zm6.5 0-6.5 14h-3.1l6.5-14H30Z" fill="#FFFFFF"/>', '#334155'],
    [['BOSTMYNB', 'boost'], '#EE2E24', '<path d="M22.5 9.5 13 21.5h6.5L17.5 30.5 27 18.5h-6.5l2-9Z" fill="#FFFFFF"/>'],
    [['BIGPAY', 'bigpay'], '#0066FF', '<rect x="11" y="12" width="18" height="4.5" rx="2.2" fill="#FFFFFF"/><rect x="11" y="18" width="14" height="4.5" rx="2.2" fill="#93C5FD"/><rect x="11" y="24" width="18" height="4.5" rx="2.2" fill="#FFFFFF"/>'],
    [['SHOPEE', 'shopee'], '#EE4D2D', '<path d="M15.5 15v-1.5a4.5 4.5 0 0 1 9 0V15h3.5l-1.2 14.5H13.2L12 15h3.5Zm2.4 0h4.2v-1.5a2.1 2.1 0 0 0-4.2 0V15Z" fill="#FFFFFF"/>'],
    [['AFFIN', 'affin'], '#00338D', '<path d="M11 26.5 17.5 13h3.2l6.5 13.5h-3.6l-1.3-3h-6.4l-1.3 3H11Zm5.9-5.8h4.4l-2.2-4.8-2.2 4.8Z" fill="#FFFFFF"/><rect x="11" y="29.5" width="18" height="2.8" rx="1.4" fill="#E11D48"/>'],
    [['HSBC', 'hsbc'], '#F8FAFC', '<path d="M13 13h14l-7 7-7-7Zm0 14h14l-7-7-7 7ZM8 20l5-7v14l-5-7Zm24 0-5-7v14l5-7Z" fill="#DB0011"/>', '#CBD5E1'],
    [['OCBC', 'ocbc'], '#E60012', '<path d="M13 24.5c2-6.5 6.5-11 13-13.5-1.5 5-2 9.5-1 13.5H13Zm-2 2.5h18l-2.5 3H13.5L11 27Z" fill="#FFFFFF"/>'],
    [['BSN', 'bsn'], '#00857D', '<path d="M20 10 11 14v6c0 5.2 3.8 9.2 9 10.6 5.2-1.4 9-5.4 9-10.6v-6l-9-4Z" stroke="#FFFFFF" stroke-width="2.4"/><circle cx="20" cy="20" r="3.4" fill="#FFFFFF"/>']
  ];

  function renderChannelLogo(id, size) {
    const s = Number(size) || 40;
    if (id === 'duitnow') return imgTag('./assets/brands/duitnow.svg', s, 'DuitNow');
    if (id === 'tng') return imgTag('./assets/brands/tng.svg', s, "Touch 'n Go eWallet");
    if (id === 'usdt') return imgTag('./assets/brands/usdt.svg', s, 'Tether USDT');
    const c = CHANNEL_SVGS[id];
    return c ? svgBadge(s, c[0], c[1]) : '';
  }

  function renderBankLogo(bankNameOrCode, size) {
    const s = Number(size) || 28, raw = String(bankNameOrCode || '').trim(), up = raw.toUpperCase(), low = raw.toLowerCase();
    if (up === 'MAY' || up === 'MBB' || low.indexOf('maybank') >= 0) return imgTag('./assets/brands/maybank.svg', s, 'Maybank');
    if (up === 'CIMB' || low.indexOf('cimb') >= 0) return imgTag('./assets/brands/cimb.svg', s, 'CIMB Bank');
    if (up === 'PBE' || up === 'PBB' || low.indexOf('public') >= 0) return imgTag('./assets/brands/publicbank.svg', s, 'Public Bank');
    if (up === 'TNGE' || up === 'TNG' || low.indexOf('touch') >= 0 || low.indexOf('tng') >= 0) return imgTag('./assets/brands/tng.svg', s, "Touch 'n Go eWallet");
    for (let i = 0; i < BANK_SVGS.length; i++) {
      const entry = BANK_SVGS[i], keys = entry[0];
      for (let j = 0; j < keys.length; j++) {
        const k = keys[j];
        if ((k === k.toUpperCase() && up === k) || (k !== k.toUpperCase() && low.indexOf(k) >= 0)) return svgBadge(s, entry[1], entry[2], entry[3]);
      }
    }
    return svgBadge(s, '#1E293B', '<path d="M11 16l9-5 9 5H11Zm2 3h3v7h-3v-7Zm5.5 0h3v7h-3v-7Zm5.5 0h3v7h-3v-7ZM10 28h20v2.5H10V28Z" fill="#FFFFFF"/>');
  }

  function renderUsdtLogo(size) { return imgTag('./assets/brands/usdt.svg', size || 28, 'Tether USDT'); }

  function renderLuckplayMark(size) {
    const s = Number(size) || 22;
    return `<svg width="${s}" height="${s}" viewBox="0 0 256 256" fill="none" aria-hidden="true" style="width:${s}px;height:${s}px;display:block;flex-shrink:0"><path fill="currentColor" d="M16 16 H80 V176 H176 L240 240 H16 Z"/><path fill="var(--brand-wing)" d="M112 16 H196 L240 60 V192 L176 128 V80 H112 Z"/></svg>`;
  }

  return { renderChannelLogo: renderChannelLogo, renderBankLogo: renderBankLogo, renderUsdtLogo: renderUsdtLogo, renderLuckplayMark: renderLuckplayMark };
})();
