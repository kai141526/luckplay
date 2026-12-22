import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  GRADING_AGENCIES,
  SLAB_VARIANT_KEYS,
  SlabCardView,
  buildRedactedLabelModel,
  getAllowedLabels,
  getPsaPaperAssetUrl,
  getSlabPlateAssetUrl,
  renderBackLabelSvg,
  renderFrontLabelSvg,
  resolveSlabVariant,
} from '../src/slab';
import {
  CUSTOM_MEDIA_TEMPLATE_CODE,
  DEFAULT_SAFE_TEMPLATE_CODE,
  PACK_TEMPLATE_CATALOG,
  PACK_TEXTURE_HEIGHT,
  PACK_TEXTURE_WIDTH,
  PackCoverView,
  createPackTextureCanvas,
  getPresetCoverLayers,
  queryPackTemplates,
  resolvePackTemplate,
  sampleProceduralColor,
} from '../src/pack';
import {
  listUnboxContainers,
  mountFoilPouchGL,
  resolveUnboxContainer,
  sampleUnboxTimeline,
} from '../src/containers';

// ============================================================
// S2.0a · Slab Domain Tests
// ============================================================

test('S2.0a: all 6 agencies and 12 photographic variants resolve deterministically & assets exist', () => {
  assert.equal(GRADING_AGENCIES.length, 6);
  assert.equal(SLAB_VARIANT_KEYS.length, 12);

  const cases: Array<{
    input: Parameters<typeof resolveSlabVariant>[0];
    expectedVariant: string;
  }> = [
    { input: { gradeEntity: 'PSA', gradeScore: '10', gradeLabel: 'Standard' }, expectedVariant: 'psa' },
    { input: { gradeEntity: 'BGS', gradeScore: '10', gradeLabel: 'Black' }, expectedVariant: 'black' },
    { input: { gradeEntity: 'BGS', gradeScore: '10', gradeLabel: 'Gold' }, expectedVariant: 'gold' },
    { input: { gradeEntity: 'BGS', gradeScore: '9.5', gradeLabel: 'Gold' }, expectedVariant: 'gem' },
    { input: { gradeEntity: 'BGS', gradeScore: '9', gradeLabel: 'Silver' }, expectedVariant: 'silver' },
    { input: { gradeEntity: 'CGC', gradeScore: '10', gradeLabel: 'Standard' }, expectedVariant: 'standard' },
    { input: { gradeEntity: 'CGC', gradeScore: '10', gradeLabel: 'Pristine' }, expectedVariant: 'pristine' },
    { input: { gradeEntity: 'CGC', gradeScore: '10', gradeLabel: 'Perfect' }, expectedVariant: 'perfect' },
    { input: { gradeEntity: 'SGC', gradeScore: '10', gradeLabel: 'Standard' }, expectedVariant: 'sgc' },
    { input: { gradeEntity: 'SGC', gradeScore: '10', gradeLabel: 'Pristine' }, expectedVariant: 'sgc10' },
    { input: { gradeEntity: 'TAG', gradeScore: '10', gradeLabel: 'Standard' }, expectedVariant: 'tag' },
    { input: { gradeEntity: 'ARS', gradeScore: '10+', gradeLabel: 'Standard' }, expectedVariant: 'ars' },
  ];

  const seenVariants = new Set<string>();
  for (const tc of cases) {
    const res = resolveSlabVariant(tc.input);
    assert.equal(res.mode, 'AUTO_SLAB');
    assert.equal(res.isNeutralFallback, false);
    assert.equal(res.variant, tc.expectedVariant);
    seenVariants.add(tc.expectedVariant);
  }
  assert.equal(seenVariants.size, 12);

  // Verify every WebP plate (24 files) + psa-paper.webp exists on disk
  for (const v of SLAB_VARIANT_KEYS) {
    assert.equal(fs.existsSync(fileURLToPath(getSlabPlateAssetUrl(v, false))), true, `missing front ${v}`);
    assert.equal(fs.existsSync(fileURLToPath(getSlabPlateAssetUrl(v, true))), true, `missing back ${v}`);
  }
  assert.equal(fs.existsSync(fileURLToPath(getPsaPaperAssetUrl())), true, 'missing psa-paper.webp');
});

