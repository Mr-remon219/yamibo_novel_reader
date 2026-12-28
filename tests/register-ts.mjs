import fs from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TS_EXTENSIONS = ['.ts', '.tsx', '.mts'];
const RESOLVE_CANDIDATES = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.mjs',
  '.js',
  '/index.ts',
  '/index.tsx',
  '/index.mts',
  '/index.mjs',
  '/index.js',
];

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith('file://') &&
      (specifier.startsWith('./') || specifier.startsWith('../'))
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const basePath = path.resolve(parentDir, specifier);
      for (const suffix of RESOLVE_CANDIDATES) {
        const candidate = basePath + suffix;
        if (isFile(candidate)) {
          return {
            shortCircuit: true,
            url: pathToFileURL(candidate).href,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },

  load(url, context, nextLoad) {
    if (url.startsWith('file://')) {
      const filePath = fileURLToPath(url);
      if (TS_EXTENSIONS.some((ext) => filePath.endsWith(ext))) {
        const source = fs.readFileSync(filePath, 'utf8');
        const transformed = stripTypeScriptTypes(source, {
          mode: 'transform',
          sourceUrl: url,
        });
        return {
          shortCircuit: true,
          format: 'module',
          source: transformed,
        };
      }
    }
    return nextLoad(url, context);
  },
});
