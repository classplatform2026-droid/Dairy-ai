import { Router, Request, Response } from 'express';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.js';
import { mcpStore, generateOpaqueSecret } from './store.js';
import {
  MCP_SCOPES,
  MCP_SCOPE_DEFINITIONS,
  MCP_TOOLS_CATALOG,
} from './types.js';
import { getRequestBaseUrl } from './utils.js';

const router = Router();

// GET /api/mcp/oauth/request/:requestId
// Public metadata lookup for an active OAuth authorization request (random unguessable ID, 10m TTL)
router.get('/oauth/request/:requestId', async (req: Request, res: Response): Promise<void> => {
  try {
    const requestId = String(req.params.requestId || '').trim();
    if (!requestId) {
      res.status(400).json({ error: 'Missing request_id.' });
      return;
    }

    const authReq = await mcpStore.getAuthRequest(requestId);
    if (!authReq) {
      res.status(404).json({ error: 'Authorization request not found.' });
      return;
    }
    if (authReq.consumed) {
      res.status(410).json({ error: 'This authorization request has already been used.' });
      return;
    }
    if (authReq.expiresAt <= Date.now()) {
      res.status(410).json({ error: 'This authorization request has expired. Please try connecting again.' });
      return;
    }

    let redirectUriOrigin = '';
    try {
      redirectUriOrigin = new URL(authReq.redirectUri).origin;
    } catch {
      res.status(400).json({ error: 'Invalid redirect URI on authorization request.' });
      return;
    }

    const requestedSet = new Set(authReq.requestedScopes);
    const scopeDefinitions = MCP_SCOPE_DEFINITIONS.filter(s => requestedSet.has(s.scope));

    res.json({
      requestId: authReq.requestId,
      clientId: authReq.clientId,
      clientName: authReq.clientName,
      requestedScopes: authReq.requestedScopes,
      scopeDefinitions,
      redirectUriOrigin,
      expiresAt: authReq.expiresAt,
    });
  } catch (err: any) {
    console.error('[MCP Management] GET /oauth/request error:', err);
    res.status(500).json({ error: 'Failed to inspect authorization request.' });
  }
});

// POST /api/mcp/oauth/approve
// Authenticated endpoint where the logged-in LifeNote AI user approves or denies OAuth consent
router.post('/oauth/approve', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { requestId, approved, approvedScopes } = req.body || {};
    if (!requestId || typeof requestId !== 'string') {
      res.status(400).json({ error: 'requestId is required.' });
      return;
    }

    const authReq = await mcpStore.consumeAuthRequest(requestId.trim());
    if (!authReq) {
      res.status(400).json({ error: 'Authorization request is invalid, expired, or already processed.' });
      return;
    }

    let redirectUrl: URL;
    try {
      redirectUrl = new URL(authReq.redirectUri);
      if (redirectUrl.protocol !== 'https:' && redirectUrl.protocol !== 'http:') {
        res.status(400).json({ error: 'Unsupported redirect_uri scheme.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Invalid redirect_uri.' });
      return;
    }

    if (!approved) {
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('error_description', 'User denied access to LifeNote AI.');
      if (authReq.state) {
        redirectUrl.searchParams.set('state', authReq.state);
      }
      res.json({ approved: false, redirectUrl: redirectUrl.toString() });
      return;
    }

    const userId = req.user!.id;
    const settings = await mcpStore.getUserSettings(userId);
    if (!settings.mcpEnabled) {
      res.status(403).json({ error: 'MCP integration is currently disabled in your Settings -> MCP & ai.com.' });
      return;
    }

    const validScopeSet = new Set<string>(MCP_SCOPES);
    const requestedSet = new Set<string>(authReq.requestedScopes);
    const accountAllowedSet = new Set<string>(settings.allowedScopes);

    const candidateScopes: string[] = Array.isArray(approvedScopes) && approvedScopes.length > 0
      ? approvedScopes.filter((s: unknown): s is string => typeof s === 'string')
      : authReq.requestedScopes;

    const grantedScopes = Array.from(
      new Set(
        candidateScopes.filter(
          s => validScopeSet.has(s) && requestedSet.has(s) && accountAllowedSet.has(s)
        )
      )
    );

    if (!grantedScopes.includes('mcp:tools') && accountAllowedSet.has('mcp:tools')) {
      grantedScopes.unshift('mcp:tools');
    }

    if (grantedScopes.length === 0) {
      res.status(400).json({ error: 'At least Core MCP Access permission must be granted.' });
      return;
    }

    const rawCode = `lncode_${generateOpaqueSecret(24)}`;
    await mcpStore.createAuthCode(rawCode, {
      clientId: authReq.clientId,
      userId,
      redirectUri: authReq.redirectUri,
      codeChallenge: authReq.codeChallenge,
      scopes: grantedScopes,
      resource: authReq.resource,
      expiresAt: Date.now() + 5 * 60 * 1000, // 5 minute single-use auth code
    });

    redirectUrl.searchParams.set('code', rawCode);
    if (authReq.state) {
      redirectUrl.searchParams.set('state', authReq.state);
    }

    res.json({
      approved: true,
      redirectUrl: redirectUrl.toString(),
      grantedScopes,
    });
  } catch (err: any) {
    console.error('[MCP Management] POST /oauth/approve error:', err);
    res.status(500).json({ error: 'Failed to process authorization consent.' });
  }
});

