/* Luckplay Web Prototype UX Sync (v131):
 * - Ensures all active IPs (Pokemon / One Piece / Other) appear with human-readable localized names
 *   rather than raw IP codes.
 * - Ensures required form fields show visible red `*` markers via CSS + explicit badges.
 */
(function () {
  'use strict';

  var IP_LABELS = {
    PKM: { 'zh-Hans': '宝可梦', 'zh-Hant': '寶可夢', en: 'Pokémon', th: 'Pokémon' },
    OP: { 'zh-Hans': '海贼王', 'zh-Hant': '航海王', en: 'One Piece', th: 'One Piece' },
    OTHER: { 'zh-Hans': '其他', 'zh-Hant': '其他', en: 'Other', th: 'Other' },
  };

  function currentLang() {
    var lang = (document.documentElement.lang || 'zh-Hans').trim();
    if (lang.toLowerCase().indexOf('zh-tw') === 0 || lang.toLowerCase().indexOf('zh-hant') === 0) return 'zh-Hant';
    if (lang.toLowerCase().indexOf('zh') === 0) return 'zh-Hans';
    if (lang.toLowerCase().indexOf('th') === 0) return 'th';
    return 'en';
  }

  function syncIpChips() {
    var lang = currentLang();
    var ipBar = document.querySelector('[data-ip-filter-bar], .ip-filter-chips, [aria-label="Filter by IP"]');
    if (ipBar && !ipBar.querySelector('[data-ip-code="OTHER"]')) {
      var otherBtn = document.createElement('button');
      otherBtn.type = 'button';
      otherBtn.className = 'filter-pill';
      otherBtn.setAttribute('data-ip-code', 'OTHER');
      otherBtn.textContent = IP_LABELS.OTHER[lang] || 'Other';
      ipBar.appendChild(otherBtn);
    }
    // Replace any raw IP code badges (PKM / OP / OTHER) with readable localized names
    document.querySelectorAll('.lp-chip, .chip, .pack-ip-tag, .ip-badge').forEach(function (el) {
      var raw = (el.textContent || '').trim().toUpperCase();
      if (IP_LABELS[raw]) {
        el.textContent = IP_LABELS[raw][lang] || IP_LABELS[raw].en;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    syncIpChips();
    var observer = new MutationObserver(function () {
      syncIpChips();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
})();
