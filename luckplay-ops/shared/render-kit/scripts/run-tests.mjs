import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const kitRoot = path.resolve(__dirname, '..');
const luckplayRoot = path.resolve(kitRoot, '..', '..', '..');

const esbuildCandidates = [
  path.join(luckplayRoot, 'luckplay-admin', 'node_modules', 'esbuild', 'lib', 'main.js'),
  path.join(luckplayRoot, 'luckplay-web', 'node_modules', 'esbuild', 'lib', 'main.js'),
];
const esbuildPath = esbuildCandidates.find((p) => fs.existsSync(p));
if (!esbuildPath) {
  throw new Error('esbuild not found in luckplay-admin or luckplay-web node_modules');
}

const esbuild = await import(`file:///${esbuildPath.replace(/\\/g, '/')}`);
const tmpDir = path.join(kitRoot, 'src', '__test_tmp__');
const outFile = path.join(tmpDir, 'render-kit.test.mjs');

fs.mkdirSync(tmpDir, { recursive: true });
try {
  await esbuild.build({
    entryPoints: [path.join(kitRoot, 'tests', 'render-kit.test.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    outfile: outFile,
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    nodePaths: [
      path.join(luckplayRoot, 'luckplay-admin', 'node_modules'),
      path.join(luckplayRoot, 'luckplay-web', 'node_modules'),
    ],
    external: ['node:*'],
  });
  execFileSync(process.execPath, ['--test', outFile], { stdio: 'inherit' });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
