import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluatePasswordPolicy,
  formatMenuTitle,
  generateStrongPassword,
} from '../src/modules/sys-rbac/sysRbacApi.ts';

test('evaluatePasswordPolicy rejects weak passwords with per-rule breakdown', () => {
  const username = 'th_ops_somchai';

  // 少于 10 位
  const short = evaluatePasswordPolicy('Short1!ab', username);
  assert.equal(short.valid, false);
  assert.equal(short.rules.find((r) => r.key === 'len')?.ok, false);

  // 缺大写 / 缺小写 / 缺数字 / 缺符号
  assert.equal(evaluatePasswordPolicy('alllower123!', username).rules.find((r) => r.key === 'upper')?.ok, false);
  assert.equal(evaluatePasswordPolicy('ALLUPPER123!', username).rules.find((r) => r.key === 'lower')?.ok, false);
  assert.equal(evaluatePasswordPolicy('NoDigitsHere!!', username).rules.find((r) => r.key === 'digit')?.ok, false);
  assert.equal(evaluatePasswordPolicy('NoSymbols1234', username).rules.find((r) => r.key === 'sym')?.ok, false);

  // 弱密码黑名单与键盘序列
  assert.equal(evaluatePasswordPolicy('Admin@123456', username).valid, false);
  assert.equal(evaluatePasswordPolicy('Qwerty123!', username).valid, false);
  assert.equal(evaluatePasswordPolicy('Abcdefgh123!', username).valid, false);

  // 含用户名（大小写不敏感）
  const withUser = evaluatePasswordPolicy('Xxth_ops_somchai9!A', username);
  assert.equal(withUser.valid, false);
  assert.equal(withUser.rules.find((r) => r.key === 'user')?.ok, false);

  // 含空白字符 -> 长度规则失败
  assert.equal(evaluatePasswordPolicy('Has Space 1!Aa', username).rules.find((r) => r.key === 'len')?.ok, false);

  // 正常强密码通过
  assert.equal(evaluatePasswordPolicy('ThB#Ops_2026xY', username).valid, true);
  assert.equal(evaluatePasswordPolicy('Xy9!kQ2$vLmp', username).valid, true);

  // 前端规则与服务端 ValidatePasswordStrength 黑名单保持一致
  for (const banned of ['password123!', 'qwerty123!', 'luckplay@2026', 'welcome123!', 'test@123456']) {
    const res = evaluatePasswordPolicy(`${banned}A1`, username);
    const weakRule = res.rules.find((r) => r.key === 'weak');
    // 追加字符后可能不再整串命中黑名单，但纯黑名单串必须命中
    const exact = evaluatePasswordPolicy(banned, username);
    assert.equal(exact.rules.find((r) => r.key === 'weak')?.ok, false, `blacklist entry ${banned} must fail weak rule`);
    assert.ok(weakRule, 'weak rule must exist');
  }
});

test('generateStrongPassword always satisfies the policy', () => {
  const username = 'gen_pw_checker';
  for (let i = 0; i < 50; i += 1) {
    const pw = generateStrongPassword();
    const res = evaluatePasswordPolicy(pw, username);
    assert.equal(res.valid, true, `generated password ${pw} must pass policy: ${JSON.stringify(res.rules)}`);
    assert.ok(pw.length >= 10 && pw.length <= 64);
  }
});

test('formatMenuTitle resolves locale with zh-Hans / en fallback chain', () => {
  const titles = { 'zh-Hans': '管理员与权限管理', 'zh-Hant': '管理員與權限管理', en: 'Operators, Roles & Menus' };
  assert.equal(formatMenuTitle(titles, 'zh-Hant'), '管理員與權限管理');
  assert.equal(formatMenuTitle(titles, 'fr'), '管理员与权限管理'); // 未知语种回退 zh-Hans
  assert.equal(formatMenuTitle({ en: 'Only EN' }, 'zh-Hans'), 'Only EN'); // 缺 zh-Hans 回退 en
  assert.equal(formatMenuTitle(undefined, 'zh-Hans'), '');
  assert.equal(formatMenuTitle({}, 'zh-Hans'), '');
});
