import test from 'node:test';
import assert from 'node:assert/strict';
import { PIXEL_AVATAR_PRESETS, renderPixelAvatarDataURI } from '../src/modules/profile/pixelAvatars';

test('S7.3 provides exactly 20 deterministic built-in pixel SVG avatars (px-01..px-20)', () => {
  assert.equal(PIXEL_AVATAR_PRESETS.length, 20);
  assert.equal(PIXEL_AVATAR_PRESETS[0].id, 'px-01');
  assert.equal(PIXEL_AVATAR_PRESETS[19].id, 'px-20');
  const uri1 = renderPixelAvatarDataURI('px-01');
  const uri2 = renderPixelAvatarDataURI('px-20');
  assert.ok(uri1.startsWith('data:image/svg+xml;utf8,'));
  assert.notEqual(uri1, uri2);
});
