import type {
  PackTemplateFamilyId,
  PackTemplateItem,
  PackTemplateQuery,
  PackTemplateQueryResult,
  PackTemplateTier,
  ProceduralPattern,
  ResolvedPackTemplate,
} from './types';

export const CUSTOM_MEDIA_TEMPLATE_CODE = 'CUSTOM_MEDIA';

export interface PackTemplateFamilyMeta {
  id: PackTemplateFamilyId;
  name: string;
  zhName: string;
}

export const PACK_TEMPLATE_FAMILIES: readonly PackTemplateFamilyMeta[] = [
  { id: '3d-pkm', name: '3D Studio · Pokémon', zhName: '3D 典藏 · 宝可梦' },
  { id: '3d-op', name: '3D Studio · One Piece', zhName: '3D 典藏 · 海贼王' },
  { id: 'tech', name: 'Tech & Minimal', zhName: '科技极简' },
  { id: 'sport', name: 'Sport & Street', zhName: '运动街头' },
  { id: 'luxury', name: 'Luxury & Haute', zhName: '高奢典藏' },
  { id: 'motorsport', name: 'Motorsport', zhName: '超跑赛事' },
  { id: 'gaming', name: 'Gaming & Anime', zhName: '电玩次元' },
  { id: 'gem', name: 'Gem & Prismatic', zhName: '珠宝自然' },
] as const;

const STUDIO_TIERS: readonly { id: Extract<PackTemplateTier, 't1' | 't2' | 't3' | 't4' | 't5'>; name: string; zhName: string }[] = [
  { id: 't1', name: 'Starter', zhName: '入门' },
  { id: 't2', name: 'Core', zhName: '标准' },
  { id: 't3', name: 'Rare', zhName: '稀有' },
  { id: 't4', name: 'Epic', zhName: '史诗' },
  { id: 't5', name: 'Grail', zhName: '殿堂' },
];

type SeriesTuple = readonly [id: string, ip: 'pkm' | 'op', name: string, zhName: string, lightInkBits: string];

const STUDIO_SERIES_RAW: readonly SeriesTuple[] = [
  // 10 Pokémon Curated Series (50 covers)
  ['pkm-kyoto', 'pkm', 'Kyoto Lacquer', '京都漆红', '10001'],
  ['pkm-monaco', 'pkm', 'Monaco Obsidian', '摩纳哥曜石', '10000'],
  ['pkm-glacier', 'pkm', 'Alpine Glacier', '阿尔卑斯冰川', '10001'],
  ['pkm-ginza', 'pkm', 'Ginza Pearl', '银座真珠', '11001'],
  ['pkm-aegean', 'pkm', 'Aegean Ceramic', '爱琴海瓷青', '11000'],
  ['pkm-sahara', 'pkm', 'Sahara Bullion', '撒哈拉金砖', '11001'],
  ['pkm-shibuya', 'pkm', 'Shibuya Prism', '涩谷棱镜', '10001'],
  ['pkm-verona', 'pkm', 'Verona Emerald', '维罗纳翡翠', '10001'],
  ['pkm-lunar', 'pkm', 'Lunar Eclipse', '月蚀玄蓝', '10000'],
  ['pkm-cherish', 'pkm', 'Imperial Ruby', '御玺绯钻', '10000'],
  // 10 One Piece Curated Series (50 covers)
  ['op-strawhat', 'op', 'East Blue Dawn', '东海黎明', '10001'],
  ['op-yonko', 'op', 'Yonko Sovereign', '四皇御冕', '10000'],
  ['op-devilfruit', 'op', 'Mythic Fruit', '恶魔果实', '10001'],
  ['op-grandline', 'op', 'Grand Line Atlas', '伟大航路', '10001'],
  ['op-wano', 'op', 'Wano Gold Leaf', '和之国金箔', '11001'],
  ['op-marineford', 'op', 'Marineford Steel', '马林梵多钢蓝', '10000'],
  ['op-sunny', 'op', 'Thousand Sun', '万里阳光', '11001'],
  ['op-poneglyph', 'op', 'Poneglyph Relic', '历史正文', '10000'],
  ['op-egghead', 'op', 'Egghead Chrome', '蛋头未来银', '11001'],
  ['op-elbaf', 'op', 'Elbaf Valhalla', '艾尔巴夫圣殿', '10000'],
];

