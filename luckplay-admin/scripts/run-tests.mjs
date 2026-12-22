import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const testsDir = path.join(appRoot, 'tests');
const esbuildPath = path.join(appRoot, 'node_modules', 'esbuild', 'lib', 'main.js');

if (!fs.existsSync(esbuildPath)) {
  throw new Error('esbuild not found in luckplay-admin/node_modules');
}

const testEntries = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.ts') || f.endsWith('.test.tsx'))
  .sort()
  .map((f) => path.join(testsDir, f));

if (testEntries.length === 0) {
  throw new Error('No *.test.ts files found in luckplay-admin/tests');
}

const esbuild = await import(`file:///${esbuildPath.replace(/\\/g, '/')}`);
const tmpDir = path.join(appRoot, 'tests', '__test_tmp__');
fs.mkdirSync(tmpDir, { recursive: true });

try {
  const builtFiles = [];
  for (const entry of testEntries) {
    const outFile = path.join(tmpDir, `${path.basename(entry, path.extname(entry))}.mjs`);
    await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node20',
      outfile: outFile,
      banner: {
        js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
      },
      external: ['node:*'],
    });
    builtFiles.push(outFile);
  }
  execFileSync(process.execPath, ['--test', ...builtFiles], { stdio: 'inherit' });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