// All endpoints below manage the authenticated user's own MCP settings, tokens, confirmations, and logs
router.use(requireAuth);

// GET /api/mcp/overview
router.get('/overview', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const baseUrl = getRequestBaseUrl(req);
    const [settings, tokens, logs, confirmations] = await Promise.all([
      mcpStore.getUserSettings(userId),
      mcpStore.listUserTokens(userId),
      mcpStore.listAuditLogs(userId, 100),
      mcpStore.listUserConfirmations(userId),
    ]);

    res.json({
      endpointUrl: `${baseUrl}/mcp`,
      oauthMetadataUrl: `${baseUrl}/.well-known/oauth-authorization-server`,
      protectedResourceMetadataUrl: `${baseUrl}/.well-known/oauth-protected-resource/mcp`,
      settings,
      tokens,
      logs,
      confirmations,
      scopeDefinitions: MCP_SCOPE_DEFINITIONS,
      toolsCatalog: MCP_TOOLS_CATALOG,
    });
  } catch (err: any) {
    console.error('[MCP Management] GET /overview error:', err);
    res.status(500).json({ error: 'Failed to load MCP overview.' });
  }
});

// PUT /api/mcp/settings
router.put('/settings', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const { mcpEnabled, allowedScopes, disabledTools, confirmationMode } = req.body || {};

    const validScopeSet = new Set<string>(MCP_SCOPES);
    const validToolSet = new Set<string>(MCP_TOOLS_CATALOG.map(t => t.name));

    const updates: any = {};
    if (mcpEnabled !== undefined) {
      updates.mcpEnabled = Boolean(mcpEnabled);
    }
    if (Array.isArray(allowedScopes)) {
      const cleaned = Array.from(
        new Set(allowedScopes.filter((s: unknown): s is string => typeof s === 'string' && validScopeSet.has(s)))
      );
      updates.allowedScopes = cleaned;
    }
    if (Array.isArray(disabledTools)) {
      updates.disabledTools = Array.from(
        new Set(disabledTools.filter((t: unknown): t is string => typeof t === 'string' && validToolSet.has(t)))
      );
    }
    if (confirmationMode === 'chat_confirm' || confirmationMode === 'ui_approval') {
      updates.confirmationMode = confirmationMode;
    }

    const settings = await mcpStore.updateUserSettings(userId, updates);
    res.json({ settings });
  } catch (err: any) {
    console.error('[MCP Management] PUT /settings error:', err);
    res.status(500).json({ error: 'Failed to update MCP settings.' });
  }
});

// DELETE /api/mcp/tokens/:tokenId
router.delete('/tokens/:tokenId', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const revoked = await mcpStore.revokeTokenByIdForUser(req.user!.id, req.params.tokenId);
    if (!revoked) {
      res.status(404).json({ error: 'Token not found or unauthorized.' });
      return;
    }
    res.json({ success: true });
  } catch (err: any) {
    console.error('[MCP Management] DELETE /tokens/:tokenId error:', err);
    res.status(500).json({ error: 'Failed to revoke token.' });
  }
});

// POST /api/mcp/confirmations/:confirmationId/resolve
router.post('/confirmations/:confirmationId/resolve', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const approve = Boolean(req.body?.approve);
    const updated = await mcpStore.resolveConfirmationByUser(
      req.user!.id,
      req.params.confirmationId,
      approve
    );
    if (!updated) {
      res.status(404).json({ error: 'Pending confirmation not found, expired, or already resolved.' });
      return;
    }
    const { tokenHash: _t, argsHash: _a, ...safeConfirmation } = updated;
    res.json({ confirmation: safeConfirmation });
  } catch (err: any) {
    console.error('[MCP Management] POST /confirmations/resolve error:', err);
    res.status(500).json({ error: 'Failed to resolve confirmation.' });
  }
});

// GET /api/mcp/logs
router.get('/logs', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const logs = await mcpStore.listAuditLogs(req.user!.id, 150);
    res.json({ logs });
  } catch (err: any) {
    console.error('[MCP Management] GET /logs error:', err);
    res.status(500).json({ error: 'Failed to load MCP execution logs.' });
  }
});

export default router;