type RGB = readonly [number, number, number];
type ProcTuple = readonly [
  code: string,
  family: Exclude<PackTemplateFamilyId, '3d-pkm' | '3d-op' | 'custom'>,
  name: string,
  zhName: string,
  pattern: ProceduralPattern,
  c1: RGB,
  c2: RGB,
  c3: RGB,
  lightInk?: boolean,
];

// 100 Non-Infringing Industrial & Collector Procedural Foil Recipes
const PROCEDURAL_RAW: readonly ProcTuple[] = [
  // 1. TECH & MINIMAL (18)
  ['tech-raw-titanium', 'tech', 'Raw Titanium Hairline', '原色钛金拉丝', 'brushed', [176, 182, 192], [96, 102, 114], [238, 242, 248], true],
  ['tech-space-obsidian', 'tech', 'Space Obsidian Matte', '深空曜石哑黑', 'brushed', [38, 42, 52], [16, 18, 24], [118, 128, 148]],
  ['tech-starlight-alu', 'tech', 'Starlight Anodized Alu', '星光银铝阳极', 'brushed', [212, 206, 194], [134, 128, 118], [250, 246, 238], true],
  ['tech-retro-sixband', 'tech', 'Retro Six-Color Band', '复古六色横纹', 'sixband', [218, 214, 204], [148, 144, 134], [46, 148, 224], true],
  ['tech-rangefinder-dot', 'tech', 'Rangefinder Matte Dot', '旁轴哑黑红点', 'reddot', [34, 36, 42], [14, 15, 19], [220, 32, 46]],
  ['tech-luggage-groove', 'tech', 'Magnesium Fluted Groove', '镁铝纵向沟槽', 'grooves', [186, 194, 206], [102, 110, 124], [244, 248, 255], true],
  ['tech-vortex-nickel', 'tech', 'Cyclone Nickel Gradient', '旋风镍银渐变', 'silk', [124, 136, 168], [52, 58, 82], [224, 92, 142]],
  ['tech-cobalt-anodized', 'tech', 'Midnight Cobalt Oxide', '午夜蓝阳极氧化', 'prism', [28, 76, 218], [11, 26, 86], [96, 178, 255]],
  ['tech-graphite-unibody', 'tech', 'Unibody Graphite Bead', '一体石墨喷砂', 'brushed', [72, 78, 90], [32, 36, 44], [162, 172, 188]],
  ['tech-arctic-ceramic', 'tech', 'Arctic Ceramic Mirror', '极地白瓷镜铬', 'silk', [222, 228, 238], [146, 156, 172], [255, 255, 255], true],
  ['tech-cyber-slate', 'tech', 'Cyber Prism Slate', '几何折面钢灰', 'prism', [94, 108, 128], [38, 46, 58], [182, 204, 232]],
  ['tech-silicon-wafer', 'tech', 'Photolith Wafer Grid', '晶圆光刻微格', 'carbon', [46, 72, 116], [18, 28, 52], [112, 196, 238]],
  ['tech-liquid-mercury', 'tech', 'Liquid Mercury Dome', '液态水银镜面', 'silk', [188, 198, 214], [84, 94, 112], [248, 252, 255], true],
  ['tech-stealth-carbon', 'tech', 'Stealth Twill Carbon', '隐身斜纹碳纤', 'carbon', [44, 48, 56], [18, 20, 26], [116, 124, 138]],
  ['tech-cobalt-pulse', 'tech', 'Cobalt Acoustic Mesh', '声学钴蓝微孔', 'halftone', [34, 88, 226], [14, 34, 96], [136, 198, 255]],
  ['tech-lunar-magnesium', 'tech', 'Lunar Alloy Ribbed', '月岩镁合金竖纹', 'grooves', [144, 150, 160], [74, 80, 90], [220, 226, 236]],
  ['tech-oxide-bronze', 'tech', 'Warm Oxide Titanium', '暖铜钛氧拉丝', 'brushed', [156, 128, 104], [78, 60, 46], [232, 206, 182]],
  ['tech-quantum-mesh', 'tech', 'Precision Chrono Dial', '精密仪表盘纹', 'fluted', [52, 62, 82], [22, 26, 38], [168, 188, 218]],

  // 2. SPORT & STREET (18)
  ['sport-volt-arc', 'sport', 'Electric Volt Arc', '电光荧光绿弧线', 'arcwave', [176, 232, 24], [24, 30, 36], [236, 255, 128]],
  ['sport-infrared-clash', 'sport', 'Infrared Black Clash', '红外线黑红撞色', 'arcwave', [228, 28, 56], [22, 24, 30], [255, 112, 126]],
  ['sport-chicago-slash', 'sport', 'Windy City Tri-Slash', '红白黑经典斜切', 'arcwave', [206, 20, 38], [22, 24, 28], [236, 240, 246]],
  ['sport-hazard-stripe', 'sport', 'Industrial Hazard Stripe', '工业黄黑斜纹', 'hazard', [236, 184, 18], [24, 26, 30], [255, 226, 98]],
  ['sport-crimson-box', 'sport', 'Street Crimson Frame', '街头绯红方框', 'reddot', [212, 18, 36], [136, 8, 20], [250, 252, 255]],
  ['sport-checker-alloy', 'sport', 'Skate Checkerboard Foil', '滑板棋盘格金属', 'checker', [212, 218, 228], [30, 34, 42], [245, 188, 42]],
  ['sport-mint-track', 'sport', 'Mint Silver Trackline', '薄荷绿银跑道线', 'racing', [36, 188, 152], [14, 78, 64], [232, 244, 248]],
  ['sport-tricolor-wave', 'sport', 'Tricolor Varsity Wave', '红银蓝三色波纹', 'arcwave', [204, 18, 36], [16, 58, 174], [222, 230, 242]],
  ['sport-bred-court', 'sport', 'Hardwood Crimson Noir', '球场黑红金属', 'prism', [188, 16, 34], [18, 20, 26], [252, 86, 98]],
  ['sport-elephant-cement', 'sport', 'Speckled Cement Chrome', '爆裂水泥灰铬', 'halftone', [158, 164, 174], [64, 68, 78], [228, 42, 58], true],
  ['sport-hyper-cobalt', 'sport', 'Hyper Royal Sprint', '皇家疾速蓝白', 'arcwave', [24, 88, 232], [14, 32, 88], [238, 244, 255]],
  ['sport-solar-flare', 'sport', 'Sunset Tartan Blaze', '落日橙红街头', 'hazard', [238, 92, 22], [58, 18, 12], [255, 204, 64]],
  ['sport-camo-olive', 'sport', 'Cargo Olive Tactical', '战术军绿斜纹', 'prism', [86, 108, 64], [34, 44, 26], [198, 172, 92]],
  ['sport-varsity-gold', 'sport', 'Varsity Gold Jacket', '美式学院金蓝', 'split', [228, 174, 28], [18, 48, 122], [250, 246, 236]],
  ['sport-skate-deck', 'sport', 'Grip-Tape Silver Hazard', '砂纸银黑警戒带', 'hazard', [196, 202, 214], [112, 120, 136], [36, 42, 54], true],
  ['sport-asphalt-neon', 'sport', 'Night Runner Lime', '夜跑黑底青柠', 'racing', [28, 32, 40], [14, 16, 22], [164, 242, 44]],
  ['sport-ice-sole', 'sport', 'Icy Translucent Sole', '冰底蓝白折光', 'prism', [164, 214, 246], [82, 134, 182], [244, 252, 255], true],
  ['sport-stadium-turf', 'sport', 'Pitch Emerald Chalk', '绿茵白线包面', 'racing', [18, 146, 78], [8, 64, 34], [242, 248, 244]],

  // 3. LUXURY & HAUTE (18)
  ['lux-saddle-amber', 'luxury', 'Saddle Tangier Grain', '马鞍橙皮纹包面', 'quilted', [224, 102, 24], [128, 48, 8], [255, 196, 128]],
  ['lux-robin-chrome', 'luxury', 'Robin Egg Mirror Chrome', '知更鸟蛋蓝镜铬', 'silk', [72, 204, 198], [22, 118, 116], [228, 255, 252], true],
  ['lux-crown-emerald', 'luxury', 'Fluted Crown Emerald', '皇室绿金坑纹', 'fluted', [12, 116, 68], [6, 52, 30], [228, 188, 78]],
  ['lux-webbing-gilt', 'luxury', 'Equestrian Ribbon Gilt', '绿红织带哑金', 'webbing', [176, 148, 92], [18, 96, 56], [196, 26, 38]],
  ['lux-monogram-bronze', 'luxury', 'Artisan Espresso Checker', '棕金几何菱格', 'checker', [96, 64, 42], [48, 30, 18], [218, 174, 96]],
  ['lux-bordeaux-gilt', 'luxury', 'Bordeaux Gilt Filigree', '酒红金边典藏', 'luxgold', [132, 16, 36], [58, 6, 16], [238, 196, 98]],
  ['lux-tweed-diamond', 'luxury', 'Haute Tweed Quilted', '黑白斜纹菱格', 'quilted', [54, 56, 64], [20, 22, 26], [232, 226, 214]],
  ['lux-velvet-nocturne', 'luxury', 'Nocturne Silk Damask', '暗夜丝绸流光', 'silk', [64, 28, 72], [24, 10, 32], [226, 178, 108]],
  ['lux-obsidian-24k', 'luxury', 'Obsidian 24K Bullion', '黑金金砖边框', 'luxgold', [24, 26, 33], [188, 142, 42], [246, 212, 118]],
  ['lux-champagne-fluted', 'luxury', 'Champagne Sunray Bezel', '香槟金太阳坑纹', 'fluted', [214, 186, 128], [134, 108, 62], [255, 244, 208], true],
  ['lux-ivory-enamel', 'luxury', 'Porcelain Gilt Frame', '象牙白瓷描金', 'luxgold', [228, 222, 208], [164, 152, 128], [212, 164, 58], true],
  ['lux-imperial-jade', 'luxury', 'Imperial Celadon Gilt', '宫廷青玉描金', 'quilted', [68, 148, 124], [28, 76, 62], [236, 204, 118]],
  ['lux-cognac-quilted', 'luxury', 'Cognac Calfskin Grain', '干邑棕菱格包面', 'quilted', [154, 82, 36], [78, 36, 14], [238, 184, 116]],
  ['lux-platinum-guilloche', 'luxury', 'Platinum Guilloche Rays', '铂金玑镂太阳纹', 'sunburst', [192, 198, 210], [108, 116, 130], [248, 250, 255], true],
  ['lux-opera-crimson', 'luxury', 'Opera Velvet Ruby', '歌剧红丝绒金', 'silk', [168, 18, 42], [72, 6, 18], [244, 198, 106]],
  ['lux-caviar-noir', 'luxury', 'Caviar Pebble Gold', '黑鱼子酱金扣', 'halftone', [32, 34, 40], [14, 15, 20], [224, 182, 84]],
  ['lux-venetian-gold', 'luxury', 'Venetian Leaf Foil', '威尼斯锤纹金箔', 'luxgold', [206, 158, 44], [118, 82, 16], [255, 232, 148]],
  ['lux-sapphire-brocade', 'luxury', 'Royal Brocade Gilt', '皇室蓝锦缎描金', 'quilted', [22, 54, 138], [10, 24, 68], [234, 194, 96]],

  // 4. MOTORSPORT (16)
  ['moto-corsa-stripe', 'motorsport', 'Corsa Red Dual-White', '赛道绯红双白线', 'racing', [208, 18, 32], [104, 6, 14], [246, 248, 252]],
  ['moto-sky-papaya', 'motorsport', 'Heritage Sky & Papaya', '海湾蓝橙条纹', 'racing', [106, 188, 236], [52, 118, 168], [246, 118, 28], true],
  ['moto-carbon-papaya', 'motorsport', 'Papaya Twill Carbon', '碳纤黑木瓜橙', 'carbon', [36, 38, 44], [18, 20, 24], [248, 122, 24]],
  ['moto-guards-silver', 'motorsport', 'Stuttgart Guards Silver', '卫红银箭中线', 'racing', [214, 24, 38], [92, 10, 18], [212, 218, 228]],
  ['moto-british-racing', 'motorsport', 'British Racing Pinstripe', '英国赛车绿金线', 'racing', [10, 92, 58], [4, 42, 26], [228, 194, 88]],
  ['moto-silver-arrow', 'motorsport', 'Silver Arrow Teal', '银箭拉丝青绿线', 'racing', [174, 182, 194], [96, 104, 116], [16, 208, 182], true],
  ['moto-aero-wing', 'motorsport', 'Midnight Aero Crimson', '深蓝银翼红线', 'arcwave', [18, 34, 96], [10, 18, 52], [228, 28, 52]],
  ['moto-rally-ribbon', 'motorsport', 'Rally White Tri-Ribbon', '拉力白蓝红条纹', 'webbing', [226, 232, 240], [22, 74, 188], [216, 26, 44], true],
  ['moto-endurance-cobalt', 'motorsport', 'Endurance Cobalt Twin', '耐力钴蓝双白线', 'racing', [22, 72, 208], [10, 32, 104], [244, 248, 255]],
  ['moto-imola-yellow', 'motorsport', 'Modena Canary Carbon', '赛道黄黑碳纤线', 'racing', [238, 192, 18], [138, 102, 8], [28, 30, 36], true],
  ['moto-monza-tricolor', 'motorsport', 'Monza Podium Band', '蒙扎绿白红中带', 'webbing', [34, 38, 46], [16, 148, 76], [218, 28, 42]],
  ['moto-titanium-exhaust', 'motorsport', 'Blued Titanium Exhaust', '烧蓝钛金尾管', 'holo', [44, 118, 224], [198, 134, 48], [186, 194, 212]],
  ['moto-forged-carbon', 'motorsport', 'Forged Marble Carbon', '锻造大理石碳纤', 'prism', [52, 56, 66], [20, 22, 28], [218, 174, 62]],
  ['moto-pitlane-lime', 'motorsport', 'GT3 Acid Green Carbon', 'GT3 荧光绿碳纤', 'carbon', [34, 42, 38], [16, 20, 18], [162, 238, 34]],
  ['moto-suzuka-white', 'motorsport', 'Championship White Red', '冠军白红中置线', 'racing', [232, 234, 238], [156, 160, 168], [214, 22, 38], true],
  ['moto-apex-crimson', 'motorsport', 'Apex Kerb Red-White', '路肩红白斜切', 'hazard', [212, 24, 38], [124, 12, 22], [244, 246, 250]],

  // 5. GAMING & ANIME (16)
  ['game-dual-joy', 'gaming', 'Dual-Neon Handheld Split', '红蓝双拼掌机风', 'split', [0, 174, 232], [236, 38, 58], [242, 246, 252]],
  ['game-cobalt-stream', 'gaming', 'Next-Gen Cobalt White', '次世代蓝白流线', 'arcwave', [20, 74, 218], [226, 232, 244], [88, 168, 255]],
  ['game-energy-matrix', 'gaming', 'Reactor Black-Green Grid', '黑绿能量矩阵', 'carbon', [22, 32, 26], [10, 16, 12], [46, 224, 88]],
  ['game-vapor-grid', 'gaming', 'Synthwave Horizon Foil', '合成波夕阳青粉', 'sixband', [24, 138, 196], [18, 36, 84], [238, 78, 132]],
  ['game-solar-armor', 'gaming', 'Sanctuary Gold Sunburst', '黄金圣铠太阳纹', 'sunburst', [232, 178, 34], [126, 82, 12], [255, 238, 144]],
  ['game-halftone-ink', 'gaming', 'Manga Screentone Foil', '漫画黑白网点', 'halftone', [218, 222, 230], [42, 46, 56], [228, 32, 54], true],
  ['game-prism-sphere', 'gaming', 'Apex Capture Prism', '全息棱镜银红', 'prism', [188, 24, 68], [22, 34, 78], [238, 242, 252]],
  ['game-arcade-cabinet', 'gaming', '8-Bit Coin-Op Amber', '街机琥珀扫描线', 'grooves', [44, 34, 28], [18, 14, 12], [248, 168, 36]],
  ['game-mecha-volt', 'gaming', 'Cyber Mecha Volt', '机甲绿橙装甲', 'prism', [46, 54, 78], [18, 22, 36], [148, 238, 48]],
  ['game-cartridge-gold', 'gaming', 'Legend Gold Cartridge', '黄金卡带拉丝', 'brushed', [216, 172, 52], [128, 94, 20], [255, 234, 142]],
  ['game-boss-crimson', 'gaming', 'Raid Boss Crimson Rays', '觉醒绯红放射纹', 'sunburst', [198, 16, 34], [78, 4, 14], [255, 118, 82]],
  ['game-pixel-emerald', 'gaming', '16-Bit Emerald Checker', '像素翡翠棋盘格', 'checker', [22, 164, 102], [10, 68, 42], [142, 246, 192]],
  ['game-cyber-katana', 'gaming', 'Katana Edge Chrome-Red', '刀锋银红斜斩', 'arcwave', [192, 200, 214], [34, 38, 48], [228, 26, 48]],
  ['game-astral-mana', 'gaming', 'Astral Starlight Cyan', '星穹冰蓝流光', 'holo', [38, 158, 236], [18, 64, 148], [244, 204, 96]],
  ['game-shonen-burst', 'gaming', 'Shonen Impact Blaze', '热血烈焰放射', 'sunburst', [236, 98, 16], [116, 28, 6], [255, 212, 68]],
  ['game-retro-console', 'gaming', 'Retro Console Cream-Red', '复古香槟金红', 'split', [182, 24, 42], [224, 214, 188], [212, 168, 72]],

  // 6. GEM & PRISMATIC (14)
  ['gem-aurora-opal', 'gem', 'Aurora Borealis Ice', '极光冰青幻彩', 'holo', [36, 196, 218], [24, 98, 198], [156, 248, 214]],
  ['gem-rose-champagne', 'gem', 'Rose Champagne Silk', '玫瑰香槟金丝', 'silk', [204, 108, 128], [106, 40, 58], [250, 206, 214]],
  ['gem-royal-sapphire', 'gem', 'Ceylon Sapphire Facet', '皇家蓝宝石切面', 'prism', [20, 68, 214], [8, 24, 92], [118, 192, 255]],
  ['gem-imperial-emerald', 'gem', 'Imperial Jadeite Cut', '翡翠阳绿切面', 'prism', [14, 156, 92], [6, 58, 34], [112, 238, 172]],
  ['gem-molten-amber', 'gem', 'Molten Baltic Amber', '熔岩琥珀古铜', 'silk', [218, 104, 16], [98, 32, 6], [255, 204, 84]],
  ['gem-mother-pearl', 'gem', 'Mother of Pearl Nacre', '珍珠母贝幻彩', 'holo', [224, 232, 242], [188, 212, 228], [246, 218, 196], true],
  ['gem-black-diamond', 'gem', 'Black Diamond Stardust', '黑钻星尘切面', 'prism', [38, 42, 52], [14, 16, 22], [188, 204, 228]],
  ['gem-ruby-facet', 'gem', 'Pigeon-Blood Ruby Cut', '鸽血红宝棱镜', 'prism', [204, 16, 46], [84, 6, 18], [255, 118, 138]],
  ['gem-glacier-quartz', 'gem', 'Glacier Cryo Quartz', '冰川白晶折光', 'prism', [174, 218, 238], [88, 138, 168], [246, 252, 255], true],
  ['gem-sunstone-copper', 'gem', 'Oregon Sunstone Copper', '日光石紫铜闪', 'sunburst', [198, 94, 48], [94, 34, 14], [252, 188, 118]],
  ['gem-tourmaline-mint', 'gem', 'Paraiba Lagoon Foil', '帕拉伊巴霓虹青', 'silk', [12, 184, 188], [6, 74, 86], [146, 250, 244]],
  ['gem-lapis-lazuli', 'gem', 'Lapis Pyrite Gold-Fleck', '青金石洒金纹', 'luxgold', [22, 52, 146], [10, 22, 72], [234, 192, 82]],
  ['gem-moonstone-mist', 'gem', 'Adularescent Moonstone', '月光石银蓝晕彩', 'silk', [182, 198, 224], [102, 118, 148], [238, 246, 255], true],
  ['gem-meteorite-iron', 'gem', 'Widmanstatten Meteorite', '铁陨石晶格纹', 'prism', [118, 126, 138], [48, 54, 64], [208, 216, 228]],
];

