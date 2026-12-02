import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const runnerRoot = path.resolve(__dirname, '..');
const entryFile = path.join(runnerRoot, 'bin', 'runner.js');
const distDir = path.join(runnerRoot, 'dist');
const outFile = path.join(distDir, 'blueops-runner.cjs');

async function buildRunner() {
  await fs.mkdir(distDir, { recursive: true });

  const bundle = await rolldown({
    input: entryFile,
    platform: 'node',
    external: [/^node:/, 'bufferutil', 'utf-8-validate'],
    plugins: [
      {
        name: 'strip-shebang',
        transform(code) {
          if (code.startsWith('#!')) {
            return { code: code.replace(/^#![^\n]*\n/, ''), map: null };
          }
          return null;
        },
      },
    ],
  });

  try {
    await bundle.write({
      file: outFile,
      format: 'cjs',
    });
  } finally {
    await bundle.close();
  }

  const raw = await fs.readFile(outFile, 'utf8');
  await fs.writeFile(outFile, `#!/usr/bin/env node\n${raw}`, 'utf8');
  await fs.chmod(outFile, 0o755);

  const stat = await fs.stat(outFile);
  console.log(`Built standalone BlueOps Runner CLI: ${outFile} (${(stat.size / 1024).toFixed(1)} KB)`);
}

buildRunner().catch((err) => {
  console.error('Failed to build @blueops/runner:', err);
  process.exit(1);
});
