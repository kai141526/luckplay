import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPerm, type Operator } from '../src/app/api';
import enDict from '../src/i18n/en.json';
import zhHansDict from '../src/i18n/zh-Hans.json';
import zhHantDict from '../src/i18n/zh-Hant.json';
import {
  buildAutofillTierRulesPayload,
  buildDefaultAutofillRules,
  buildSkuPickerQueryParams,
  computeAdoptedPriceInputs,
  mergeAutofillDraftItems,
} from '../src/modules/pack-studio/helpers';
import { formatMinor, formatPctFromWeight } from '../src/modules/pack-studio/types';

test('S2.5 分页选卡查询参数：锁定 IP、裸卡剔除评级公司、多精度 FMV 换算', () => {
  // 评级卡 + 2 位小数（THB）：保留 grade_entity，元转分精确取整
  const gradedParams = buildSkuPickerQueryParams({
    siteCode: 'TH',
    warehouseId: '187001',
    eligibility: 'eligible',
    ipCode: 'PKM',
    keyword: '  Charizard  ',
    fmvMin: '100.5',
    fmvMax: '2500.99',
    isGraded: 'true',
    gradeEntity: 'PSA',
    page: 2,
    pageSize: 20,
    decimals: 2,
  });
  assert.equal(gradedParams.get('eligibility'), 'eligible');
  assert.equal(gradedParams.get('site_code'), 'TH');
  assert.equal(gradedParams.get('warehouse_id'), '187001');
  assert.equal(gradedParams.get('ip_code'), 'PKM');
  assert.equal(gradedParams.get('keyword'), 'Charizard');
  assert.equal(gradedParams.get('fmv_min_minor'), '10050');
  assert.equal(gradedParams.get('fmv_max_minor'), '250099');
  assert.equal(gradedParams.get('is_graded'), 'true');
  assert.equal(gradedParams.get('grade_entity'), 'PSA');
  assert.equal(gradedParams.get('page'), '2');
  assert.equal(gradedParams.get('page_size'), '20');

  // 裸卡态（isGraded=false）+ 0 位小数（IDR）：必须忽略 grade_entity，负数夹为 0
  const rawParams = buildSkuPickerQueryParams({
    siteCode: 'ID',
    ipCode: 'OP',
    fmvMin: '-50',
    fmvMax: '500000',
    isGraded: 'false',
    gradeEntity: 'PSA',
    page: 0,
    pageSize: 10,
    decimals: 0,
  });
  assert.equal(rawParams.has('eligibility'), false); // 入库等单选弹窗不限制入池状态
  assert.equal(rawParams.get('grade_entity'), null);
  assert.equal(rawParams.get('fmv_min_minor'), '0');
  assert.equal(rawParams.get('fmv_max_minor'), '500000');
  assert.equal(rawParams.get('page'), '1');
});

test('S2.6 规则填充校验与换算：支持 0/2 位小数、拦截非法区间并硬夹单档上限 1..30', () => {
  const rules = buildDefaultAutofillRules([
    { tier_code: 'CHASE', label: 'Chase', sort_order: 1, target_weight: 500_000 },
    { tier_code: 'EPIC', label: 'Epic', sort_order: 2, target_weight: 3_500_000 },
    { tier_code: 'BASE', label: 'Base', sort_order: 3, target_weight: 96_000_000 },
  ]);
  rules[0].maxCount = 99; // 超界应夹为 30
  rules[2].maxCount = 0; // 非正应夹为 1

  const payloadTH = buildAutofillTierRulesPayload(rules, 2);
  assert.equal(payloadTH[0].fmv_min_minor, 100_000);
  assert.equal(payloadTH[0].fmv_max_minor, null);
  assert.equal(payloadTH[0].max_count, 30);
  assert.equal(payloadTH[1].fmv_min_minor, 30_000);
  assert.equal(payloadTH[1].fmv_max_minor, 99_999);
  assert.equal(payloadTH[2].max_count, 1);

  const payloadIDR = buildAutofillTierRulesPayload(
    [{ tier_code: 'BASE', label: 'Base', minMajor: '10000', maxMajor: '50000', maxCount: 5 }],
    0,
  );
  assert.equal(payloadIDR[0].fmv_min_minor, 10_000);
  assert.equal(payloadIDR[0].fmv_max_minor, 50_000);

  // 非法边界：max < min 或 min < 0 必须显式报错
  assert.throws(
    () =>
      buildAutofillTierRulesPayload(
        [{ tier_code: 'CHASE', label: 'Chase', minMajor: '500', maxMajor: '100', maxCount: 3 }],
        2,
      ),
    /最高 FMV 不能低于最低 FMV/,
  );
  assert.throws(
    () =>
      buildAutofillTierRulesPayload(
        [{ tier_code: 'CHASE', label: 'Chase', minMajor: '-1', maxMajor: '', maxCount: 3 }],
        2,
      ),
    /最低 FMV 无效/,
  );
});

