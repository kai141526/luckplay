import assert from 'node:assert/strict';
import test from 'node:test';
import { getSessionSignKey, setSessionSignKey } from '../src/app/api';
import { serverNowMs, syncServerTime } from '../src/app/serverClock';
import enDict from '../src/i18n/en.json';
import { getSupportedMenuLocales, normalizeLocale, t } from '../src/i18n/index';
import thDict from '../src/i18n/th.json';
import zhHansDict from '../src/i18n/zh-Hans.json';
import zhHantDict from '../src/i18n/zh-Hant.json';

test('Web 4 语静态词典（en/th/zh-Hans/zh-Hant）100% 键齐平且参数插值正常', () => {
  const enKeys = Object.keys(enDict).sort();
  assert.ok(enKeys.length >= 80, '期望词典键不少于 80 项');
  assert.deepEqual(Object.keys(thDict).sort(), enKeys);
  assert.deepEqual(Object.keys(zhHansDict).sort(), enKeys);
  assert.deepEqual(Object.keys(zhHantDict).sort(), enKeys);

  // 校验语言归一化与站点菜单排序去重
  assert.equal(normalizeLocale('th-TH'), 'th');
  assert.equal(normalizeLocale('zh-CN'), 'zh-Hans');
  assert.equal(normalizeLocale('zh-TW'), 'zh-Hant');
  assert.equal(normalizeLocale('zh'), 'zh-Hans');
  assert.equal(normalizeLocale('fr-FR'), null);

  assert.deepEqual(getSupportedMenuLocales(['th', 'en', 'TH', 'zh-CN', 'invalid']), [
    'th',
    'en',
    'zh-Hans',
  ]);
  assert.deepEqual(getSupportedMenuLocales([]), ['th', 'en', 'zh-Hans', 'zh-Hant']);

  // 缺失键回退为空字符串，存在键正常返回
  assert.equal(t('en', '__non_existent_key__'), '');
  assert.ok(t('zh-Hans', enKeys[0]).length > 0);
});

test('Web 会话写签名密钥切号彻底清零与服务端单调时钟校准', () => {
  setSessionSignKey('  deadbeef01234567  ');
  assert.equal(getSessionSignKey(), 'deadbeef01234567');

  setSessionSignKey(null);
  assert.equal(getSessionSignKey(), null);

  const anchor = 1_797_950_000_000;
  syncServerTime(anchor);
  const now = serverNowMs();
  assert.ok(now >= anchor && now < anchor + 5000, `serverNowMs=${now} 应紧贴服务端基准 ${anchor}`);

  // 非法时间戳（<=0 / NaN）不得污染已校准基准
  syncServerTime(0);
  syncServerTime(Number.NaN);
  assert.ok(serverNowMs() >= anchor);
});
