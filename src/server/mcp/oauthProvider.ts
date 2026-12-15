import crypto from 'crypto';
import net from 'net';
import { Response } from 'express';
import { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import { OAuthServerProvider, AuthorizationParams } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { InvalidClientError, InvalidGrantError, InvalidRequestError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { db } from '../db/connection.js';
import { mcpStore } from './store.js';
import { MCP_SCOPES } from './types.js';

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === 'ip6-localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipType = net.isIP(lower);
  if (ipType === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 127) return true;
    if (parts[0] === 10) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 0) return true;
  }
  if (ipType === 6) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

function isSafeRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeScopes(requested?: string[]): string[] {
  const validSet = new Set<string>(MCP_SCOPES);
  const filtered = (requested || []).filter(s => validSet.has(s));
  if (filtered.length === 0) {
    // Default scopes requested if client doesn't specify explicit scopes
    return [...MCP_SCOPES];
  }
  if (!filtered.includes('mcp:tools')) {
    filtered.unshift('mcp:tools');
  }
  return Array.from(new Set(filtered));
}

class LifeNoteClientsStore implements OAuthRegisteredClientsStore {
  async getClient(clientId: string): Promise<OAuthClientInformationFull | undefined> {
    const existing = await mcpStore.getClient(clientId);
    if (existing) return existing;

    // Support MCP Client ID Metadata Documents (https://... URL as client_id) with strict SSRF protection
    if (clientId.startsWith('https://')) {
      try {
        const parsed = new URL(clientId);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || isPrivateOrLocalHostname(parsed.hostname)) {
          return undefined;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        const resp = await fetch(parsed.href, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (!resp.ok) return undefined;
        const meta = (await resp.json()) as any;
        if (!meta || meta.client_id !== clientId || !Array.isArray(meta.redirect_uris) || meta.redirect_uris.length === 0) {
          return undefined;
        }
        const safeUris = meta.redirect_uris.filter((u: unknown) => typeof u === 'string' && isSafeRedirectUri(u));
        if (safeUris.length === 0) return undefined;

        const clientInfo: OAuthClientInformationFull = {
          client_id: clientId,
          client_id_issued_at: Math.floor(Date.now() / 1000),
          client_name: typeof meta.client_name === 'string' ? meta.client_name.slice(0, 120) : parsed.hostname,
          redirect_uris: safeUris,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope: typeof meta.scope === 'string' ? meta.scope : undefined,
          client_uri: typeof meta.client_uri === 'string' && isSafeRedirectUri(meta.client_uri) ? meta.client_uri : undefined,
        };
        await mcpStore.saveClient(clientInfo);
        return clientInfo;
      } catch {
        return undefined;
      }
    }

    return undefined;
  }

  async registerClient(
    client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'> & Partial<OAuthClientInformationFull>
  ): Promise<OAuthClientInformationFull> {
    const rawUris = (client.redirect_uris || []).filter(u => typeof u === 'string' && isSafeRedirectUri(u));
    if (rawUris.length === 0) {
      throw new InvalidRequestError('At least one valid http/https redirect_uri is required.');
    }

    const expanded = new Set<string>();
    for (const uri of rawUris) {
      expanded.add(uri);
      try {
        const parsed = new URL(uri);
        if (parsed.protocol === 'http:' && !isPrivateOrLocalHostname(parsed.hostname)) {
          parsed.protocol = 'https:';
          expanded.add(parsed.toString());
        }
      } catch {
        // ignore
      }
    }
    const redirectUris = Array.from(expanded);

    const fullClient: OAuthClientInformationFull = {
      ...client,
      client_id: client.client_id || `ln_client_${crypto.randomBytes(12).toString('hex')}`,
      client_id_issued_at: client.client_id_issued_at || Math.floor(Date.now() / 1000),
      redirect_uris: redirectUris,
      grant_types: client.grant_types && client.grant_types.length > 0 ? client.grant_types : ['authorization_code', 'refresh_token'],
      response_types: client.response_types && client.response_types.length > 0 ? client.response_types : ['code'],
      token_endpoint_auth_method: client.token_endpoint_auth_method || 'none',
    };

    return mcpStore.saveClient(fullClient);
  }
}

export class LifeNoteOAuthProvider implements OAuthServerProvider {
  private _clientsStore = new LifeNoteClientsStore();

