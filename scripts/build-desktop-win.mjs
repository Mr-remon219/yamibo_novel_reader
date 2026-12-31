import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function buildElectronBundles() {
  const outDir = path.join(ROOT_DIR, 'dist-electron');
  await fsPromises.mkdir(outDir, { recursive: true });

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(ROOT_DIR, 'electron', 'main.ts')],
      outfile: path.join(outDir, 'main.js'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      external: ['electron'],
      sourcemap: false,
    }),
    esbuild.build({
      entryPoints: [path.join(ROOT_DIR, 'electron', 'preload.ts')],
      outfile: path.join(outDir, 'preload.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      external: ['electron'],
      sourcemap: false,
    }),
  ]);
}

async function copyDir(src, dest) {
  await fsPromises.mkdir(dest, { recursive: true });
  const entries = await fsPromises.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(srcPath, destPath);
    } else if (entry.isFile()) {
      await fsPromises.copyFile(srcPath, destPath);
    }
  }
}

function createZipArchive(releaseDir, folderName, zipName) {
  const zipPath = path.join(releaseDir, zipName);
  if (fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
  }
  try {
    execFileSync('zip', ['-r', '-q', zipName, folderName], { cwd: releaseDir, stdio: 'inherit' });
  } catch {
    execFileSync(
      'python3',
      [
        '-c',
        [
          'import os, sys, zipfile',
          'release_dir, folder_name, zip_name = sys.argv[1], sys.argv[2], sys.argv[3]',
          'os.chdir(release_dir)',
          'with zipfile.ZipFile(zip_name, "w", zipfile.ZIP_DEFLATED) as zf:',
          '  for root, dirs, files in os.walk(folder_name):',
          '    for f in files:',
          '      p = os.path.join(root, f)',
          '      zf.write(p, p)',
        ].join('\n'),
        releaseDir,
        folder_name_arg(folderName),
        zipName,
      ],
      { stdio: 'inherit' },
    );
  }
}

function folder_name_arg(name) {
  return name;
}

async function packageWindows() {
  const webDistDir = path.join(ROOT_DIR, 'web-dist');
  const indexHtmlPath = path.join(webDistDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error('web-dist/index.html is missing. Run "npm run web:export" first.');
  }

  const rootPkg = JSON.parse(
    await fsPromises.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'),
  );

  const electronPkgPath = path.join(ROOT_DIR, 'node_modules', 'electron', 'package.json');
  const electronPkg = JSON.parse(
    await fsPromises.readFile(electronPkgPath, 'utf8'),
  );

  const stageDir = path.join(ROOT_DIR, 'dist-win-stage');
  const releaseDir = path.join(ROOT_DIR, 'release');
  await fsPromises.rm(stageDir, { recursive: true, force: true });
  await fsPromises.mkdir(stageDir, { recursive: true });

  const stagePkg = {
    name: rootPkg.name || 'yamibo_novel_reader',
    productName: '300轻小说',
    version: rootPkg.version || '1.3.0',
    main: 'dist-electron/main.js',
    private: true,
  };
  await fsPromises.writeFile(
    path.join(stageDir, 'package.json'),
    JSON.stringify(stagePkg, null, 2),
    'utf8',
  );
  await copyDir(path.join(ROOT_DIR, 'dist-electron'), path.join(stageDir, 'dist-electron'));
  await copyDir(webDistDir, path.join(stageDir, 'web-dist'));

  const packagerMod = await import('@electron/packager');
  const packagerFn = packagerMod.packager || packagerMod.default;
  if (typeof packagerFn !== 'function') {
    throw new Error('Could not resolve @electron/packager function.');
  }

  // Omit icon and win32metadata so Linux builds win32-x64 cleanly without Wine/rcedit
  const appPaths = await packagerFn({
    dir: stageDir,
    name: '300轻小说',
    platform: 'win32',
    arch: 'x64',
    out: releaseDir,
    overwrite: true,
    asar: true,
    electronVersion: electronPkg.version,
  });

  await fsPromises.rm(stageDir, { recursive: true, force: true });

  const targetFolderName = '300轻小说-win32-x64';
  const targetZipName = '300轻小说-win32-x64.zip';
  createZipArchive(releaseDir, targetFolderName, targetZipName);

  console.log('Windows package created:', appPaths);
  console.log('Zip archive created:', path.join(releaseDir, targetZipName));
}

async function main() {
  const args = new Set(process.argv.slice(2));
  await buildElectronBundles();
  if (args.has('--electron-only')) {
    console.log('Electron main/preload bundles compiled to dist-electron/.');
    return;
  }
  await packageWindows();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