test('S2.0a: cascading label helper and neutral gray fallback on ambiguous/invalid grades', () => {
  assert.deepEqual(getAllowedLabels('BGS', '10'), ['Black', 'Gold']);
  assert.deepEqual(getAllowedLabels('CGC', '10'), ['Standard', 'Pristine', 'Perfect']);
  assert.deepEqual(getAllowedLabels('PSA', '10'), ['Standard']);
  assert.deepEqual(getAllowedLabels('ARS', '10+'), ['Standard']);

  // BGS 10 without Black/Gold MUST degrade to neutral fallback (never guess Black/Gold)
  const bgs10Ambiguous = resolveSlabVariant({ gradeEntity: 'BGS', gradeScore: '10' });
  assert.equal(bgs10Ambiguous.variant, null);
  assert.equal(bgs10Ambiguous.isNeutralFallback, true);
  assert.equal(bgs10Ambiguous.gradeLabel, 'Unconfirmed');

  // CGC 9.5 without explicit Standard is ambiguous -> neutral fallback
  const cgc95Ambiguous = resolveSlabVariant({ gradeEntity: 'CGC', gradeScore: '9.5' });
  assert.equal(cgc95Ambiguous.variant, null);
  assert.equal(cgc95Ambiguous.isNeutralFallback, true);

  // Unknown gradeLabel -> neutral fallback
  const badLabel = resolveSlabVariant({ gradeEntity: 'PSA', gradeScore: '10', gradeLabel: 'MYTHIC_GOLD' });
  assert.equal(badLabel.variant, null);
  assert.equal(badLabel.isNeutralFallback, true);

  // Neutral SVG renders #e9edf0 fallback and REDACTED text
  const svg = renderFrontLabelSvg({ title: 'Charizard', year: '2024', series: 'SV4a' }, bgs10Ambiguous);
  assert.match(svg, /data-sample="neutral"/);
  assert.match(svg, /REDACTED/);
});

test('S2.0a: DIRECT_PHOTO never overlays a slab even when grade fields are present', () => {
  const res = resolveSlabVariant({
    renderMode: 'DIRECT_PHOTO',
    gradeEntity: 'PSA',
    gradeScore: '10',
    gradeLabel: 'Standard',
  });
  assert.equal(res.mode, 'DIRECT_PHOTO');
  assert.equal(res.variant, null);
  assert.equal(res.isNeutralFallback, false);
});

test('S2.0a: redacted SVG label strictly filters certificate numbers and subgrades', () => {
  const resolved = resolveSlabVariant({ gradeEntity: 'BGS', gradeScore: '10', gradeLabel: 'Black' });
  // Simulate accidental caller passing extra cert_number & embedding cert/subgrades in title
  const dirtyInput = {
    title: 'Umbreon VMAX CERT #99887766 SUBGRADES 10/10/10/10',
    year: '2021',
    series: 'Evolving Skies',
    printing: 'Alt Art 215/203',
    cert_number: 'SECRET-CERT-424242',
    subgrades: '10/10/10/10',
  } as unknown as Parameters<typeof renderFrontLabelSvg>[0];

  const model = buildRedactedLabelModel(dirtyInput, resolved);
  assert.equal(model.name.includes('99887766'), false);
  assert.equal(model.name.includes('SUBGRADES'), false);

  const frontSvg = renderFrontLabelSvg(dirtyInput, resolved);
  const backSvg = renderBackLabelSvg(dirtyInput, resolved);
  assert.match(frontSvg, /REDACTED/);
  assert.equal(frontSvg.includes('99887766'), false);
  assert.equal(frontSvg.includes('SECRET-CERT-424242'), false);
  assert.equal(frontSvg.includes('SUBGRADES'), false);
  assert.equal(backSvg.includes('SECRET-CERT-424242'), false);
});

