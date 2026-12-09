import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const version = conf.version || '1.0.0';
const release = path.join(root, 'src-tauri', 'target', 'release');
const exe = path.join(release, 'folio.exe');
const bundle = path.join(release, 'bundle', 'portable');
const outDir = path.join(bundle, 'Folio');
const zip = path.join(bundle, `Folio_${version}_x64-portable.zip`);

if (!existsSync(exe)) {
  console.error('Missing src-tauri/target/release/folio.exe. Build the desktop app first.');
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(exe, path.join(outDir, 'Folio.exe'));

for (const name of readdirSync(release)) {
  if (name.toLowerCase().endsWith('.dll')) {
    cpSync(path.join(release, name), path.join(outDir, name));
  }
}

writeFileSync(
  path.join(outDir, 'portable.txt'),
  [
    'Folio portable',
    'Fonts, drafts, and recent files stay in the data folder beside Folio.exe.',
    'Windows 11 already includes the WebView2 runtime this copy uses.',
    'A PC without that runtime needs it installed first. This folder does not download it.',
    'This copy does not register file associations.',
    '',
  ].join('\n'),
);

writeFileSync(
  path.join(outDir, 'README.txt'),
  [
    `Folio ${version} portable`,
    '',
    'Run Folio.exe in this folder. Keep portable.txt beside it.',
    'Your fonts, drafts, and recent files are stored in the data folder next to Folio.exe.',
    'You can copy this whole folder to another Windows PC. It will not focus an installed Folio window.',
    '',
    'Windows 11 normally already has the WebView2 runtime. A PC without it cannot open Folio until that runtime is installed.',
    'This copy does not register file associations. The installer does that.',
    '',
  ].join('\n'),
);

rmSync(zip, { force: true });
const quote = (value) => `'${value.replaceAll("'", "''")}'`;
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path ${quote(path.join(outDir, '*'))} -DestinationPath ${quote(zip)} -Force`,
  ],
  { stdio: 'inherit' },
);
console.log(zip);
