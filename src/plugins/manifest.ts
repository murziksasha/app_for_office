import { FOLIO_PLUGIN_API_VERSION, type FolioPluginManifest, type FolioPluginPermission } from './api';

export const PLUGIN_PERMISSIONS: FolioPluginPermission[] = [
  'document:read',
  'document:write',
  'sheet:read',
  'sheet:write',
  'slides:read',
  'slides:write',
  'ui:ribbon',
  'ui:notify',
  'storage',
];

export interface PluginFileText {
  path: string;
  text: string;
}

export interface LoadedPluginSource {
  manifest: FolioPluginManifest;
  code: string;
}

export class ManifestError extends Error {}

const ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;

export function parseManifest(text: string): FolioPluginManifest {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ManifestError('folio-plugin.json is not valid JSON.');
  }
  if (!json || typeof json !== 'object') throw new ManifestError('folio-plugin.json must be an object.');
  if (typeof json.id !== 'string' || !ID_RE.test(json.id)) {
    throw new ManifestError('Plugin id must be 2-64 lowercase letters, digits, "-" or "_".');
  }
  if (typeof json.name !== 'string' || !json.name.trim()) throw new ManifestError('Plugin name is required.');
  if (typeof json.version !== 'string' || !json.version.trim()) throw new ManifestError('Plugin version is required.');
  const apiVersion = Number(json.apiVersion);
  if (apiVersion !== FOLIO_PLUGIN_API_VERSION) {
    throw new ManifestError('Unsupported plugin API version ' + String(json.apiVersion) + '. This Folio supports API version 1.');
  }
  const permissions = Array.isArray(json.permissions) ? json.permissions : [];
  for (const p of permissions) {
    if (!PLUGIN_PERMISSIONS.includes(p)) throw new ManifestError('Unknown permission: ' + String(p));
  }
  const main = json.main == null ? 'plugin.js' : String(json.main);
  if (main.includes('..') || main.startsWith('/') || main.includes('\\') || main.includes(':')) {
    throw new ManifestError('Plugin main must be a relative path inside the plugin.');
  }
  return {
    id: json.id,
    name: json.name.trim().slice(0, 80),
    version: json.version.trim().slice(0, 40),
    apiVersion: 1,
    main,
    description: typeof json.description === 'string' ? json.description.slice(0, 500) : undefined,
    author: typeof json.author === 'string' ? json.author.slice(0, 120) : undefined,
    permissions: [...new Set(permissions)] as FolioPluginPermission[],
  };
}

/**
 * Finds the manifest in a list of files. Accepts a manifest at the root or in
 * a single top-level folder (as zip packages usually have).
 */
export function loadPluginFromFiles(files: PluginFileText[]): LoadedPluginSource {
  const norm = files.map((f) => ({ path: f.path.replace(/\\/g, '/').replace(/^\.\//, ''), text: f.text }));
  let manifestFile = norm.find((f) => f.path === 'folio-plugin.json');
  let prefix = '';
  if (!manifestFile) {
    const nested = norm.filter((f) => /^[^/]+\/folio-plugin\.json$/.test(f.path));
    if (nested.length === 1) {
      manifestFile = nested[0];
      prefix = nested[0].path.slice(0, -'folio-plugin.json'.length);
    }
  }
  if (!manifestFile) throw new ManifestError('folio-plugin.json was not found.');
  const manifest = parseManifest(manifestFile.text);
  const mainPath = prefix + (manifest.main || 'plugin.js');
  const main = norm.find((f) => f.path === mainPath);
  if (!main) throw new ManifestError('Entry script ' + (manifest.main || 'plugin.js') + ' was not found.');
  if (main.text.length > 2 * 1024 * 1024) throw new ManifestError('Entry script is too large.');
  return { manifest, code: main.text };
}