test('S2.0a + S2.0b React components render SlabCardView & PackCoverView accurately', () => {
  // 1. DIRECT_PHOTO must NOT render slab shell or SVG label, and no flip button when backImageUrl is missing
  const directHtml = renderToStaticMarkup(
    React.createElement(SlabCardView, {
      frontImageUrl: 'https://cdn.example.com/raw.webp',
      renderMode: 'DIRECT_PHOTO',
      gradeEntity: 'PSA',
      gradeScore: '10',
      title: 'Pikachu Box',
    }),
  );
  assert.match(directHtml, /data-render-mode="DIRECT_PHOTO"/);
  assert.equal(directHtml.includes('lp-photo'), false);
  assert.equal(directHtml.includes('lp-slab-flip-btn'), false);

  // 2. AUTO_SLAB with backImageUrl renders photographic plate, redacted SVG, and flip button
  const slabHtml = renderToStaticMarkup(
    React.createElement(SlabCardView, {
      frontImageUrl: 'https://cdn.example.com/front.webp',
      backImageUrl: 'https://cdn.example.com/back.webp',
      renderMode: 'AUTO_SLAB',
      gradeEntity: 'PSA',
      gradeScore: '10',
      gradeLabel: 'Standard',
      title: 'Charizard ex',
      year: '2024',
      series: 'SV4a',
    }),
  );
  assert.match(slabHtml, /data-render-mode="AUTO_SLAB"/);
  assert.match(slabHtml, /data-photo="psa"/);
  assert.match(slabHtml, /lp-psa-paper/);
  assert.match(slabHtml, /REDACTED/);
  assert.match(slabHtml, /lp-slab-flip-btn/);

  // 3. PackCoverView renders CUSTOM_MEDIA and 0..3 foreground layers cleanly
  const packHtml = renderToStaticMarkup(
    React.createElement(PackCoverView, {
      config: {
        templateCode: CUSTOM_MEDIA_TEMPLATE_CODE,
        customMediaUrl: 'https://cdn.example.com/pack.webp',
        title: 'TH Starter',
        layers: [{ skuId: '1', img: 'https://cdn.example.com/chase.webp', x: 50, y: 60 }],
      },
    }),
  );
  assert.match(packHtml, /data-template-code="CUSTOM_MEDIA"/);
  assert.match(packHtml, /https:\/\/cdn\.example\.com\/pack\.webp/);
  assert.match(packHtml, /https:\/\/cdn\.example\.com\/chase\.webp/);
});

// ============================================================
// S2.0b · Pack Template Catalog, Composer & WebGL Container Tests
// ============================================================

test('S2.0b: PACK_TEMPLATE_CATALOG has 200 unique codes and all 200 3D asset files exist on disk', () => {
  assert.equal(PACK_TEMPLATE_CATALOG.length, 200);
  const codes = new Set(PACK_TEMPLATE_CATALOG.map((item) => item.code));
  assert.equal(codes.size, 200);

  const studioItems = PACK_TEMPLATE_CATALOG.filter((i) => i.category === '3D_STUDIO');
  const proceduralItems = PACK_TEMPLATE_CATALOG.filter((i) => i.category === 'PROCEDURAL');
  assert.equal(studioItems.length, 100);
  assert.equal(proceduralItems.length, 100);

  for (const item of studioItems) {
    assert.equal(fs.existsSync(fileURLToPath(item.coverUrl)), true, `missing 3D cover ${item.code}`);
    assert.equal(fs.existsSync(fileURLToPath(item.thumbUrl)), true, `missing 3D thumb ${item.code}`);
  }

  // Spot check procedural color sampling stays bounded
  for (const item of proceduralItems) {
    assert.ok(item.procedural);
    const rgb = sampleProceduralColor(item.procedural, 0.5, 0.5);
    assert.equal(rgb.length, 3);
    assert.equal(Number.isFinite(rgb[0]) && Number.isFinite(rgb[1]) && Number.isFinite(rgb[2]), true);
  }
});