export const LEGACY_TEMPLATE_ALIASES: Readonly<Record<string, string>> = {
  'crimson-sunburst': 'moto-corsa-stripe',
  'tricolor-arc': 'sport-tricolor-wave',
  'obsidian-gold': 'lux-obsidian-24k',
  'cyber-cobalt': 'tech-cobalt-anodized',
  'emerald-jade': 'lux-crown-emerald',
  'amethyst-nebula': 'lux-velvet-nocturne',
  'titanium-silver': 'tech-raw-titanium',
  'solar-amber': 'lux-saddle-amber',
  'holo-iridescent': 'gem-aurora-opal',
  'arctic-cyan': 'gem-tourmaline-mint',
  'rose-champagne': 'gem-rose-champagne',
  'pearl-street': 'sport-skate-deck',
};

/**
 * Deprecated template codes remain renderable for historical packs,
 * while queryPackTemplates hides them from the Admin picker by default.
 */
export const DEPRECATED_TEMPLATE_CODES: ReadonlySet<string> = new Set<string>([]);

function buildCatalog(): PackTemplateItem[] {
  const list: PackTemplateItem[] = [];

  for (const [seriesId, ip, seriesName, zhSeriesName, inkBits] of STUDIO_SERIES_RAW) {
    const isOp = ip === 'op';
    STUDIO_TIERS.forEach((tier, idx) => {
      const code = `${seriesId}-${tier.id}`;
      list.push({
        code,
        category: '3D_STUDIO',
        family: isOp ? '3d-op' : '3d-pkm',
        ipCode: isOp ? 'OP' : 'PKM',
        seriesId,
        tier: tier.id,
        name: `${seriesName} · ${tier.name}`,
        zhName: `${zhSeriesName} · ${tier.zhName}`,
        coverUrl: new URL(`../../assets/foil-3d/covers/${code}.webp`, import.meta.url).href,
        thumbUrl: new URL(`../../assets/foil-3d/thumbs/${code}.webp`, import.meta.url).href,
        lightInk: inkBits.charAt(idx) === '1',
        deprecated: DEPRECATED_TEMPLATE_CODES.has(code),
      });
    });
  }

  for (const [code, family, name, zhName, pattern, c1, c2, c3, lightInk] of PROCEDURAL_RAW) {
    list.push({
      code,
      category: 'PROCEDURAL',
      family,
      ipCode: 'GENERIC',
      tier: 'procedural',
      name,
      zhName,
      coverUrl: '',
      thumbUrl: '',
      lightInk: Boolean(lightInk),
      deprecated: DEPRECATED_TEMPLATE_CODES.has(code),
      procedural: { pattern, c1, c2, c3 },
    });
  }

  return list;
}