  get clientsStore(): OAuthRegisteredClientsStore {
    return this._clientsStore;
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    if (!params.codeChallenge) {
      throw new InvalidRequestError('PKCE code_challenge (S256) is required.');
    }
    if (!isSafeRedirectUri(params.redirectUri)) {
      throw new InvalidRequestError('Invalid redirect_uri.');
    }

    const requestId = `req_${crypto.randomBytes(16).toString('hex')}`;
    const requestedScopes = normalizeScopes(params.scopes);

    await mcpStore.createAuthRequest({
      requestId,
      clientId: client.client_id,
      clientName: client.client_name || client.client_id,
      redirectUri: params.redirectUri,
      state: params.state,
      codeChallenge: params.codeChallenge,
      requestedScopes,
      resource: params.resource?.href,
      expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes to complete login & consent
      consumed: false,
    });

    // Redirect browser to LifeNote AI's interactive OAuth login & permission consent screen
    res.redirect(302, `/oauth/consent?request_id=${encodeURIComponent(requestId)}`);
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const codeRecord = await mcpStore.getAuthCode(authorizationCode);
    if (!codeRecord || codeRecord.used || codeRecord.expiresAt <= Date.now()) {
      throw new InvalidGrantError('Invalid or expired authorization code.');
    }
    if (codeRecord.clientId !== client.client_id) {
      throw new InvalidClientError('Authorization code was not issued to this client.');
    }
    return codeRecord.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL
  ): Promise<OAuthTokens> {
    const codeRecord = await mcpStore.consumeAuthCode(authorizationCode, client.client_id);
    if (!codeRecord) {
      throw new InvalidGrantError('Invalid, expired, or already used authorization code.');
    }

    if (redirectUri && redirectUri !== codeRecord.redirectUri) {
      throw new InvalidGrantError('redirect_uri mismatch.');
    }

    const targetResource = resource?.href || codeRecord.resource;
    const { accessToken, refreshToken, expiresIn } = await mcpStore.createTokenPair({
      userId: codeRecord.userId,
      clientId: client.client_id,
      clientName: client.client_name || client.client_id,
      scopes: codeRecord.scopes,
      resource: targetResource,
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: expiresIn,
      refresh_token: refreshToken,
      scope: codeRecord.scopes.join(' '),
    };
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    scopes?: string[],
    resource?: URL
  ): Promise<OAuthTokens> {
    const existing = await mcpStore.findByRefreshToken(refreshToken, client.client_id);
    if (!existing || existing.revokedAt) {
      throw new InvalidGrantError('Invalid or revoked refresh token.');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (existing.refreshExpiresAt && existing.refreshExpiresAt <= nowSec) {
      throw new InvalidGrantError('Refresh token has expired.');
    }

    const user = await db.users.findById(existing.userId);
    if (!user) {
      throw new InvalidGrantError('Associated user account no longer exists.');
    }

    const userSettings = await mcpStore.getUserSettings(existing.userId);
    if (!userSettings.mcpEnabled) {
      throw new InvalidGrantError('MCP access has been disabled by the account owner.');
    }

    // Prevent scope escalation during refresh
    let nextScopes = existing.scopes;
    if (scopes && scopes.length > 0) {
      const grantedSet = new Set(existing.scopes);
      const invalid = scopes.some(s => !grantedSet.has(s));
      if (invalid) {
        throw new InvalidRequestError('Requested scope exceeds originally granted scopes.');
      }
      nextScopes = scopes;
    }

    // Rotate refresh token: revoke old token pair, issue new pair
    await mcpStore.revokeTokenByIdForUser(existing.userId, existing.id);

    const { accessToken, refreshToken: newRefresh, expiresIn } = await mcpStore.createTokenPair({
      userId: existing.userId,
      clientId: client.client_id,
      clientName: existing.clientName || client.client_name || client.client_id,
      scopes: nextScopes,
      resource: resource?.href || existing.resource,
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: expiresIn,
      refresh_token: newRefresh,
      scope: nextScopes.join(' '),
    };
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const record = await mcpStore.findByAccessToken(token);
    if (!record) {
      throw new InvalidTokenError('Invalid access token.');
    }
    if (record.revokedAt) {
      throw new InvalidTokenError('Access token has been revoked.');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (record.expiresAt <= nowSec) {
      throw new InvalidTokenError('Access token has expired.');
    }

    const user = await db.users.findById(record.userId);
    if (!user) {
      throw new InvalidTokenError('Account no longer exists.');
    }

    const settings = await mcpStore.getUserSettings(record.userId);
    if (!settings.mcpEnabled) {
      throw new InvalidTokenError('MCP access is disabled for this user account.');
    }

    // Intersect token scopes with user's live account-level allowedScopes
    const accountAllowed = new Set(settings.allowedScopes);
    const effectiveScopes = record.scopes.filter(s => accountAllowed.has(s));

    void mcpStore.touchTokenLastUsed(record.id);

    let parsedResource: URL | undefined;
    if (record.resource) {
      try {
        parsedResource = new URL(record.resource);
      } catch {
        parsedResource = undefined;
      }
    }

    return {
      token,
      clientId: record.clientId,
      scopes: effectiveScopes,
      expiresAt: record.expiresAt,
      resource: parsedResource,
      extra: {
        userId: record.userId,
        userEmail: user.email,
        userName: user.name,
        clientName: record.clientName,
        tokenId: record.id,
        grantedScopes: record.scopes,
      },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    await mcpStore.revokeTokenByValue(request.token, client.client_id);
  }
}

export const mcpOAuthProvider = new LifeNoteOAuthProvider();
