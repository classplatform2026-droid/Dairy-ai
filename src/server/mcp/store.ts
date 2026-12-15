import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';
import {
  McpClientModel,
  McpAuthRequestModel,
  McpAuthCodeModel,
  McpTokenModel,
  McpUserSettingsModel,
  McpConfirmationModel,
  McpAuditLogModel,
} from './models.js';
import {
  MCP_SCOPES,
  McpAuditLog,
  McpConfirmation,
  McpUserSettings,
  ConfirmationMode,
} from './types.js';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const MCP_DATA_FILE = path.join(DATA_DIR, 'lifenote_mcp.json');

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateOpaqueSecret(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export interface StoredAuthRequest {
  requestId: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  requestedScopes: string[];
  resource?: string;
  expiresAt: number;
  consumed: boolean;
}

export interface StoredAuthCode {
  codeHash: string;
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  resource?: string;
  expiresAt: number;
  used: boolean;
}

export interface StoredTokenRecord {
  id: string;
  accessTokenHash: string;
  refreshTokenHash?: string;
  userId: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  resource?: string;
  expiresAt: number;
  refreshExpiresAt?: number;
  revokedAt?: string;
  createdAt: string;
  lastUsedAt?: string;
}

interface LocalMcpState {
  clients: OAuthClientInformationFull[];
  authRequests: StoredAuthRequest[];
  authCodes: StoredAuthCode[];
  tokens: StoredTokenRecord[];
  userSettings: McpUserSettings[];
  confirmations: McpConfirmation[];
  auditLogs: McpAuditLog[];
}

function isMongoReady(): boolean {
  return mongoose.connection.readyState === 1;
}

class McpStore {
  private state: LocalMcpState = {
    clients: [],
    authRequests: [],
    authCodes: [],
    tokens: [],
    userSettings: [],
    confirmations: [],
    auditLogs: [],
  };

  constructor() {
    this.loadLocal();
  }

  private loadLocal() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(MCP_DATA_FILE)) {
        const raw = fs.readFileSync(MCP_DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        this.state = {
          clients: parsed.clients || [],
          authRequests: parsed.authRequests || [],
          authCodes: parsed.authCodes || [],
          tokens: parsed.tokens || [],
          userSettings: parsed.userSettings || [],
          confirmations: parsed.confirmations || [],
          auditLogs: parsed.auditLogs || [],
        };
      } else {
        this.persistLocal();
      }
    } catch (err) {
      console.error('[MCP Store] Failed to load local MCP store:', err);
    }
  }

  private persistLocal() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const now = Date.now();
      this.state.authRequests = this.state.authRequests.filter(r => r.expiresAt > now - 60000);
      this.state.authCodes = this.state.authCodes.filter(c => c.expiresAt > now - 60000);
      this.state.confirmations = this.state.confirmations.filter(c => c.expiresAt > now - 3600000);
      fs.writeFileSync(MCP_DATA_FILE, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (err) {
      console.error('[MCP Store] Failed to persist local MCP store:', err);
    }
  }

  // --- OAuth Clients ---
  async getClient(clientId: string): Promise<OAuthClientInformationFull | undefined> {
    if (isMongoReady()) {
      const doc = await McpClientModel.findOne({ client_id: clientId }).lean();
      if (!doc) return undefined;
      return {
        client_id: doc.client_id,
        client_secret: doc.client_secret,
        client_secret_expires_at: doc.client_secret_expires_at,
        client_id_issued_at: doc.client_id_issued_at,
        client_name: doc.client_name,
        redirect_uris: doc.redirect_uris,
        grant_types: doc.grant_types,
        response_types: doc.response_types,
        token_endpoint_auth_method: doc.token_endpoint_auth_method,
        scope: doc.scope,
        client_uri: doc.client_uri,
        logo_uri: doc.logo_uri,
      };
    }
    return this.state.clients.find(c => c.client_id === clientId);
  }

  async saveClient(client: OAuthClientInformationFull): Promise<OAuthClientInformationFull> {
    if (isMongoReady()) {
      await McpClientModel.findOneAndUpdate(
        { client_id: client.client_id },
        { $set: client },
        { upsert: true, new: true }
      );
      return client;
    }
    const idx = this.state.clients.findIndex(c => c.client_id === client.client_id);
    if (idx >= 0) {
      this.state.clients[idx] = client;
    } else {
      this.state.clients.push(client);
    }
    this.persistLocal();
    return client;
  }

  // --- Pending OAuth Authorization Requests ---
  async createAuthRequest(req: StoredAuthRequest): Promise<void> {
    if (isMongoReady()) {
      await McpAuthRequestModel.create(req);
      return;
    }
    this.state.authRequests.push(req);
    this.persistLocal();
  }

  async getAuthRequest(requestId: string): Promise<StoredAuthRequest | null> {
    if (isMongoReady()) {
      const doc = await McpAuthRequestModel.findOne({ requestId }).lean();
      return doc ? {
        requestId: doc.requestId,
        clientId: doc.clientId,
        clientName: doc.clientName,
        redirectUri: doc.redirectUri,
        state: doc.state,
        codeChallenge: doc.codeChallenge,
        requestedScopes: doc.requestedScopes,
        resource: doc.resource,
        expiresAt: doc.expiresAt,
        consumed: doc.consumed,
      } : null;
    }
    return this.state.authRequests.find(r => r.requestId === requestId) || null;
  }

  async consumeAuthRequest(requestId: string): Promise<StoredAuthRequest | null> {
    if (isMongoReady()) {
      const doc = await McpAuthRequestModel.findOneAndUpdate(
        { requestId, consumed: false, expiresAt: { $gt: Date.now() } },
        { $set: { consumed: true } },
        { new: true }
      ).lean();
      return doc ? {
        requestId: doc.requestId,
        clientId: doc.clientId,
        clientName: doc.clientName,
        redirectUri: doc.redirectUri,
        state: doc.state,
        codeChallenge: doc.codeChallenge,
        requestedScopes: doc.requestedScopes,
        resource: doc.resource,
        expiresAt: doc.expiresAt,
        consumed: doc.consumed,
      } : null;
    }
    const item = this.state.authRequests.find(
      r => r.requestId === requestId && !r.consumed && r.expiresAt > Date.now()
    );
    if (!item) return null;
    item.consumed = true;
    this.persistLocal();
    return item;
  }

  // --- OAuth Authorization Codes ---
  async createAuthCode(rawCode: string, data: Omit<StoredAuthCode, 'codeHash' | 'used'>): Promise<void> {
    const record: StoredAuthCode = {
      ...data,
      codeHash: sha256Hex(rawCode),
      used: false,
    };
    if (isMongoReady()) {
      await McpAuthCodeModel.create(record);
      return;
    }
    this.state.authCodes.push(record);
    this.persistLocal();
  }

  async getAuthCode(rawCode: string): Promise<StoredAuthCode | null> {
    const codeHash = sha256Hex(rawCode);
    if (isMongoReady()) {
      const doc = await McpAuthCodeModel.findOne({ codeHash }).lean();
      return doc ? {
        codeHash: doc.codeHash,
        clientId: doc.clientId,
        userId: doc.userId,
        redirectUri: doc.redirectUri,
        codeChallenge: doc.codeChallenge,
        scopes: doc.scopes,
        resource: doc.resource,
        expiresAt: doc.expiresAt,
        used: doc.used,
      } : null;
    }
    return this.state.authCodes.find(c => c.codeHash === codeHash) || null;
  }

  async consumeAuthCode(rawCode: string, clientId: string): Promise<StoredAuthCode | null> {
    const codeHash = sha256Hex(rawCode);
    if (isMongoReady()) {
      const doc = await McpAuthCodeModel.findOneAndUpdate(
        { codeHash, clientId, used: false, expiresAt: { $gt: Date.now() } },
        { $set: { used: true } },
        { new: true }
      ).lean();
      return doc ? {
        codeHash: doc.codeHash,
        clientId: doc.clientId,
        userId: doc.userId,
        redirectUri: doc.redirectUri,
        codeChallenge: doc.codeChallenge,
        scopes: doc.scopes,
        resource: doc.resource,
        expiresAt: doc.expiresAt,
        used: doc.used,
      } : null;
    }
    const item = this.state.authCodes.find(
      c => c.codeHash === codeHash && c.clientId === clientId && !c.used && c.expiresAt > Date.now()
    );
    if (!item) return null;
    item.used = true;
    this.persistLocal();
    return item;
  }

  // --- OAuth Access & Refresh Tokens ---
  async createTokenPair(params: {
    userId: string;
    clientId: string;
    clientName: string;
    scopes: string[];
    resource?: string;
    accessTtlSeconds?: number;
    refreshTtlSeconds?: number;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    record: StoredTokenRecord;
  }> {
    const accessTtlSeconds = params.accessTtlSeconds ?? 3600; // 1 hour
    const refreshTtlSeconds = params.refreshTtlSeconds ?? 30 * 24 * 3600; // 30 days
    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = `lnm_${generateOpaqueSecret(32)}`;
    const refreshToken = `lnr_${generateOpaqueSecret(32)}`;
    const record: StoredTokenRecord = {
      id: `tok_${crypto.randomBytes(8).toString('hex')}`,
      accessTokenHash: sha256Hex(accessToken),
      refreshTokenHash: sha256Hex(refreshToken),
      userId: params.userId,
      clientId: params.clientId,
      clientName: params.clientName,
      scopes: params.scopes,
      resource: params.resource,
      expiresAt: nowSec + accessTtlSeconds,
      refreshExpiresAt: nowSec + refreshTtlSeconds,
      createdAt: new Date().toISOString(),
    };

    if (isMongoReady()) {
      await McpTokenModel.create({
        tokenId: record.id,
        accessTokenHash: record.accessTokenHash,
        refreshTokenHash: record.refreshTokenHash,
        userId: record.userId,
        clientId: record.clientId,
        clientName: record.clientName,
        scopes: record.scopes,
        resource: record.resource,
        expiresAt: record.expiresAt,
        refreshExpiresAt: record.refreshExpiresAt,
      });
    } else {
      this.state.tokens.unshift(record);
      this.persistLocal();
    }

    return { accessToken, refreshToken, expiresIn: accessTtlSeconds, record };
  }

  async findByAccessToken(rawToken: string): Promise<StoredTokenRecord | null> {
    const hash = sha256Hex(rawToken);
    if (isMongoReady()) {
      const doc = await McpTokenModel.findOne({ accessTokenHash: hash }).lean();
      if (!doc) return null;
      return {
        id: doc.tokenId,
        accessTokenHash: doc.accessTokenHash,
        refreshTokenHash: doc.refreshTokenHash,
        userId: doc.userId,
        clientId: doc.clientId,
        clientName: doc.clientName,
        scopes: doc.scopes,
        resource: doc.resource,
        expiresAt: doc.expiresAt,
        refreshExpiresAt: doc.refreshExpiresAt,
        revokedAt: doc.revokedAt,
        createdAt: (doc as any).createdAt?.toISOString?.() || new Date().toISOString(),
        lastUsedAt: doc.lastUsedAt,
      };
    }
    return this.state.tokens.find(t => t.accessTokenHash === hash) || null;
  }

  async touchTokenLastUsed(tokenId: string): Promise<void> {
    const now = new Date().toISOString();
    if (isMongoReady()) {
      await McpTokenModel.updateOne({ tokenId }, { $set: { lastUsedAt: now } });
      return;
    }
    const t = this.state.tokens.find(item => item.id === tokenId);
    if (t) {
      t.lastUsedAt = now;
      this.persistLocal();
    }
  }

  async findByRefreshToken(rawRefreshToken: string, clientId: string): Promise<StoredTokenRecord | null> {
    const hash = sha256Hex(rawRefreshToken);
    if (isMongoReady()) {
      const doc = await McpTokenModel.findOne({ refreshTokenHash: hash, clientId }).lean();
      if (!doc) return null;
      return {
        id: doc.tokenId,
        accessTokenHash: doc.accessTokenHash,
        refreshTokenHash: doc.refreshTokenHash,
        userId: doc.userId,
        clientId: doc.clientId,
        clientName: doc.clientName,
        scopes: doc.scopes,
        resource: doc.resource,
        expiresAt: doc.expiresAt,
        refreshExpiresAt: doc.refreshExpiresAt,
        revokedAt: doc.revokedAt,
        createdAt: (doc as any).createdAt?.toISOString?.() || new Date().toISOString(),
        lastUsedAt: doc.lastUsedAt,
      };
    }
    return this.state.tokens.find(t => t.refreshTokenHash === hash && t.clientId === clientId) || null;
  }

  async revokeTokenByValue(rawToken: string, clientId?: string): Promise<boolean> {
    const hash = sha256Hex(rawToken);
    const now = new Date().toISOString();
    if (isMongoReady()) {
      const query: any = {
        $or: [{ accessTokenHash: hash }, { refreshTokenHash: hash }],
      };
      if (clientId) query.clientId = clientId;
      const res = await McpTokenModel.updateMany(query, { $set: { revokedAt: now } });
      return res.modifiedCount > 0;
    }
    let changed = false;
    for (const t of this.state.tokens) {
      if ((t.accessTokenHash === hash || t.refreshTokenHash === hash) && (!clientId || t.clientId === clientId)) {
        t.revokedAt = now;
        changed = true;
      }
    }
    if (changed) this.persistLocal();
    return changed;
  }

  async revokeTokenByIdForUser(userId: string, tokenId: string): Promise<boolean> {
    const now = new Date().toISOString();
    if (isMongoReady()) {
      const res = await McpTokenModel.updateOne(
        { tokenId, userId, revokedAt: { $exists: false } },
        { $set: { revokedAt: now } }
      );
      if (res.modifiedCount === 0) {
        const res2 = await McpTokenModel.updateOne(
          { tokenId, userId },
          { $set: { revokedAt: now } }
        );
        return res2.matchedCount > 0;
      }
      return true;
    }
    const t = this.state.tokens.find(item => item.id === tokenId && item.userId === userId);
    if (!t) return false;
    t.revokedAt = now;
    this.persistLocal();
    return true;
  }

  async listUserTokens(userId: string): Promise<Array<Omit<StoredTokenRecord, 'accessTokenHash' | 'refreshTokenHash'>>> {
    if (isMongoReady()) {
      const docs = await McpTokenModel.find({ userId }).sort({ createdAt: -1 }).limit(50).lean();
      return docs.map(d => ({
        id: d.tokenId,
        userId: d.userId,
        clientId: d.clientId,
        clientName: d.clientName,
        scopes: d.scopes,
        resource: d.resource,
        expiresAt: d.expiresAt,
        refreshExpiresAt: d.refreshExpiresAt,
        revokedAt: d.revokedAt,
        createdAt: (d as any).createdAt?.toISOString?.() || new Date().toISOString(),
        lastUsedAt: d.lastUsedAt,
      }));
    }
    return this.state.tokens
      .filter(t => t.userId === userId)
      .slice(0, 50)
      .map(({ accessTokenHash: _a, refreshTokenHash: _r, ...rest }) => rest);
  }

  // --- Per-User Tool-Level Permissions & Settings ---
  async getUserSettings(userId: string): Promise<McpUserSettings> {
    const defaultSettings: McpUserSettings = {
      userId,
      mcpEnabled: true,
      allowedScopes: [...MCP_SCOPES],
      disabledTools: [],
      confirmationMode: 'chat_confirm',
      updatedAt: new Date().toISOString(),
    };

    if (isMongoReady()) {
      const doc = await McpUserSettingsModel.findOne({ userId }).lean();
      if (!doc) return defaultSettings;
      return {
        userId: doc.userId,
        mcpEnabled: doc.mcpEnabled,
        allowedScopes: doc.allowedScopes && doc.allowedScopes.length > 0 ? doc.allowedScopes : [...MCP_SCOPES],
        disabledTools: doc.disabledTools || [],
        confirmationMode: (doc.confirmationMode as ConfirmationMode) || 'chat_confirm',
        updatedAt: (doc as any).updatedAt?.toISOString?.() || new Date().toISOString(),
      };
    }

    const found = this.state.userSettings.find(s => s.userId === userId);
    return found || defaultSettings;
  }

  async updateUserSettings(userId: string, updates: Partial<McpUserSettings>): Promise<McpUserSettings> {
    const current = await this.getUserSettings(userId);
    const next: McpUserSettings = {
      userId,
      mcpEnabled: updates.mcpEnabled !== undefined ? Boolean(updates.mcpEnabled) : current.mcpEnabled,
      allowedScopes: Array.isArray(updates.allowedScopes)
        ? Array.from(new Set(updates.allowedScopes.filter((s): s is string => typeof s === 'string')))
        : current.allowedScopes,
      disabledTools: Array.isArray(updates.disabledTools)
        ? Array.from(new Set(updates.disabledTools.filter((t): t is string => typeof t === 'string')))
        : current.disabledTools,
      confirmationMode:
        updates.confirmationMode === 'ui_approval' || updates.confirmationMode === 'chat_confirm'
          ? updates.confirmationMode
          : current.confirmationMode,
      updatedAt: new Date().toISOString(),
    };

    if (isMongoReady()) {
      await McpUserSettingsModel.findOneAndUpdate(
        { userId },
        { $set: next },
        { upsert: true, new: true }
      );
      return next;
    }

    const idx = this.state.userSettings.findIndex(s => s.userId === userId);
    if (idx >= 0) {
      this.state.userSettings[idx] = next;
    } else {
      this.state.userSettings.push(next);
    }
    this.persistLocal();
    return next;
  }

  // --- Sensitive Operation Confirmations ---
  async createConfirmation(params: {
    userId: string;
    clientId: string;
    clientName: string;
    toolName: string;
    argsHash: string;
    actionSummary: string;
    requiresUiApproval: boolean;
  }): Promise<{ confirmation: McpConfirmation; rawToken: string }> {
    const rawToken = `lnc_${generateOpaqueSecret(18)}`;
    const confirmation: McpConfirmation = {
      id: `conf_${crypto.randomBytes(8).toString('hex')}`,
      tokenHash: sha256Hex(rawToken),
      userId: params.userId,
      clientId: params.clientId,
      clientName: params.clientName,
      toolName: params.toolName,
      argsHash: params.argsHash,
      actionSummary: params.actionSummary,
      requiresUiApproval: params.requiresUiApproval,
      status: 'pending',
      expiresAt: Date.now() + 5 * 60 * 1000, // 5 minute expiry
      createdAt: new Date().toISOString(),
    };

    if (isMongoReady()) {
      await McpConfirmationModel.create({
        confirmationId: confirmation.id,
        tokenHash: confirmation.tokenHash,
        userId: confirmation.userId,
        clientId: confirmation.clientId,
        clientName: confirmation.clientName,
        toolName: confirmation.toolName,
        argsHash: confirmation.argsHash,
        actionSummary: confirmation.actionSummary,
        requiresUiApproval: confirmation.requiresUiApproval,
        status: confirmation.status,
        expiresAt: confirmation.expiresAt,
      });
    } else {
      this.state.confirmations.unshift(confirmation);
      this.persistLocal();
    }

    return { confirmation, rawToken };
  }

  async consumeConfirmation(params: {
    rawToken: string;
    userId: string;
    toolName: string;
    argsHash: string;
  }): Promise<{ ok: boolean; reason?: string; confirmationId?: string }> {
    const tokenHash = sha256Hex(params.rawToken);
    const now = Date.now();

    if (isMongoReady()) {
      const doc = await McpConfirmationModel.findOne({ tokenHash, userId: params.userId });
      if (!doc) return { ok: false, reason: 'Invalid or unknown confirmation token.' };
      if (doc.expiresAt <= now) return { ok: false, reason: 'Confirmation token has expired. Request a new confirmation.' };
      if (doc.status === 'consumed') return { ok: false, reason: 'Confirmation token has already been used.' };
      if (doc.status === 'rejected') return { ok: false, reason: 'Operation was rejected by the user.' };
      if (doc.toolName !== params.toolName || doc.argsHash !== params.argsHash) {
        return { ok: false, reason: 'Confirmation token does not match the requested tool or target arguments.' };
      }
      if (doc.requiresUiApproval && doc.status !== 'approved') {
        return { ok: false, reason: 'This sensitive operation requires user approval in LifeNote AI Settings -> MCP Server before proceeding.' };
      }
      doc.status = 'consumed';
      doc.resolvedAt = new Date().toISOString();
      await doc.save();
      return { ok: true, confirmationId: doc.confirmationId };
    }

    const item = this.state.confirmations.find(c => c.tokenHash === tokenHash && c.userId === params.userId);
    if (!item) return { ok: false, reason: 'Invalid or unknown confirmation token.' };
    if (item.expiresAt <= now) return { ok: false, reason: 'Confirmation token has expired. Request a new confirmation.' };
    if (item.status === 'consumed') return { ok: false, reason: 'Confirmation token has already been used.' };
    if (item.status === 'rejected') return { ok: false, reason: 'Operation was rejected by the user.' };
    if (item.toolName !== params.toolName || item.argsHash !== params.argsHash) {
      return { ok: false, reason: 'Confirmation token does not match the requested tool or target arguments.' };
    }
    if (item.requiresUiApproval && item.status !== 'approved') {
      return { ok: false, reason: 'This sensitive operation requires user approval in LifeNote AI Settings -> MCP Server before proceeding.' };
    }
    item.status = 'consumed';
    item.resolvedAt = new Date().toISOString();
    this.persistLocal();
    return { ok: true, confirmationId: item.id };
  }

  async resolveConfirmationByUser(userId: string, confirmationId: string, approve: boolean): Promise<McpConfirmation | null> {
    const nextStatus = approve ? 'approved' : 'rejected';
    const resolvedAt = new Date().toISOString();
    if (isMongoReady()) {
      const doc = await McpConfirmationModel.findOneAndUpdate(
        { confirmationId, userId, status: 'pending', expiresAt: { $gt: Date.now() } },
        { $set: { status: nextStatus, resolvedAt } },
        { new: true }
      ).lean();
      if (!doc) return null;
      return {
        id: doc.confirmationId,
        tokenHash: doc.tokenHash,
        userId: doc.userId,
        clientId: doc.clientId,
        clientName: doc.clientName,
        toolName: doc.toolName,
        argsHash: doc.argsHash,
        actionSummary: doc.actionSummary,
        requiresUiApproval: doc.requiresUiApproval,
        status: doc.status,
        expiresAt: doc.expiresAt,
        createdAt: (doc as any).createdAt?.toISOString?.() || new Date().toISOString(),
        resolvedAt: doc.resolvedAt,
      };
    }

    const item = this.state.confirmations.find(
      c => c.id === confirmationId && c.userId === userId && c.status === 'pending' && c.expiresAt > Date.now()
    );
    if (!item) return null;
    item.status = nextStatus;
    item.resolvedAt = resolvedAt;
    this.persistLocal();
    return item;
  }

  async listUserConfirmations(userId: string): Promise<Array<Omit<McpConfirmation, 'tokenHash' | 'argsHash'>>> {
    const now = Date.now();
    if (isMongoReady()) {
      const docs = await McpConfirmationModel.find({ userId, expiresAt: { $gt: now - 3600000 } })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean();
      return docs.map(d => ({
        id: d.confirmationId,
        userId: d.userId,
        clientId: d.clientId,
        clientName: d.clientName,
        toolName: d.toolName,
        actionSummary: d.actionSummary,
        requiresUiApproval: d.requiresUiApproval,
        status: d.status,
        expiresAt: d.expiresAt,
        createdAt: (d as any).createdAt?.toISOString?.() || new Date().toISOString(),
        resolvedAt: d.resolvedAt,
      }));
    }
    return this.state.confirmations
      .filter(c => c.userId === userId && c.expiresAt > now - 3600000)
      .slice(0, 30)
      .map(({ tokenHash: _t, argsHash: _a, ...rest }) => rest);
  }

  // --- Tool Execution Audit Logs ---
  async recordAuditLog(log: Omit<McpAuditLog, 'id' | 'createdAt'>): Promise<McpAuditLog> {
    const entry: McpAuditLog = {
      ...log,
      id: `log_${crypto.randomBytes(8).toString('hex')}`,
      createdAt: new Date().toISOString(),
    };
    if (isMongoReady()) {
      await McpAuditLogModel.create({
        logId: entry.id,
        userId: entry.userId,
        clientId: entry.clientId,
        clientName: entry.clientName,
        sessionId: entry.sessionId,
        toolName: entry.toolName,
        category: entry.category,
        sensitive: entry.sensitive,
        status: entry.status,
        argsSummary: entry.argsSummary,
        resultSummary: entry.resultSummary,
        durationMs: entry.durationMs,
        confirmationId: entry.confirmationId,
      });
      return entry;
    }

    this.state.auditLogs.unshift(entry);
    // Keep at most 1000 total logs in local store
    if (this.state.auditLogs.length > 1000) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 1000);
    }
    this.persistLocal();
    return entry;
  }

  async listAuditLogs(userId: string, limit = 100): Promise<McpAuditLog[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    if (isMongoReady()) {
      const docs = await McpAuditLogModel.find({ userId })
        .sort({ createdAt: -1 })
        .limit(safeLimit)
        .lean();
      return docs.map(d => ({
        id: d.logId,
        userId: d.userId,
        clientId: d.clientId,
        clientName: d.clientName,
        sessionId: d.sessionId,
        toolName: d.toolName,
        category: d.category,
        sensitive: d.sensitive,
        status: d.status as McpAuditLog['status'],
        argsSummary: d.argsSummary,
        resultSummary: d.resultSummary,
        durationMs: d.durationMs,
        confirmationId: d.confirmationId,
        createdAt: (d as any).createdAt?.toISOString?.() || new Date().toISOString(),
      }));
    }
    return this.state.auditLogs.filter(l => l.userId === userId).slice(0, safeLimit);
  }
}

export const mcpStore = new McpStore();
