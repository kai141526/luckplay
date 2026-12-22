import { createPackTextureCanvas } from '../pack/composer';
import { UNBOX_SHADERS } from './shaders';
import type { UnboxController, UnboxFrameState, UnboxMountOptions } from './types';

function clamp(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function seeded(): () => number {
  let n = 0x5041434b;
  return () => {
    n = (Math.imul(1664525, n) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}

function unit(v: readonly number[]): number[] {
  const len = Math.hypot(...v) || 1;
  return v.map((x) => x / len);
}

function faceNormal(a: readonly number[], b: readonly number[], c: readonly number[]): number[] {
  const [x, y, z] = b.map((v, i) => v - a[i]);
  const [u, v, w] = c.map((n, i) => n - a[i]);
  return unit([y * w - z * v, z * u - x * w, x * v - y * u]);
}

function cutPoly(poly: number[][], nx: number, ny: number, mid: number): number[][] {
  const out: number[][] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const a = p[0] * nx + p[1] * ny - mid;
    const b = q[0] * nx + q[1] * ny - mid;
    if (a <= 0) out.push(p);
    if ((a <= 0) !== (b <= 0)) {
      out.push(p.map((n, j) => n + ((q[j] - n) * a) / (a - b)));
    }
  });
  return out;
}

function buildFoilMesh(rng: () => number): number[] {
  const out: number[] = [];
  const sites = Array.from({ length: 44 }, (_, i) => [
    ((i % 4 + 0.15 + 0.7 * rng()) / 4 - 0.5) * 0.84,
    ((Math.floor(i / 4) + 0.1 + 0.8 * rng()) / 11 - 0.5) * 1.22,
  ]);

  function skin([x, y]: number[], sign: number, inset: number): number[] {
    const bulge = Math.max(0, 1 - (x / 0.42) ** 2) * Math.max(0, 1 - (y / 0.61) ** 2);
    const z = Math.max(0.0015, 0.0065 + 0.044 * bulge - inset);
    return [x * (0.94 + 0.06 * (y / 0.61) ** 4), y, sign * z];
  }

  for (const site of sites) {
    let poly: number[][] = [
      [-0.42, -0.61],
      [0.42, -0.61],
      [0.42, 0.61],
      [-0.42, 0.61],
    ];
    for (const s of sites) {
      if (s === site) continue;
      const nx = s[0] - site[0];
      const ny = s[1] - site[1];
      poly = cutPoly(poly, nx, ny, (nx * (site[0] + s[0]) + ny * (site[1] + s[1])) / 2);
    }
    if (poly.length === 0) continue;
    const center = [0, 1].map((j) => poly.reduce((v, p) => v + p[j], 0) / poly.length);
    const dir = unit([center[0], center[1]]);

    for (const sign of [1, -1]) {
      const speed = 0.55 + rng() * 1.75;
      const motion = [
        ...center,
        dir[0] * speed,
        dir[1] * speed,
        sign * (0.32 + rng() * 0.95),
        ...unit([rng() - 0.5, rng() - 0.5, rng() - 0.5]),
        (rng() - 0.5) * 9.8,
      ];
      const pushVert = (p: number[], inset: number, norm: number[], edge: number, isBackSide: boolean) => {
        const xyz = skin(p, sign, inset);
        const uv = [0.5 + (xyz[0] / 0.84) * 0.95, 0.5 - (xyz[1] / 1.22) * 0.94];
        out.push(...xyz, ...norm, ...uv, ...motion, isBackSide ? -edge - 0.0001 : edge);
      };
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const distance = Math.abs(dx * (center[1] - a[1]) - dy * (center[0] - a[0])) / (Math.hypot(dx, dy) || 1);
        const nOut = (p: number[]) => unit([p[0] * 0.36, p[1] * 0.19, sign]);
        const nIn = (p: number[]) => unit([-p[0] * 0.36, -p[1] * 0.19, -sign]);
        for (const p of [center, a, b]) pushVert(p, 0, nOut(p), p === center ? distance : 0, false);
        for (const p of [center, b, a]) pushVert(p, 0.0022, nIn(p), p === center ? distance : 0, true);
        const onRim =
          (Math.abs(a[0]) > 0.414 && Math.abs(b[0]) > 0.414) ||
          (Math.abs(a[1]) > 0.604 && Math.abs(b[1]) > 0.604);
        if (onRim && sign === 1) {
          const rn = unit([dy, -dx, 0]);
          const rimPairs: readonly [number[], number][] = [
            [a, 1], [b, 1], [a, -1],
            [a, -1], [b, 1], [b, -1],
          ];
          for (const [p, sgn] of rimPairs) {
            const xyz = skin(p, sgn, 0);
            const uv = [0.5 + (xyz[0] / 0.84) * 0.95, 0.5 - (xyz[1] / 1.22) * 0.94];
            out.push(...xyz, ...rn, ...uv, ...motion, 0);
          }
        }
      });
    }
  }
  return out;
}