test('S2.6 草稿回填合并（REPLACE vs MERGE 自动去重）与采用建议价精度保真', () => {
  const existing = [
    { sku_id: '101', warehouse_id: 'wh-1', tier_code: 'CHASE', sku_code: 'PKM-101' },
  ];
  const incoming = [
    {
      sku_id: '101',
      warehouse_id: 'wh-1',
      tier_code: 'EPIC',
      sku_code: 'PKM-101',
      sku_display_name: 'Dup Card',
      front_image_url: 'perm/101.png',
      approved_fmv_minor: 500_000,
      currency: 'THB',
      supply_source: 'IN_VAULT' as const,
      available_qty: 10,
    },
    {
      sku_id: '102',
      warehouse_id: '',
      tier_code: 'BASE',
      sku_code: 'PKM-102',
      sku_display_name: 'New Base',
      front_image_url: 'perm/102.png',
      approved_fmv_minor: 50_000,
      currency: 'THB',
      supply_source: 'IN_VAULT' as const,
      available_qty: 20,
    },
  ];

  const merged = mergeAutofillDraftItems(existing, incoming, 'MERGE', 'wh-fallback');
  assert.equal(merged.length, 2);
  assert.equal(merged[0].tier_code, 'CHASE'); // 已有卡片档位保留不覆盖
  assert.equal(merged[1].sku_id, '102');
  assert.equal(merged[1].warehouse_id, 'wh-fallback');

  const replaced = mergeAutofillDraftItems(existing, incoming, 'REPLACE', 'wh-fallback');
  assert.equal(replaced.length, 2);
  assert.equal(replaced[0].tier_code, 'EPIC');

  // FIXED_LOCAL 采用建议价：仅更新本币输入，不动 USD 基准
  const fixedAdopted = computeAdoptedPriceInputs(
    { suggested_price_minor: 123456, suggested_price_micro_usd: 35_273_142 },
    'FIXED_LOCAL',
    2,
    '990.00',
    '25.00',
  );
  assert.equal(fixedAdopted.nextLocalDisplay, '1234.56');
  assert.equal(fixedAdopted.nextBaseUSD, '25.00');

  // FX_FROM_USD 采用建议价：保留 6 位小数避免 micro_usd 截断丢精度
  const fxAdopted = computeAdoptedPriceInputs(
    { suggested_price_minor: 165000, suggested_price_micro_usd: 10_377_359 },
    'FX_FROM_USD',
    0,
    '50000',
    '10.00',
  );
  assert.equal(fxAdopted.nextLocalDisplay, '165000');
  assert.equal(fxAdopted.nextBaseUSD, '10.377359');
});

test('Admin RBAC hasPerm、金额格式化与 3 语词典键齐平', () => {
  const normalOp: Operator = {
    id: '1001',
    username: 'ops_th',
    display_name: 'TH Ops',
    status: 'ACTIVE',
    is_super_admin: false,
    allowed_sites: ['TH'],
    preferred_locale: 'zh-Hans',
  };
  const superOp: Operator = { ...normalOp, is_super_admin: true };

  assert.equal(hasPerm(null, ['pack:studio:write'], 'pack:studio:write'), false);
  assert.equal(hasPerm(normalOp, ['pack:studio:read'], 'pack:studio:write'), false);
  assert.equal(hasPerm(normalOp, ['pack:studio:write'], 'pack:studio:write'), true);
  assert.equal(hasPerm(superOp, [], 'pack:studio:publish'), true);

  assert.equal(formatMinor(undefined, 2), '—');
  assert.equal(formatMinor(123450, 2), '1,234.50');
  assert.equal(formatMinor(165000, 0), '165,000');
  assert.equal(formatPctFromWeight(500_000), '0.5000%');
  assert.equal(formatPctFromWeight(100_000_000), '100.0000%');

  const zhHansKeys = Object.keys(zhHansDict).sort();
  const zhHantKeys = Object.keys(zhHantDict).sort();
  const enKeys = Object.keys(enDict).sort();
  assert.deepEqual(zhHantKeys, zhHansKeys);
  assert.deepEqual(enKeys, zhHansKeys);
});