export const PACK_TEMPLATE_CATALOG: readonly PackTemplateItem[] = buildCatalog();

const CATALOG_INDEX = new Map<string, PackTemplateItem>(PACK_TEMPLATE_CATALOG.map((item) => [item.code, item]));

export const DEFAULT_SAFE_TEMPLATE_CODE = 'pkm-glacier-t1';

const CUSTOM_MEDIA_DESCRIPTOR: PackTemplateItem = {
  code: CUSTOM_MEDIA_TEMPLATE_CODE,
  category: 'CUSTOM',
  family: 'custom',
  ipCode: 'CUSTOM',
  tier: 'custom',
  name: 'Custom Uploaded Cover',
  zhName: '自定义上传封面',
  coverUrl: '',
  thumbUrl: '',
  lightInk: false,
  deprecated: false,
};

/**
 * Resolves any template code safely without throwing:
 * - `'CUSTOM_MEDIA'` returns custom descriptor (caller supplies `customMediaUrl`).
 * - Known codes (including `deprecated: true` historical codes and legacy aliases) return exact match.
 * - Unknown/missing codes gracefully fall back to `DEFAULT_SAFE_TEMPLATE_CODE` (`isFallback: true`).
 */
export function resolvePackTemplate(code?: string | null, catalogOverride?: readonly PackTemplateItem[]): ResolvedPackTemplate {
  const normalized = String(code ?? '').trim();
  if (normalized === CUSTOM_MEDIA_TEMPLATE_CODE) {
    return { template: CUSTOM_MEDIA_DESCRIPTOR, isFallback: false, isCustomMedia: true };
  }

  const mapped = LEGACY_TEMPLATE_ALIASES[normalized] ?? normalized;
  const hit = catalogOverride
    ? catalogOverride.find((it) => it.code === mapped)
    : CATALOG_INDEX.get(mapped);

  if (hit) {
    return { template: hit, isFallback: false, isCustomMedia: false };
  }

  const fallback = CATALOG_INDEX.get(DEFAULT_SAFE_TEMPLATE_CODE) ?? PACK_TEMPLATE_CATALOG[0];
  return { template: fallback, isFallback: true, isCustomMedia: false };
}

/**
 * Fast in-memory filtering & pagination for the 200-template Admin selector.
 * Defaults to hiding `deprecated: true` items unless `includeDeprecated` is true.
 */
export function queryPackTemplates(
  query: PackTemplateQuery = {},
  catalogOverride?: readonly PackTemplateItem[],
): PackTemplateQueryResult {
  const source = catalogOverride ?? PACK_TEMPLATE_CATALOG;
  const kw = String(query.keyword ?? '').trim().toLowerCase();
  const includeDeprecated = Boolean(query.includeDeprecated);

  const filtered = source.filter((item) => {
    if (!includeDeprecated && item.deprecated) return false;
    if (query.category && item.category !== query.category) return false;
    if (query.family && item.family !== query.family) return false;
    if (query.ipCode && item.ipCode !== query.ipCode) return false;
    if (query.tier && item.tier !== query.tier) return false;
    if (kw) {
      const haystack = `${item.code} ${item.name} ${item.zhName} ${item.seriesId ?? ''}`.toLowerCase();
      if (!haystack.includes(kw)) return false;
    }
    return true;
  });

  const pageSize = Math.max(1, Math.min(200, Math.floor(query.pageSize ?? 24)));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Math.floor(query.page ?? 1)));
  const start = (page - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
  };
}