test('S2.0b: queryPackTemplates filters, paginates, and hides deprecated by default while resolvePackTemplate preserves them', () => {
  const simulatedCatalog = PACK_TEMPLATE_CATALOG.map((item) =>
    item.code === 'pkm-kyoto-t1' ? { ...item, deprecated: true } : item,
  );

  // Default query hides deprecated
  const withoutDep = queryPackTemplates({ ipCode: 'PKM', pageSize: 100 }, simulatedCatalog);
  assert.equal(withoutDep.total, 49);
  assert.equal(withoutDep.items.some((i) => i.code === 'pkm-kyoto-t1'), false);

  // includeDeprecated reveals it
  const withDep = queryPackTemplates({ ipCode: 'PKM', includeDeprecated: true, pageSize: 20, page: 1 }, simulatedCatalog);
  assert.equal(withDep.total, 50);
  assert.equal(withDep.items.length, 20);
  assert.equal(withDep.totalPages, 3);

  // Historical deprecated pack STILL resolves directly without falling back
  const resolvedDep = resolvePackTemplate('pkm-kyoto-t1', simulatedCatalog);
  assert.equal(resolvedDep.isFallback, false);
  assert.equal(resolvedDep.template.code, 'pkm-kyoto-t1');
  assert.equal(resolvedDep.template.deprecated, true);

  // Legacy alias resolves cleanly
  const resolvedLegacy = resolvePackTemplate('obsidian-gold');
  assert.equal(resolvedLegacy.isFallback, false);
  assert.equal(resolvedLegacy.template.code, 'lux-obsidian-24k');

  // Unknown random code safely degrades without throwing
  const resolvedUnknown = resolvePackTemplate('non-existent-template-xyz-999');
  assert.equal(resolvedUnknown.isFallback, true);
  assert.equal(resolvedUnknown.template.code, DEFAULT_SAFE_TEMPLATE_CODE);

  // CUSTOM_MEDIA resolves to custom descriptor
  const resolvedCustom = resolvePackTemplate(CUSTOM_MEDIA_TEMPLATE_CODE);
  assert.equal(resolvedCustom.isCustomMedia, true);
  assert.equal(resolvedCustom.isFallback, false);
});

test('S2.0b: preset foreground cover layers clamp to 0..3 and container registry reserves future slots', () => {
  const sampleCards = [
    { skuId: '1', img: '/a.png' },
    { skuId: '2', img: '/b.png' },
    { skuId: '3', img: '/c.png' },
    { skuId: '4', img: '/d.png' },
  ];
  assert.equal(getPresetCoverLayers(sampleCards, 0).length, 0);
  assert.equal(getPresetCoverLayers(sampleCards, 1).length, 1);
  assert.equal(getPresetCoverLayers(sampleCards, 2).length, 2);
  assert.equal(getPresetCoverLayers(sampleCards, 3).length, 3);

  const containers = listUnboxContainers();
  assert.equal(containers.some((c) => c.type === 'FOIL_POUCH' && c.supported), true);
  assert.equal(containers.some((c) => c.type === 'MYSTERY_BOX' && !c.supported), true);
  // Requesting an unimplemented slot safely resolves to FOIL_POUCH fallback
  assert.equal(resolveUnboxContainer('MYSTERY_BOX').type, 'FOIL_POUCH');
});

