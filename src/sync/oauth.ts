import type { OAuthProviderConfig, OAuthTokenSet } from './types';

const STORAGE_CLIENT_IDS_KEY = 'folio:sync:oauthClientIds';
const STORAGE_TOKENS_KEY = 'folio:sync:oauthTokens';

export interface OAuthClientIdOverrides {
  onedrive?: string;
  googledrive?: string;
}

function readEnvClientId(provider: 'onedrive' | 'googledrive'): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  if (provider === 'onedrive') {
    return (env.VITE_FOLIO_ONEDRIVE_CLIENT_ID ?? '').trim();
  }
  return (env.VITE_FOLIO_GDRIVE_CLIENT_ID ?? '').trim();
}

export function readStoredOAuthClientIds(): OAuthClientIdOverrides {
  try {
    const raw = localStorage.getItem(STORAGE_CLIENT_IDS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as OAuthClientIdOverrides;
  } catch {
    return {};
  }
}

export function saveOAuthClientId(provider: 'onedrive' | 'googledrive', clientId: string): void {
  const current = readStoredOAuthClientIds();
  const trimmed = clientId.trim();
  if (trimmed) {
    current[provider] = trimmed;
  } else {
    delete current[provider];
  }
  try {
    localStorage.setItem(STORAGE_CLIENT_IDS_KEY, JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}

export function getOAuthProviderConfig(provider: 'onedrive' | 'googledrive'): OAuthProviderConfig {
  const stored = readStoredOAuthClientIds()[provider]?.trim() ?? '';
  const clientId = stored || readEnvClientId(provider);

  if (provider === 'onedrive') {
    return {
      provider: 'onedrive',
      clientId,
      authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      scopes: ['Files.ReadWrite', 'offline_access', 'User.Read'],
      configured: clientId.length > 0,
    };
  }
  return {
    provider: 'googledrive',
    clientId,
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://www.googleapis.com/auth/drive.file'],
    configured: clientId.length > 0,
  };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generatePkceVerifier(lengthBytes = 32): string {
  const buf = new Uint8Array(lengthBytes);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

export async function generatePkceChallenge(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

export function buildOAuthAuthorizeUrl(params: {
  config: OAuthProviderConfig;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}): string {
  if (!params.config.configured) {
    throw new Error(`OAuth client ID not configured for ${params.config.provider}`);
  }
  const url = new URL(params.config.authorizeUrl);
  url.searchParams.set('client_id', params.config.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', params.config.scopes.join(' '));
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', params.state);
  if (params.config.provider === 'googledrive') {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
  }
  return url.toString();
}

export async function exchangeOAuthCode(params: {
  config: OAuthProviderConfig;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<OAuthTokenSet> {
  const fetchFn = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: params.config.clientId,
    grant_type: 'authorization_code',
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: params.redirectUri,
  });
  const res = await fetchFn(params.config.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OAuth token exchange failed (HTTP ${res.status}): ${errText}`);
  }
  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
  };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAtMs: Date.now() + (data.expires_in ?? 3600) * 1000,
    tokenType: data.token_type ?? 'Bearer',
    scope: data.scope,
  };
}

export async function refreshOAuthToken(params: {
  config: OAuthProviderConfig;
  refreshToken: string;
  fetchImpl?: typeof fetch;
}): Promise<OAuthTokenSet> {
  const fetchFn = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: params.config.clientId,
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  });
  const res = await fetchFn(params.config.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`OAuth token refresh failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
  };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? params.refreshToken,
    expiresAtMs: Date.now() + (data.expires_in ?? 3600) * 1000,
    tokenType: data.token_type ?? 'Bearer',
    scope: data.scope,
  };
}

export function loadOAuthTokens(profileId: string): OAuthTokenSet | null {
  try {
    const raw = localStorage.getItem(STORAGE_TOKENS_KEY);
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<string, OAuthTokenSet>;
    return all[profileId] ?? null;
  } catch {
    return null;
  }
}

export function saveOAuthTokens(profileId: string, tokens: OAuthTokenSet | null): void {
  try {
    const raw = localStorage.getItem(STORAGE_TOKENS_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, OAuthTokenSet>) : {};
    if (tokens) {
      all[profileId] = tokens;
    } else {
      delete all[profileId];
    }
    localStorage.setItem(STORAGE_TOKENS_KEY, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
}
