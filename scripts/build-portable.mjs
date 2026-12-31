import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function runStep(command, args, label) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32' && command.endsWith('.cmd') ? false : false,
  });
  if (result.error) {
    throw result.error;
  }
  if (typeof result.status === 'number' && result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

function main() {
  if (process.platform !== 'win32') {
    throw new Error('npm run portable currently targets Windows desktop builds.');
  }

  const pkg = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const tauriConf = JSON.parse(readFileSync(path.join(rootDir, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const productName = tauriConf.productName || 'Folio';
  const version = tauriConf.version || pkg.version || '1.0.0';

  const skipDesktopBuild = process.argv.includes('--skip-desktop-build');
  const npmExe = process.env.ComSpec || 'cmd.exe';

  if (!skipDesktopBuild) {
    runStep(npmExe, ['/d', '/s', '/c', 'npm run desktop:build'], 'Building desktop installer (desktop:build)');
  }

  runStep(
    'cargo',
    [
      'build',
      '--release',
      '--features',
      'portable,tauri/custom-protocol',
      '--manifest-path',
      path.join('src-tauri', 'Cargo.toml'),
    ],
    'Compiling portable executable (--features portable,tauri/custom-protocol)'
  );

  const releaseExe = path.join(rootDir, 'src-tauri', 'target', 'release', 'folio.exe');
  if (!existsSync(releaseExe)) {
    throw new Error(`Expected built binary at ${releaseExe}`);
  }

  const portableRoot = path.join(rootDir, 'src-tauri', 'target', 'release', 'bundle', 'portable');
  const portableAppDir = path.join(portableRoot, productName);
  const portableExe = path.join(portableAppDir, `${productName}.exe`);
  const zipPath = path.join(portableRoot, `${productName}_${version}_x64-portable.zip`);
  const nsisInstaller = path.join(
    rootDir,
    'src-tauri',
    'target',
    'release',
    'bundle',
    'nsis',
    `${productName}_${version}_x64-setup.exe`
  );

  console.log('\n==> Staging clean portable directory');
  rmSync(portableAppDir, { recursive: true, force: true });
  rmSync(zipPath, { force: true });
  mkdirSync(portableAppDir, { recursive: true });
  copyFileSync(releaseExe, portableExe);

  console.log('\n==> Creating portable zip archive');
  const psScript = [
    'Add-Type -AssemblyName System.IO.Compression',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `$src = '${portableAppDir.replace(/'/g, "''")}'`,
    `$dst = '${zipPath.replace(/'/g, "''")}'`,
    '[System.IO.Compression.ZipFile]::CreateFromDirectory($src, $dst, [System.IO.Compression.CompressionLevel]::Optimal, $true)',
  ].join('; ');

  runStep(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    'Compressing portable package'
  );

  const exeMb = (statSync(portableExe).size / (1024 * 1024)).toFixed(1);
  const zipMb = (statSync(zipPath).size / (1024 * 1024)).toFixed(1);

  console.log('\nPortable build complete:');
  if (existsSync(nsisInstaller)) {
    console.log(`  Installer:       ${nsisInstaller}`);
  }
  console.log(`  Portable folder: ${portableAppDir}`);
  console.log(`  Portable exe:    ${portableExe} (${exeMb} MB)`);
  console.log(`  Portable zip:    ${zipPath} (${zipMb} MB)`);
}

main();
