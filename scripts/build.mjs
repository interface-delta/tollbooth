#!/usr/bin/env node
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const srcDir = path.join(pkgRoot, 'src');
const typesDir = path.join(pkgRoot, 'types');
const distDir = path.join(pkgRoot, 'dist');

function rewriteTsSpecifiers(jsCode) {
  return jsCode
    .replace(
      /((?:from|import)\s*\(\s*['"]|(?:from|import)\s+['"])(\.[^'"]+?)\.ts(['"])/g,
      '$1$2.js$3',
    )
    .replace(/(new\s+URL\(\s*['"])(\.[^'"]+?)\.ts(['"])/g, '$1$2.js$3');
}

function transpileTree(fromDir, toDir) {
  fs.mkdirSync(toDir, { recursive: true });
  let count = 0;
  for (const ent of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const srcFull = path.join(fromDir, ent.name);
    const dstFull = path.join(toDir, ent.name);
    if (ent.isDirectory()) {
      count += transpileTree(srcFull, dstFull);
    } else if (ent.name.endsWith('.ts')) {
      const raw = fs.readFileSync(srcFull, 'utf8');
      const stripped = stripTypeScriptTypes(raw, { mode: 'strip' });
      const rewritten = rewriteTsSpecifiers(stripped);
      fs.writeFileSync(dstFull.replace(/\.ts$/, '.js'), rewritten, 'utf8');
      count += 1;
    } else {
      fs.copyFileSync(srcFull, dstFull);
    }
  }
  return count;
}

fs.rmSync(distDir, { recursive: true, force: true });
const count = transpileTree(srcDir, distDir);
let dtsCount = 0;
if (fs.existsSync(typesDir)) {
  for (const ent of fs.readdirSync(typesDir, { withFileTypes: true })) {
    if (ent.isFile() && ent.name.endsWith('.d.ts')) {
      fs.copyFileSync(path.join(typesDir, ent.name), path.join(distDir, ent.name));
      dtsCount += 1;
    }
  }
}
console.log(`Built ${count} modules and ${dtsCount} declaration files into dist/`);
