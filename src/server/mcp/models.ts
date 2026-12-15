import mongoose, { Schema, Document } from 'mongoose';

export interface IMcpClientDoc extends Document {
  client_id: string;
  client_secret?: string;
  client_secret_expires_at?: number;
  client_id_issued_at: number;
  client_name?: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: string;
  scope?: string;
  client_uri?: string;
  logo_uri?: string;
}

const McpClientSchema = new Schema<IMcpClientDoc>({
  client_id: { type: String, required: true, unique: true, index: true },
  client_secret: { type: String },
  client_secret_expires_at: { type: Number },
  client_id_issued_at: { type: Number, required: true },
  client_name: { type: String },
  redirect_uris: { type: [String], default: [] },
  grant_types: { type: [String], default: ['authorization_code', 'refresh_token'] },
  response_types: { type: [String], default: ['code'] },
  token_endpoint_auth_method: { type: String, default: 'none' },
  scope: { type: String },
  client_uri: { type: String },
  logo_uri: { type: String },
}, { timestamps: true });

export interface IMcpAuthRequestDoc extends Document {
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

const McpAuthRequestSchema = new Schema<IMcpAuthRequestDoc>({
  requestId: { type: String, required: true, unique: true, index: true },
  clientId: { type: String, required: true },
  clientName: { type: String, default: 'MCP Client' },
  redirectUri: { type: String, required: true },
  state: { type: String },
  codeChallenge: { type: String, required: true },
  requestedScopes: { type: [String], default: [] },
  resource: { type: String },
  expiresAt: { type: Number, required: true },
  consumed: { type: Boolean, default: false },
}, { timestamps: true });

export interface IMcpAuthCodeDoc extends Document {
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

const McpAuthCodeSchema = new Schema<IMcpAuthCodeDoc>({
  codeHash: { type: String, required: true, unique: true, index: true },
  clientId: { type: String, required: true },
  userId: { type: String, required: true, index: true },
  redirectUri: { type: String, required: true },
  codeChallenge: { type: String, required: true },
  scopes: { type: [String], default: [] },
  resource: { type: String },
  expiresAt: { type: Number, required: true },
  used: { type: Boolean, default: false },
}, { timestamps: true });

export interface IMcpTokenDoc extends Document {
  tokenId: string;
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
  lastUsedAt?: string;
}

const McpTokenSchema = new Schema<IMcpTokenDoc>({
  tokenId: { type: String, required: true, unique: true, index: true },
  accessTokenHash: { type: String, required: true, index: true },
  refreshTokenHash: { type: String, index: true },
  userId: { type: String, required: true, index: true },
  clientId: { type: String, required: true },
  clientName: { type: String, default: 'MCP Client' },
  scopes: { type: [String], default: [] },
  resource: { type: String },
  expiresAt: { type: Number, required: true },
  refreshExpiresAt: { type: Number },
  revokedAt: { type: String },
  lastUsedAt: { type: String },
}, { timestamps: true });

export interface IMcpUserSettingsDoc extends Document {
  userId: string;
  mcpEnabled: boolean;
  allowedScopes: string[];
  disabledTools: string[];
  confirmationMode: 'chat_confirm' | 'ui_approval';
}

const McpUserSettingsSchema = new Schema<IMcpUserSettingsDoc>({
  userId: { type: String, required: true, unique: true, index: true },
  mcpEnabled: { type: Boolean, default: true },
  allowedScopes: { type: [String], default: [] },
  disabledTools: { type: [String], default: [] },
  confirmationMode: { type: String, enum: ['chat_confirm', 'ui_approval'], default: 'chat_confirm' },
}, { timestamps: true });

export interface IMcpConfirmationDoc extends Document {
  confirmationId: string;
  tokenHash: string;
  userId: string;
  clientId: string;
  clientName: string;
  toolName: string;
  argsHash: string;
  actionSummary: string;
  requiresUiApproval: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'consumed';
  expiresAt: number;
  resolvedAt?: string;
}

const McpConfirmationSchema = new Schema<IMcpConfirmationDoc>({
  confirmationId: { type: String, required: true, unique: true, index: true },
  tokenHash: { type: String, required: true, index: true },
  userId: { type: String, required: true, index: true },
  clientId: { type: String, required: true },
  clientName: { type: String, default: 'MCP Client' },
  toolName: { type: String, required: true },
  argsHash: { type: String, required: true },
  actionSummary: { type: String, required: true },
  requiresUiApproval: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'consumed'], default: 'pending' },
  expiresAt: { type: Number, required: true },
  resolvedAt: { type: String },
}, { timestamps: true });

export interface IMcpAuditLogDoc extends Document {
  logId: string;
  userId: string;
  clientId: string;
  clientName: string;
  sessionId: string;
  toolName: string;
  category: string;
  sensitive: boolean;
  status: string;
  argsSummary: string;
  resultSummary: string;
  durationMs: number;
  confirmationId?: string;
}

const McpAuditLogSchema = new Schema<IMcpAuditLogDoc>({
  logId: { type: String, required: true, unique: true, index: true },
  userId: { type: String, required: true, index: true },
  clientId: { type: String, required: true },
  clientName: { type: String, default: 'MCP Client' },
  sessionId: { type: String, default: 'stateless' },
  toolName: { type: String, required: true },
  category: { type: String, required: true },
  sensitive: { type: Boolean, default: false },
  status: { type: String, required: true },
  argsSummary: { type: String, default: '{}' },
  resultSummary: { type: String, default: '' },
  durationMs: { type: Number, default: 0 },
  confirmationId: { type: String },
}, { timestamps: true });

McpAuditLogSchema.index({ userId: 1, createdAt: -1 });

export const McpClientModel = mongoose.models.McpClient || mongoose.model<IMcpClientDoc>('McpClient', McpClientSchema);
export const McpAuthRequestModel = mongoose.models.McpAuthRequest || mongoose.model<IMcpAuthRequestDoc>('McpAuthRequest', McpAuthRequestSchema);
export const McpAuthCodeModel = mongoose.models.McpAuthCode || mongoose.model<IMcpAuthCodeDoc>('McpAuthCode', McpAuthCodeSchema);
export const McpTokenModel = mongoose.models.McpToken || mongoose.model<IMcpTokenDoc>('McpToken', McpTokenSchema);
export const McpUserSettingsModel = mongoose.models.McpUserSettings || mongoose.model<IMcpUserSettingsDoc>('McpUserSettings', McpUserSettingsSchema);
export const McpConfirmationModel = mongoose.models.McpConfirmation || mongoose.model<IMcpConfirmationDoc>('McpConfirmation', McpConfirmationSchema);
export const McpAuditLogModel = mongoose.models.McpAuditLog || mongoose.model<IMcpAuditLogDoc>('McpAuditLog', McpAuditLogSchema);