test('S2.0b: CUSTOM_MEDIA 512x740 canvas composition and 20x WebGL mount/destroy release zero-leak check', () => {
  let activeContexts = 0;
  let lostContextCalls = 0;

  // Lightweight headless DOM + WebGL2 mock to verify exact resource lifecycle & WEBGL_lose_context calls
  const createMockGL = () => {
    activeContexts += 1;
    let lost = false;
    return {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      ACTIVE_UNIFORMS: 5,
      ARRAY_BUFFER: 6,
      STATIC_DRAW: 7,
      FLOAT: 8,
      TEXTURE_2D: 9,
      TEXTURE_MIN_FILTER: 10,
      TEXTURE_MAG_FILTER: 11,
      TEXTURE_WRAP_S: 12,
      TEXTURE_WRAP_T: 13,
      LINEAR: 14,
      LINEAR_MIPMAP_LINEAR: 15,
      CLAMP_TO_EDGE: 16,
      RGBA: 17,
      RGBA8: 18,
      UNSIGNED_BYTE: 19,
      FRAMEBUFFER: 20,
      DRAW_FRAMEBUFFER: 21,
      READ_FRAMEBUFFER: 22,
      COLOR_ATTACHMENT0: 23,
      COLOR_BUFFER_BIT: 24,
      DEPTH_BUFFER_BIT: 25,
      DEPTH_TEST: 26,
      BLEND: 27,
      SRC_ALPHA: 28,
      ONE_MINUS_SRC_ALPHA: 29,
      ONE: 30,
      LEQUAL: 31,
      TRIANGLES: 32,
      createProgram: () => ({}),
      deleteProgram: () => {},
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      attachShader: () => {},
      deleteShader: () => {},
      linkProgram: () => {},
      getProgramParameter: (_p: unknown, pname: number) => (pname === 5 ? 0 : true),
      getProgramInfoLog: () => '',
      getActiveUniform: () => null,
      getUniformLocation: () => ({}),
      createVertexArray: () => ({}),
      deleteVertexArray: () => {},
      bindVertexArray: () => {},
      createBuffer: () => ({}),
      deleteBuffer: () => {},
      bindBuffer: () => {},
      bufferData: () => {},
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      vertexAttribDivisor: () => {},
      createTexture: () => ({}),
      deleteTexture: () => {},
      bindTexture: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      generateMipmap: () => {},
      createFramebuffer: () => ({}),
      deleteFramebuffer: () => {},
      bindFramebuffer: () => {},
      framebufferTexture2D: () => {},
      blitFramebuffer: () => {},
      viewport: () => {},
      clear: () => {},
      disable: () => {},
      enable: () => {},
      blendFunc: () => {},
      depthFunc: () => {},
      depthMask: () => {},
      useProgram: () => {},
      uniform1f: () => {},
      uniform1i: () => {},
      uniform2f: () => {},
      uniform2fv: () => {},
      uniformMatrix4fv: () => {},
      drawArrays: () => {},
      drawArraysInstanced: () => {},
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context'
          ? {
              loseContext: () => {
                if (!lost) {
                  lost = true;
                  activeContexts -= 1;
                  lostContextCalls += 1;
                }
              },
            }
          : null,
    };
  };

  const mockCtx2d = {
    fillStyle: '',
    globalAlpha: 1,
    fillRect: () => {},
    drawImage: () => {},
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    rect: () => {},
    clip: () => {},
    translate: () => {},
    rotate: () => {},
  };

  const makeMockCanvas = () => ({
    width: 0,
    height: 0,
    className: '',
    style: {} as Record<string, string>,
    setAttribute: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    remove: () => {},
    cloneNode: () => makeMockCanvas(),
    replaceWith: () => {},
    getContext: (type: string) => (type === 'webgl2' ? createMockGL() : mockCtx2d),
  });

  const prevDoc = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => (tag === 'canvas' ? makeMockCanvas() : {}),
  };

  try {
    // 1. Verify CUSTOM_MEDIA produces a 512x740 canvas
    const handle = createPackTextureCanvas({
      templateCode: CUSTOM_MEDIA_TEMPLATE_CODE,
      customMediaUrl: 'https://cdn.example.com/custom-cover.webp',
    });
    assert.equal(handle.canvas.width, PACK_TEXTURE_WIDTH);
    assert.equal(handle.canvas.height, PACK_TEXTURE_HEIGHT);
    handle.destroy();

    // 2. Open & close FOIL_POUCH WebGL2 stage 20 times consecutively -> zero context leak
    const fakeContainer = {
      clientWidth: 420,
      clientHeight: 640,
      prepend: () => {},
    } as unknown as HTMLElement;

    for (let i = 0; i < 20; i++) {
      const ctrl = mountFoilPouchGL(fakeContainer, {
        packConfig: {
          templateCode: CUSTOM_MEDIA_TEMPLATE_CODE,
          customMediaUrl: 'https://cdn.example.com/custom-cover.webp',
        },
      });
      assert.equal(ctrl.backend, 'webgl2');
      assert.equal(ctrl.disposed, false);
      ctrl.renderFrame(sampleUnboxTimeline(2.6, 3, false));
      ctrl.destroy();
      assert.equal(ctrl.disposed, true);
    }

    assert.equal(lostContextCalls, 20);
    assert.equal(activeContexts, 0);
  } finally {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDoc;
  }
});
