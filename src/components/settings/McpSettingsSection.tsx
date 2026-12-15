import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import {
  Plug,
  Copy,
  Check,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Activity,
  Sliders,
  KeyRound,
} from 'lucide-react';

type McpOverviewData = Awaited<ReturnType<typeof api.mcp.getOverview>>;

export const McpSettingsSection: React.FC = () => {
  const [data, setData] = useState<McpOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      setError(null);
      const res = await api.mcp.getOverview();
      setData(res);
    } catch (err: any) {
      setError(err.message || 'Failed to load MCP server configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const showToast = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3000);
  };

  const handleCopyEndpoint = async () => {
    if (!data?.endpointUrl) return;
    try {
      await navigator.clipboard.writeText(data.endpointUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleUpdateSettings = async (updates: {
    mcpEnabled?: boolean;
    allowedScopes?: string[];
    disabledTools?: string[];
    confirmationMode?: 'chat_confirm' | 'ui_approval';
  }) => {
    if (!data) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.mcp.updateSettings(updates);
      setData(prev => (prev ? { ...prev, settings: res.settings } : prev));
      showToast('MCP permissions updated.');
    } catch (err: any) {
      setError(err.message || 'Failed to update MCP settings.');
    } finally {
      setSaving(false);
    }
  };

  const toggleScope = (scope: string) => {
    if (!data) return;
    const current = data.settings.allowedScopes;
    const next = current.includes(scope)
      ? current.filter(s => s !== scope)
      : [...current, scope];
    void handleUpdateSettings({ allowedScopes: next });
  };

  const toggleTool = (toolName: string) => {
    if (!data) return;
    const disabled = data.settings.disabledTools;
    const next = disabled.includes(toolName)
      ? disabled.filter(t => t !== toolName)
      : [...disabled, toolName];
    void handleUpdateSettings({ disabledTools: next });
  };

  const handleRevokeToken = async (tokenId: string) => {
    setError(null);
    try {
      await api.mcp.revokeToken(tokenId);
      await loadOverview();
      showToast('Client access token revoked.');
    } catch (err: any) {
      setError(err.message || 'Failed to revoke token.');
    }
  };

  const handleResolveConfirmation = async (confirmationId: string, approve: boolean) => {
    setError(null);
    try {
      await api.mcp.resolveConfirmation(confirmationId, approve);
      await loadOverview();
      showToast(approve ? 'Sensitive action approved.' : 'Sensitive action rejected.');
    } catch (err: any) {
      setError(err.message || 'Failed to resolve confirmation.');
    }
  };

  if (loading) {
    return (
      <section className="p-6 border border-neutral-200 rounded-xl bg-white shadow-xs flex items-center gap-2 text-xs text-neutral-500">
        <RefreshCw className="w-4 h-4 animate-spin" />
        <span>Loading Remote MCP Server configuration...</span>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="p-6 border border-red-200 rounded-xl bg-red-50 text-xs text-red-700">
        {error || 'Unable to load MCP settings.'}
      </section>
    );
  }

  const pendingConfirmations = data.confirmations.filter(
    c => c.status === 'pending' && c.expiresAt > Date.now()
  );
  const activeTokens = data.tokens.filter(t => !t.revokedAt && t.expiresAt * 1000 > Date.now());

  return (
    <div className="space-y-6">
      {statusMessage && (
        <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-lg text-xs text-neutral-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-neutral-900 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 1. Remote MCP Endpoint & ai.com Connection Guide */}
      <section className="p-6 border border-neutral-200 rounded-xl bg-white shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-neutral-100">
          <div className="flex items-center gap-2">
            <Plug className="w-4 h-4 text-neutral-900" />
            <div>
              <h2 className="text-sm font-bold text-neutral-900">Remote MCP Server (Streamable HTTP)</h2>
              <p className="text-[11px] text-neutral-500">
                Connect ai.com Universal MCP Client or any OAuth 2.0 PKCE MCP client to your personal account
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => handleUpdateSettings({ mcpEnabled: !data.settings.mcpEnabled })}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
              data.settings.mcpEnabled
                ? 'bg-neutral-900 text-white hover:bg-neutral-800'
                : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
            }`}
          >
            {data.settings.mcpEnabled ? 'MCP Enabled' : 'MCP Disabled'}
          </button>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-medium text-neutral-700">MCP Server Endpoint URL</label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={data.endpointUrl}
              className="flex-1 px-3 py-2 text-xs font-mono bg-neutral-50 border border-neutral-200 rounded-lg text-neutral-900"
            />
            <button
              type="button"
              onClick={handleCopyEndpoint}
              className="px-3.5 py-2 text-xs font-medium bg-neutral-900 text-white hover:bg-neutral-800 rounded-lg flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedUrl ? 'Copied' : 'Copy URL'}</span>
            </button>
          </div>
          <p className="text-[11px] text-neutral-400 font-mono truncate">
            OAuth Discovery: {data.oauthMetadataUrl}
          </p>
        </div>

        <div className="p-4 bg-neutral-50 border border-neutral-200 rounded-xl space-y-2 text-xs text-neutral-700">
          <h3 className="font-bold text-neutral-900">How to connect via ai.com Universal MCP Client</h3>
          <ol className="list-decimal list-inside space-y-1 text-[11px] text-neutral-600 leading-relaxed">
            <li>Open your ai.com Universal MCP Client and add a new Remote MCP Server (Streamable HTTP).</li>
            <li>Paste the MCP Server Endpoint URL above and select OAuth 2.0 (PKCE) authentication.</li>
            <li>Sign in with your own LifeNote AI credentials on the consent screen and approve the requested scopes.</li>
            <li>Only tools permitted for your account and approved scopes will appear and execute on your personal data.</li>
          </ol>
        </div>

        {/* Sensitive Confirmation Policy */}
        <div className="pt-2 border-t border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold text-neutral-900">Sensitive Action Confirmation Mode</h3>
            <p className="text-[11px] text-neutral-500">
              Controls how deletions and full-account exports are confirmed before execution
            </p>
          </div>
          <select
            value={data.settings.confirmationMode}
            disabled={saving}
            onChange={e =>
              handleUpdateSettings({
                confirmationMode: e.target.value as 'chat_confirm' | 'ui_approval',
              })
            }
            className="px-3 py-2 text-xs border border-neutral-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-neutral-900"
          >
            <option value="chat_confirm">Two-Step Chat Confirmation (Default)</option>
            <option value="ui_approval">Require Manual UI Approval Here</option>
          </select>
        </div>
      </section>

      {/* 2. Pending Sensitive Confirmations */}
      {pendingConfirmations.length > 0 && (
        <section className="p-6 border border-amber-200 rounded-xl bg-amber-50/40 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700" />
              <h2 className="text-sm font-bold text-neutral-900">Pending Sensitive Confirmations</h2>
            </div>
            <span className="text-[11px] font-mono text-amber-800">{pendingConfirmations.length} awaiting</span>
          </div>

          <div className="space-y-2">
            {pendingConfirmations.map(conf => (
              <div
                key={conf.id}
                className="p-3 bg-white border border-amber-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-0.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-neutral-900">{conf.toolName}</span>
                    <span className="text-[11px] text-neutral-500">via {conf.clientName}</span>
                  </div>
                  <p className="text-[11px] text-neutral-600">{conf.actionSummary}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleResolveConfirmation(conf.id, false)}
                    className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolveConfirmation(conf.id, true)}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 rounded-lg cursor-pointer"
                  >
                    Approve
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. Connected OAuth Clients & Active Tokens */}
      <section className="p-6 border border-neutral-200 rounded-xl bg-white shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-neutral-100">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-neutral-900" />
            <h2 className="text-sm font-bold text-neutral-900">Connected MCP Clients & Sessions</h2>
          </div>
          <span className="text-[11px] font-mono text-neutral-500">{activeTokens.length} active</span>
        </div>

        {data.tokens.length === 0 ? (
          <p className="text-xs text-neutral-500 py-2">
            No external AI clients have connected to your account yet.
          </p>
        ) : (
          <div className="divide-y divide-neutral-100 border border-neutral-200 rounded-xl overflow-hidden">
            {data.tokens.slice(0, 10).map(tok => {
              const isRevoked = Boolean(tok.revokedAt);
              const isExpired = tok.expiresAt * 1000 <= Date.now();
              return (
                <div key={tok.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-neutral-900">{tok.clientName}</span>
                      {isRevoked ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-500">Revoked</span>
                      ) : isExpired ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-500">Expired</span>
                      ) : (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Active
                        </span>
                      )}
                      <span className="text-[11px] font-mono text-neutral-400">{tok.scopes.length} scopes</span>
                    </div>
                    <p className="text-[11px] text-neutral-500">
                      Issued {new Date(tok.createdAt).toLocaleString()}
                      {tok.lastUsedAt ? ` · Last used ${new Date(tok.lastUsedAt).toLocaleString()}` : ''}
                    </p>
                  </div>

                  {!isRevoked && (
                    <button
                      type="button"
                      onClick={() => handleRevokeToken(tok.id)}
                      className="px-3 py-1.5 text-xs font-medium text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Revoke</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Granular Scope & Tool-Level Permissions */}
      <section className="p-6 border border-neutral-200 rounded-xl bg-white shadow-xs space-y-5">
        <div className="flex items-center gap-2 pb-2 border-b border-neutral-100">
          <Sliders className="w-4 h-4 text-neutral-900" />
          <div>
            <h2 className="text-sm font-bold text-neutral-900">Scope & Tool-Level Permissions</h2>
            <p className="text-[11px] text-neutral-500">
              Tools disabled here or missing an allowed scope are immediately hidden from MCP discovery and blocked from execution
            </p>
          </div>
        </div>

        {/* Account Scope Toggles */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-neutral-800">Allowed OAuth Scopes</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {data.scopeDefinitions.map(scope => {
              const enabled = data.settings.allowedScopes.includes(scope.scope);
              return (
                <button
                  key={scope.scope}
                  type="button"
                  disabled={saving}
                  onClick={() => toggleScope(scope.scope)}
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer flex items-start gap-2.5 ${
                    enabled
                      ? 'border-neutral-900 bg-neutral-50'
                      : 'border-neutral-200 bg-white opacity-60 hover:opacity-100'
                  }`}
                >
                  <div
                    className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      enabled ? 'bg-neutral-900 border-neutral-900 text-white' : 'border-neutral-300 text-transparent'
                    }`}
                  >
                    <Check className="w-3 h-3" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-neutral-900">{scope.label}</span>
                      <span className="text-[10px] font-mono text-neutral-400">{scope.scope}</span>
                    </div>
                    <p className="text-[11px] text-neutral-500 truncate">{scope.description}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Individual Tool Toggles */}
        <div className="space-y-2 pt-2 border-t border-neutral-100">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-neutral-800">Exposed MCP Tools ({data.toolsCatalog.length})</h3>
            <span className="text-[11px] text-neutral-400">
              {data.toolsCatalog.length - data.settings.disabledTools.length} enabled
            </span>
          </div>

          <div className="max-h-72 overflow-y-auto border border-neutral-200 rounded-xl divide-y divide-neutral-100">
            {data.toolsCatalog.map(tool => {
              const scopeAllowed = tool.requiredScopes.every(s => data.settings.allowedScopes.includes(s));
              const toolEnabled = !data.settings.disabledTools.includes(tool.name);
              const effectiveEnabled = data.settings.mcpEnabled && scopeAllowed && toolEnabled;
              return (
                <div key={tool.name} className="p-3 flex items-center justify-between gap-3 bg-white">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono font-semibold text-neutral-900">{tool.name}</span>
                      <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600">
                        {tool.category}
                      </span>
                      {tool.sensitive && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                          Sensitive
                        </span>
                      )}
                      {!scopeAllowed && (
                        <span className="text-[10px] text-neutral-400">Blocked by scope</span>
                      )}
                    </div>
                    <p className="text-[11px] text-neutral-500 truncate">{tool.description}</p>
                  </div>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => toggleTool(tool.name)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer shrink-0 transition-colors ${
                      effectiveEnabled
                        ? 'bg-neutral-900 text-white hover:bg-neutral-800'
                        : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                    }`}
                  >
                    {toolEnabled ? 'Allowed' : 'Blocked'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. Tool Execution Audit Logs */}
      <section className="p-6 border border-neutral-200 rounded-xl bg-white shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-neutral-100">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-neutral-900" />
            <h2 className="text-sm font-bold text-neutral-900">Tool Execution Logs</h2>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            className="px-2.5 py-1 text-xs font-medium text-neutral-700 bg-neutral-100 hover:bg-neutral-200 rounded-lg flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
        </div>

        {data.logs.length === 0 ? (
          <p className="text-xs text-neutral-500 py-2">No MCP tool executions recorded yet.</p>
        ) : (
          <div className="max-h-80 overflow-y-auto border border-neutral-200 rounded-xl divide-y divide-neutral-100">
            {data.logs.map(log => (
              <div key={log.id} className="p-3 space-y-1 text-xs bg-white">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    {log.status === 'success' || log.status === 'confirmed_success' ? (
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    ) : log.status === 'confirmation_required' ? (
                      <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    )}
                    <span className="font-mono font-semibold text-neutral-900">{log.toolName}</span>
                    <span className="text-[11px] text-neutral-500">· {log.clientName}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700">
                      {log.status}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-neutral-400">
                    {log.durationMs}ms · {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-500 font-mono truncate">Args: {log.argsSummary}</p>
                <p className="text-[11px] text-neutral-600 truncate">Result: {log.resultSummary}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
