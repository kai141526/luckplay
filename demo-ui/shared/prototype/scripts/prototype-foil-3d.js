// 3D STUDIO COLLECTOR FOIL CATALOG V2 (5 Canonical PBR Bases · 20 Curated Series · 12 Printed Motifs · 4 Brand Styles · 5 Grail Finishes · 100 Covers)
window.PV_FOIL_3D = (function () {
  const STORAGE_KEY = 'pv_custom_foil_templates_v1';
  const ASSET_ROOT = './assets/foil-3d';

  const FAMILIES = [
    { id: '3d-pkm', name: '3D Studio · Pokémon', zh: '3D 典藏 · 宝可梦' },
    { id: '3d-op', name: '3D Studio · One Piece', zh: '3D 典藏 · 海贼王' }
  ];

  const BASES = [
    { id: 'base-01', name: 'Studio Classic Pillow', zhName: '典藏均衡充气枕', img: ASSET_ROOT + '/bases/base-01.webp' },
    { id: 'base-02', name: 'Diagonal Corner Tension', zhName: '对角张力折痕', img: ASSET_ROOT + '/bases/base-02.webp' },
    { id: 'base-04', name: 'Asymmetric Right Pinch', zhName: '右侧束腰折面', img: ASSET_ROOT + '/bases/base-04.webp' },
    { id: 'base-05', name: 'Gallery Taut Chrome', zhName: '艺廊紧绷镜铬', img: ASSET_ROOT + '/bases/base-05.webp' },
    { id: 'base-09', name: 'Shoulder Drapery Folds', zhName: '肩腰垂坠折纹', img: ASSET_ROOT + '/bases/base-09.webp' }
  ];

  const TIERS = [
    { id: 't1', name: 'Starter', zhName: '入门', finish: 'Satin Aluminum Graphic' },
    { id: 't2', name: 'Core', zhName: '标准', finish: 'Pearlescent Enamel Motif' },
    { id: 't3', name: 'Rare', zhName: '稀有', finish: 'Electroplated Chrome Trim' },
    { id: 't4', name: 'Epic', zhName: '史诗', finish: 'Obsidian Holo Octagonal Bezel' },
    { id: 't5', name: 'Grail', zhName: '殿堂', finish: 'Museum Precious-Metal Filigree' }
  ];

  const BRAND_STYLE_MAP = {
    C: 'courtyard_header',
    S: 'sticker_tilt_tl',
    M: 'crest_monogram',
    P: 'badge_pill_top'
  };

  const PKM_BADGES = ['POKÉMON · STARTER', 'POKÉMON · CORE', 'POKÉMON · RARE', 'POKÉMON · EPIC', 'POKÉMON · GRAIL'];
  const OP_BADGES = ['ONE PIECE · DAWN', 'ONE PIECE · CORE', 'ONE PIECE · RARE', 'ONE PIECE · YONKO', 'ONE PIECE · GRAIL'];

  // Compact tuple: [id, ip, name, zhName, inspiration, baseDigits(t1..t5), lightInkBits(t1..t5), bgMotif, brandStyleCodes(t1..t5), t5Finish]
  const SERIES_RAW = [
    // 10 Pokémon Curated Series
    ['pkm-kyoto', 'pkm', 'Kyoto Lacquer', '京都漆红', 'Urushi vermilion lacquer & Kanazawa gold leaf', '12495', '10001', 'kyoto_seigaiha_lacquer', 'SCMPM', 'rose_gold_haute'],
    ['pkm-monaco', 'pkm', 'Monaco Obsidian', '摩纳哥曜石', 'Grand Prix stealth obsidian & champagne bullion', '51924', '10000', 'grand_prix_chevron', 'PSCMP', 'obsidian_gold_sovereign'],
    ['pkm-glacier', 'pkm', 'Alpine Glacier', '阿尔卑斯冰川', 'Swiss glacial sapphire & frosted cryo-platinum', '25149', '10001', 'courtyard_prism_beams', 'CSCPM', 'platinum_prism_diamond'],
    ['pkm-ginza', 'pkm', 'Ginza Pearl', '银座真珠', 'Akoya mother-of-pearl porcelain & brushed platinum', '94512', '11001', 'art_deco_guilloche', 'MPCSM', 'imperial_24k_gold'],
    ['pkm-aegean', 'pkm', 'Aegean Ceramic', '爱琴海瓷青', 'Cycladic robin-egg glaze & Mediterranean cobalt', '49251', '11000', 'courtyard_prism_beams', 'SCPMC', 'royal_jewel_bullion'],
    ['pkm-sahara', 'pkm', 'Sahara Bullion', '撒哈拉金砖', 'Sovereign 24K hammered bullion & desert bronze', '19542', '11001', 'sunburst_cathedral', 'PCSMP', 'imperial_24k_gold'],
    ['pkm-shibuya', 'pkm', 'Shibuya Prism', '涩谷棱镜', 'Imperial amethyst chrome & cyber magenta prism', '24915', '10001', 'manga_halftone_impact', 'SSCPC', 'platinum_prism_diamond'],
    ['pkm-verona', 'pkm', 'Verona Emerald', '维罗纳翡翠', 'Italian malachite stone & gilded architectural bronze', '52194', '10001', 'art_deco_guilloche', 'MCSPM', 'rose_gold_haute'],
    ['pkm-lunar', 'pkm', 'Lunar Eclipse', '月蚀玄蓝', 'Celestial midnight sapphire & crescent champagne gold', '41259', '10000', 'celestial_eclipse', 'CMPSM', 'obsidian_gold_sovereign'],
    ['pkm-cherish', 'pkm', 'Imperial Ruby', '御玺绯钻', 'Pigeon-blood ruby enamel & rose-gold haute filigree', '95421', '10000', 'royal_heraldry_plaid', 'CSPMC', 'royal_jewel_bullion'],
    // 10 One Piece Curated Series
    ['op-strawhat', 'op', 'East Blue Dawn', '东海黎明', 'Sunlit oceanic cerulean & golden woven straw', '14259', '10001', 'nautical_atlas', 'SCPMC', 'imperial_24k_gold'],
    ['op-yonko', 'op', 'Yonko Sovereign', '四皇御冕', 'Imperial crimson-obsidian & sovereign 24K gold', '59142', '10000', 'royal_heraldry_plaid', 'PMCSM', 'obsidian_gold_sovereign'],
    ['op-devilfruit', 'op', 'Mythic Fruit', '恶魔果实', 'Royal amethyst-plum & iridescent mystic chrome', '21594', '10001', 'celestial_eclipse', 'SCMPC', 'rose_gold_haute'],
    ['op-grandline', 'op', 'Grand Line Atlas', '伟大航路', 'Antique nautical brass & deep abyssal sapphire', '92415', '10001', 'nautical_atlas', 'PCSMP', 'platinum_prism_diamond'],
    ['op-wano', 'op', 'Wano Gold Leaf', '和之国金箔', 'Kanazawa gold leaf, crimson lacquer & indigo crests', '45921', '11001', 'botanical_wano_crest', 'MCSMP', 'rose_gold_haute'],
    ['op-marineford', 'op', 'Marineford Steel', '马林梵多钢蓝', 'Naval gunmetal titanium & justice porcelain white', '12549', '10000', 'grand_prix_chevron', 'CSCPM', 'obsidian_gold_sovereign'],
    ['op-sunny', 'op', 'Thousand Sun', '万里阳光', 'Solar saffron-amber & sunlit Mediterranean copper', '29154', '11001', 'sunburst_cathedral', 'CSCPC', 'imperial_24k_gold'],
    ['op-poneglyph', 'op', 'Poneglyph Relic', '历史正文', 'Monolithic slate-jade basalt & crimson ancient glyphs', '54921', '10000', 'valhalla_runic_pillars', 'MPSCM', 'royal_jewel_bullion'],
    ['op-egghead', 'op', 'Egghead Chrome', '蛋头未来银', 'Futuristic liquid titanium, atomic cyan & neon coral', '41295', '11001', 'cyber_prism_facets', 'PCSPC', 'platinum_prism_diamond'],
    ['op-elbaf', 'op', 'Elbaf Valhalla', '艾尔巴夫圣殿', 'Nordic forged iron, glacier cobalt & hammered gold', '95412', '10000', 'valhalla_runic_pillars', 'SCMPM', 'royal_jewel_bullion']
  ];

  const SERIES = SERIES_RAW.map(function (row) {
    return {
      id: row[0],
      ip: row[1],
      family: row[1] === 'op' ? '3d-op' : '3d-pkm',
      name: row[2],
      zhName: row[3],
      inspiration: row[4],
      bgMotif: row[7],
      t5Finish: row[9]
    };
  });

  const SKINS = [];
  const SKIN_INDEX = Object.create(null);

  SERIES_RAW.forEach(function (row) {
    const seriesId = row[0];
    const isOp = row[1] === 'op';
    const family = isOp ? '3d-op' : '3d-pkm';
    const seriesName = row[2];
    const zhSeriesName = row[3];
    const baseDigits = row[5];
    const inkBits = row[6];
    const bgMotif = row[7];
    const brandCodes = row[8];
    const t5Finish = row[9];
    const badges = isOp ? OP_BADGES : PKM_BADGES;

    TIERS.forEach(function (tierObj, idx) {
      const id = seriesId + '-' + tierObj.id;
      const baseId = 'base-0' + baseDigits.charAt(idx);
      const brandStyle = BRAND_STYLE_MAP[brandCodes.charAt(idx)] || 'courtyard_header';
      const skin = {
        id: id,
        family: family,
        seriesId: seriesId,
        seriesName: seriesName,
        tier: tierObj.id,
        baseId: baseId,
        bgMotif: bgMotif,
        brandStyle: brandStyle,
        bottomBadge: badges[idx],
        t5Finish: tierObj.id === 't5' ? t5Finish : null,
        name: seriesName + ' · ' + tierObj.name,
        zhName: zhSeriesName + ' · ' + tierObj.zhName,
        imageUrl: ASSET_ROOT + '/covers/' + id + '.webp',
        thumbUrl: ASSET_ROOT + '/thumbs/' + id + '.webp',
        lightInk: inkBits.charAt(idx) === '1',
        is3dAsset: true
      };
      SKINS.push(skin);
      SKIN_INDEX[id] = skin;
    });
  });

  // Curated default lineup spanning all 4 brand styles, diverse motifs, and all 5 T5 Grail museum finishes
  const DEFAULT_PACK_SKINS = {
    'pkm-kl-elite': 'pkm-glacier-t1',
    'pkm-starter': 'pkm-kyoto-t1',
    'pkm-sv4a': 'pkm-aegean-t2',
    'emerald-eevee': 'pkm-verona-t3',
    'crown-chase': 'pkm-sahara-t5',
    'pkm-vstar': 'pkm-lunar-t3',
    'pkm-vintage': 'pkm-shibuya-t4',
    'pkm-obsidian': 'pkm-monaco-t5',
    'pkm-dragon': 'pkm-cherish-t5',
    'pkm-van-gogh': 'pkm-glacier-t5',
    'op-kingdoms': 'op-strawhat-t1',
    'op-paramount': 'op-grandline-t2',
    'op-yonko': 'op-yonko-t4',
    'op-romance': 'op-egghead-t4',
    'op-emperors': 'op-wano-t5'
  };

  function safeStorage() {
    try {
      return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch (_) {
      return null;
    }
  }

  function normalizeCustomTemplate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || ('custom-3d-' + Date.now())).trim();
    const imgUrl = String(raw.imageUrl || raw.dataUrl || raw.img || '').trim();
    if (!id || !imgUrl) return null;
    const family = raw.family === '3d-op' ? '3d-op' : (raw.family === '3d-pkm' ? '3d-pkm' : 'custom');
    const name = String(raw.name || 'Custom 3D Foil').trim();
    return {
      id: id,
      family: family,
      seriesId: String(raw.seriesId || 'custom'),
      seriesName: String(raw.seriesName || 'Custom Upload'),
      tier: String(raw.tier || 'custom'),
      baseId: String(raw.baseId || 'base-01'),
      bgMotif: String(raw.bgMotif || 'custom'),
      brandStyle: String(raw.brandStyle || 'custom'),
      bottomBadge: String(raw.bottomBadge || ''),
      t5Finish: raw.t5Finish || null,
      name: name,
      zhName: String(raw.zhName || name),
      imageUrl: imgUrl,
      thumbUrl: String(raw.thumbUrl || imgUrl),
      lightInk: !!raw.lightInk,
      is3dAsset: true,
      isCustom: true,
      createdAt: raw.createdAt || new Date().toISOString()
    };
  }

  function getCustomTemplates() {
    const ls = safeStorage();
    if (!ls) return [];
    try {
      const parsed = JSON.parse(ls.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed.map(normalizeCustomTemplate).filter(Boolean);
    } catch (_) {
      return [];
    }
  }

  function saveCustomTemplates(list) {
    const ls = safeStorage();
    if (!ls) return false;
    try {
      ls.setItem(STORAGE_KEY, JSON.stringify(list));
      return true;
    } catch (_) {
      return false;
    }
  }

  function addCustomTemplate(tpl) {
    const norm = normalizeCustomTemplate(tpl);
    if (!norm) return null;
    const list = getCustomTemplates().filter(function (item) { return item.id !== norm.id; });
    list.unshift(norm);
    if (!saveCustomTemplates(list)) throw new Error('STORAGE_QUOTA_EXCEEDED');
    return norm;
  }

  function removeCustomTemplate(id) {
    const target = String(id || '').trim();
    const list = getCustomTemplates().filter(function (item) { return item.id !== target; });
    saveCustomTemplates(list);
    return list;
  }

  function resolveAnySkin(skinId) {
    if (!skinId) return null;
    const key = String(skinId);
    const customs = getCustomTemplates();
    for (let i = 0; i < customs.length; i++) {
      if (customs[i].id === key) return customs[i];
    }
    return SKIN_INDEX[key] || null;
  }

  function applyDefaultPackCovers() {
    const D = typeof window !== 'undefined' ? window.PV_DATA : null;
    if (!D || !Array.isArray(D.PACKS)) return;
    D.PACKS.forEach(function (pk) {
      const defSkin = DEFAULT_PACK_SKINS[pk.id];
      if (defSkin && SKIN_INDEX[defSkin]) {
        pk.foilSkin = defSkin;
        pk.coverLayers = [];
      }
    });
  }
  applyDefaultPackCovers();

  return {
    FAMILIES: FAMILIES,
    BASES: BASES,
    SERIES: SERIES,
    SKINS: SKINS,
    DEFAULT_PACK_SKINS: DEFAULT_PACK_SKINS,
    applyDefaultPackCovers: applyDefaultPackCovers,
    getCustomTemplates: getCustomTemplates,
    addCustomTemplate: addCustomTemplate,
    removeCustomTemplate: removeCustomTemplate,
    resolveAnySkin: resolveAnySkin
  };
})();