function buildGemsMesh(rng: () => number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 36; i++) {
    const angle = ((i + rng()) * 2 * Math.PI) / 36;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    const width = 0.014 + 0.034 * rng();
    const height = width * (1.5 + rng() * 1.9);
    const thin = width * 0.14;
    const speed = 0.6 + rng() * 2.25;
    const motion = [
      x * 0.34, y * 0.5, 0.01,
      x * speed, y * speed, (rng() - 0.44) * 1.9,
      ...unit([rng() - 0.5, rng() - 0.5, rng() - 0.5]),
      (rng() - 0.5) * 12,
    ];
    const ring = [
      [-width, 0, 0],
      [0, 0, thin],
      [width * 0.85, 0, 0],
      [0, 0, -thin],
    ];
    ring.forEach((a, j) => {
      const b = ring[(j + 1) % 4];
      for (const tip of [[0.16 * width, height, 0], [-0.08 * width, -height * 0.62, 0]]) {
        const normal = faceNormal(a, b, tip);
        for (const p of [a, b, tip]) out.push(...p, ...normal, ...motion);
      }
    });
  }
  return out;
}

interface GLProgramBundle {
  prog: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface GLMeshBundle {
  vao: WebGLVertexArrayObject;
  count: number;
}

/**
 * Mounts a single WebGL2 FOIL_POUCH unboxing theater into `container`.
 * Strictly tracks all GPU objects and invokes `WEBGL_lose_context.loseContext()` on `destroy()`
 * to guarantee zero WebGL context leaks across repeated preview open/close cycles.
 */
export function mountFoilPouchGL(container: HTMLElement, options: UnboxMountOptions): UnboxController {
  let canvas = document.createElement('canvas');
  canvas.className = 'lp-unbox-gl-canvas';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.setAttribute('aria-hidden', 'true');
  container.prepend(canvas);

  let gl: WebGL2RenderingContext | null = null;
  let ctx2d: CanvasRenderingContext2D | null = null;
  let last: UnboxFrameState | null = null;
  let disposed = false;
  let w = 1;
  let h = 1;
  let dpr = 1;

  let tex: WebGLTexture | null = null;
  let env: WebGLTexture | null = null;
  let fbo: WebGLFramebuffer | null = null;
  let world: GLProgramBundle | null = null;
  let core: GLProgramBundle | null = null;
  let shell: GLProgramBundle | null = null;
  let glass: GLProgramBundle | null = null;
  let bits: GLProgramBundle | null = null;
  let foil: GLMeshBundle | null = null;
  let gemsVA: GLMeshBundle | null = null;
  let particles: GLMeshBundle | null = null;

  const cleanup: Array<() => void> = [];
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const limited = (nav?.hardwareConcurrency ?? 8) <= 4 || (nav?.deviceMemory ?? 8) <= 4;
  const pixelRatio = (ratio: number) => Math.min(ratio, limited ? 1 : 2, (limited ? 960 : 1600) / Math.max(w, h));

  const surface = createPackTextureCanvas(options.packConfig, () => {
    if (disposed) return;
    if (gl && tex) {
      try {
        uploadTexture();
      } catch {
        switchTo2DFallback();
        resize();
      }
    }
    if (last) renderFrame(last);
  });

  function compileProgram(ctx: WebGL2RenderingContext, vsSrc: string, fsSrc: string): GLProgramBundle {
    const prog = ctx.createProgram();
    if (!prog) throw new Error('WebGL2 createProgram failed');
    cleanup.push(() => ctx.deleteProgram(prog));
    for (const [type, src] of [[ctx.VERTEX_SHADER, vsSrc], [ctx.FRAGMENT_SHADER, fsSrc]] as const) {
      const sh = ctx.createShader(type);
      if (!sh) throw new Error('WebGL2 createShader failed');
      ctx.shaderSource(sh, src);
      ctx.compileShader(sh);
      if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
        const log = ctx.getShaderInfoLog(sh) || 'Shader compile error';
        ctx.deleteShader(sh);
        throw new Error(log);
      }
      ctx.attachShader(prog, sh);
      ctx.deleteShader(sh);
    }
    ctx.linkProgram(prog);
    if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) {
      throw new Error(ctx.getProgramInfoLog(prog) || 'Program link error');
    }
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const count = Number(ctx.getProgramParameter(prog, ctx.ACTIVE_UNIFORMS) ?? 0);
    for (let i = 0; i < count; i++) {
      const info = ctx.getActiveUniform(prog, i);
      if (info) uniforms[info.name] = ctx.getUniformLocation(prog, info.name);
    }
    return { prog, uniforms };
  }

  function createMesh(ctx: WebGL2RenderingContext, values: number[], layout: number[], divisor = 0): GLMeshBundle {
    const vao = ctx.createVertexArray();
    const buf = ctx.createBuffer();
    if (!vao || !buf) throw new Error('WebGL2 VAO/buffer allocation failed');
    cleanup.push(() => ctx.deleteVertexArray(vao));
    cleanup.push(() => ctx.deleteBuffer(buf));
    ctx.bindVertexArray(vao);
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array(values), ctx.STATIC_DRAW);
    const stride = layout.reduce((a, b) => a + b, 0);
    let offset = 0;
    layout.forEach((n, i) => {
      ctx.enableVertexAttribArray(i);
      ctx.vertexAttribPointer(i, n, ctx.FLOAT, false, stride * 4, offset * 4);
      ctx.vertexAttribDivisor(i, divisor);
      offset += n;
    });
    ctx.bindVertexArray(null);
    return { vao, count: values.length / stride };
  }

  function createTexture(ctx: WebGL2RenderingContext, minFilter: number): WebGLTexture {
    const tx = ctx.createTexture();
    if (!tx) throw new Error('WebGL2 createTexture failed');
    cleanup.push(() => ctx.deleteTexture(tx));
    ctx.bindTexture(ctx.TEXTURE_2D, tx);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, minFilter);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);
    return tx;
  }

  function uploadTexture(): void {
    if (!gl || !tex) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, surface.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  function releaseGLResources(): void {
    while (cleanup.length > 0) {
      const fn = cleanup.pop();
      try {
        fn?.();
      } catch {
        // Ignore cleanup errors on already-lost context
      }
    }
  }

  function switchTo2DFallback(): void {
    const old = canvas;
    old.removeEventListener('webglcontextlost', handleContextLost);
    const nextCanvas = old.cloneNode(false) as HTMLCanvasElement;
    old.replaceWith(nextCanvas);
    canvas = nextCanvas;
    if (gl) {
      releaseGLResources();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    gl = null;
    ctx2d = canvas.getContext('2d');
  }

  function handleContextLost(e: Event): void {
    e.preventDefault();
    if (!disposed) {
      switchTo2DFallback();
      resize();
      if (last) renderFrame(last);
    }
  }

  try {
    const maybeGL = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    });
    if (!maybeGL) {
      switchTo2DFallback();
    } else {
      gl = maybeGL;
      world = compileProgram(gl, UNBOX_SHADERS.SCREEN_VS, UNBOX_SHADERS.WORLD_FS);
      core = compileProgram(gl, UNBOX_SHADERS.SCREEN_VS, UNBOX_SHADERS.CORE_FS);
      shell = compileProgram(gl, UNBOX_SHADERS.PACK_VS, UNBOX_SHADERS.PACK_FS);
      glass = compileProgram(gl, UNBOX_SHADERS.SHARD_VS, UNBOX_SHADERS.SHARD_FS);
      bits = compileProgram(gl, UNBOX_SHADERS.PARTICLE_VS, UNBOX_SHADERS.PARTICLE_FS);

      const rng = seeded();
      foil = createMesh(gl, buildFoilMesh(rng), [3, 3, 2, 2, 3, 3, 1, 1]);
      gemsVA = createMesh(gl, buildGemsMesh(rng), [3, 3, 3, 3, 3, 1]);
      particles = createMesh(gl, Array.from({ length: 260 * 4 }, rng), [4], 1);
      tex = createTexture(gl, gl.LINEAR_MIPMAP_LINEAR);
      uploadTexture();
      env = createTexture(gl, gl.LINEAR);
      fbo = gl.createFramebuffer();
      if (fbo) {
        const fb = fbo;
        const ctxRef = gl;
        cleanup.push(() => ctxRef.deleteFramebuffer(fb));
      }
      canvas.addEventListener('webglcontextlost', handleContextLost);
    }
  } catch {
    switchTo2DFallback();
  }

  function resize(width = container.clientWidth || 360, height = container.clientHeight || 520, ratio = (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1): void {
    w = Math.max(1, width);
    h = Math.max(1, height);
    dpr = pixelRatio(ratio);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    if (gl && env && fbo) {
      gl.bindTexture(gl.TEXTURE_2D, env);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, Math.max(1, canvas.width >> 1), Math.max(1, canvas.height >> 1), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, env, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  const observer =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          resize();
          if (options.onResize) options.onResize();
          else if (last) renderFrame(last);
        })
      : null;
  observer?.observe(container);
  resize();

  function render2DFallback(s: UnboxFrameState): void {
    if (!ctx2d) return;
    const W = canvas.width;
    const H = canvas.height;
    const x = W / 2;
    const y = H * 0.485;
    const m = s.packMat;
    ctx2d.fillStyle = '#030508';
    ctx2d.fillRect(0, 0, W, H);

    const palettes: readonly [number, number, number][] = [
      [58, 126, 137],
      [56, 90, 176],
      [138, 52, 110],
      [154, 112, 52],
    ];
    const pal = palettes[s.tierIdx] ?? palettes[0];
    const studio = `rgb(${[26, 58, 68].map((v, i) => Math.round(v + (pal[i] - v) * s.tierMix)).join(',')})`;
    const glow = ctx2d.createRadialGradient(x, s.spotAmt ? 0 : y, 0, x, s.spotAmt ? 0 : y, H * 0.76);
    glow.addColorStop(0, s.spotAmt ? studio : '#ffe3a1');
    glow.addColorStop(1, 'transparent');
    ctx2d.globalAlpha = clamp(s.spotAmt + s.burstAmt);
    ctx2d.fillStyle = glow;
    ctx2d.fillRect(0, 0, W, H);

    if (s.t < 4.5) {
      ctx2d.save();
      ctx2d.translate(x, y - (m[13] * H * 0.725) / -m[14]);
      ctx2d.rotate(-s.coreTilt);
      const sc = (H * 0.725) / -m[14];
      const pw = Math.max(0.025, Math.abs(m[0])) * 0.84 * sc;
      const ph = 1.22 * sc * Math.hypot(m[4], m[5], m[6]);
      ctx2d.globalAlpha = clamp(s.packLight * (1 - s.explode));
      ctx2d.drawImage(surface.canvas, -pw / 2, -ph / 2, pw, ph);
      ctx2d.restore();
    }
    ctx2d.globalAlpha = 1;
  }

  function renderFrame(s: UnboxFrameState): void {
    if (disposed) return;
    last = s;
    if (!gl || !world || !core || !shell || !glass || !bits || !foil || !gemsVA || !particles || !tex || !env || !fbo) {
      render2DFallback(s);
      return;
    }

    const W = canvas.width;
    const H = canvas.height;
    const ew = Math.max(1, W >> 1);
    const eh = Math.max(1, H >> 1);
    const f = (loc: WebGLUniformLocation | null, v: number) => {
      if (loc) gl!.uniform1f(loc, v);
    };
    const use = (bundle: GLProgramBundle) => {
      gl!.useProgram(bundle.prog);
      f(bundle.uniforms.uAspect, w / h);
    };
    const tri = () => {
      gl!.bindVertexArray(null);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    };

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, ew, eh);
    use(world);
    f(world.uniforms.uT, s.t);
    f(world.uniforms.uIgnition, s.ignition);
    f(world.uniforms.uRelease, s.release);
    f(world.uniforms.uFlip, s.flip);
    f(world.uniforms.uBurstAmt, s.burstAmt);
    f(world.uniforms.uBloomAmt, s.bloomAmt);
    f(world.uniforms.uSpotAmt, s.spotAmt);
    f(world.uniforms.uFloorGlow, s.floorGlow);
    f(world.uniforms.uFloorY, s.floorY ?? 0.79);
    gl.uniform2fv(world.uniforms.uCardHalf, s.cardHalf ?? [0.12, 0.195]);
    f(world.uniforms.uCaptionHalf, s.captionHalf ?? 0.06);
    f(world.uniforms.uCaption, s.beatAlpha);
    f(world.uniforms.uValue, s.valueAlpha ?? 0);
    gl.uniform1i(world.uniforms.uTier, s.tierIdx);
    f(world.uniforms.uTierMix, s.tierMix);
    f(world.uniforms.uBoltAmt, s.boltAmt);
    f(world.uniforms.uWaveT, s.waveT);
    tri();

    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, ew, eh, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    if (s.coreAlpha > 0.001) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      use(core);
      f(core.uniforms.uT, s.t);
      f(core.uniforms.uBloomAmt, s.bloomAmt);
      f(core.uniforms.uIgnition, s.ignition);
      f(core.uniforms.uCoreAlpha, s.coreAlpha);
      f(core.uniforms.uCoreScale, s.coreScale);
      f(core.uniforms.uCoreTilt, s.coreTilt);
      gl.uniform2f(core.uniforms.uCoreCenter, 0.5, 0.515 + (s.packMat[13] * 0.725) / -s.packMat[14]);
      tri();
    }

    gl.enable(gl.DEPTH_TEST);
    if (s.debrisAlpha >= 1) gl.disable(gl.BLEND);

    const drawMesh = (bundle: GLProgramBundle, obj: GLMeshBundle) => {
      gl!.uniformMatrix4fv(bundle.uniforms.uPackMat, false, s.packMat);
      gl!.bindVertexArray(obj.vao);
      gl!.drawArrays(gl!.TRIANGLES, 0, obj.count);
    };

    if (s.debrisAlpha > 0.001 && s.packLight > 0.001) {
      use(shell);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      f(shell.uniforms.uT, s.t);
      f(shell.uniforms.uCrack, s.crack);
      f(shell.uniforms.uDebrisAlpha, s.debrisAlpha);
      f(shell.uniforms.uPackLight, s.packLight);
      f(shell.uniforms.uExplode, s.explode);
      drawMesh(shell, foil);

      if (s.glass > 0.001) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        use(glass);
        f(glass.uniforms.uDebrisAlpha, s.debrisAlpha);
        gl.uniform2f(glass.uniforms.uResolution, W, H);
        gl.bindTexture(gl.TEXTURE_2D, env);
        f(glass.uniforms.uGlass, s.glass);
        drawMesh(glass, gemsVA);
        gl.depthMask(true);
      }
    }

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    if (!s.reduced) {
      use(bits);
      gl.bindVertexArray(particles.vao);
      f(bits.uniforms.uT, s.t);
      f(bits.uniforms.uGlass, s.glass);
      f(bits.uniforms.uValue, s.valueAlpha ?? 0);
      f(bits.uniforms.uCaption, s.beatAlpha);
      f(bits.uniforms.uSpotAmt, s.spotAmt);
      f(bits.uniforms.uTierMix, s.tierMix);
      gl.uniform1i(bits.uniforms.uTier, s.tierIdx);
      f(bits.uniforms.uConfettiT, s.confettiT);
      f(bits.uniforms.uWaveT, s.waveT);
      f(bits.uniforms.uFloorY, s.floorY ?? 0.79);
      gl.uniform2fv(bits.uniforms.uCardHalf, s.cardHalf ?? [0.12, 0.195]);
      const emit = (pass: number) => {
        gl!.uniform1i(bits!.uniforms.uPass, pass);
        gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 6, 260);
      };
      if (s.spotAmt > 0.01) emit(0);
      if (s.glass > 0 && s.t < 4.05) emit(1);
      if (s.confettiT >= 0 && s.confettiT < 4.85) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        for (let wave = 0; wave < 3; wave++) {
          gl.uniform1i(bits.uniforms.uWave, wave);
          emit(2);
        }
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        emit(3);
      }
      if (s.waveT >= 0 && s.tierIdx > 0 && s.tierIdx < 3) emit(4);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  function destroy(): void {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    surface.destroy();
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    if (gl) {
      releaseGLResources();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      gl = null;
    }
    ctx2d = null;
    canvas.remove();
    last = null;
  }

  return {
    get backend() {
      return gl ? 'webgl2' : '2d';
    },
    get loading() {
      return surface.pending;
    },
    get disposed() {
      return disposed;
    },
    renderFrame,
    resize,
    destroy,
  };
}
