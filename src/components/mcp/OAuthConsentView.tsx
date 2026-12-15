import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.js';
import { api } from '../../services/api.js';
import {
  ShieldCheck,
  AlertTriangle,
  Check,
  Lock,
  ArrowRight,
  LogOut,
  AlertCircle,
  Loader2,
} from 'lucide-react';

interface OAuthRequestDetails {
  requestId: string;
  clientId: string;
  clientName: string;
  requestedScopes: string[];
  scopeDefinitions: Array<{
    scope: string;
    label: string;
    description: string;
    category: string;
    sensitive?: boolean;
  }>;
  redirectUriOrigin: string;
  expiresAt: number;
}

export const OAuthConsentView: React.FC = () => {
  const { user, loading: authLoading, login, signup, logout } = useAuth();
  const [requestDetails, setRequestDetails] = useState<OAuthRequestDetails | null>(null);
  const [loadingReq, setLoadingReq] = useState(true);
  const [reqError, setReqError] = useState<string | null>(null);

  // Scope selection state
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Embedded login/signup state when user is not yet signed in
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const searchParams = new URLSearchParams(window.location.search);
  const requestId = searchParams.get('request_id') || '';

  useEffect(() => {
    let active = true;
    const loadRequest = async () => {
      if (!requestId) {
        setReqError('Missing OAuth authorization request_id.');
        setLoadingReq(false);
        return;
      }
      try {
        const data = await api.mcp.getOAuthRequest(requestId);
        if (!active) return;
        setRequestDetails(data);
        setSelectedScopes(data.requestedScopes);
      } catch (err: any) {
        if (!active) return;
        setReqError(err.message || 'Invalid or expired authorization request.');
      } finally {
        if (active) setLoadingReq(false);
      }
    };
    loadRequest();
    return () => {
      active = false;
    };
  }, [requestId]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      if (authMode === 'signup') {
        await signup(name, email, password);
      } else {
        await login(email, password);
      }
    } catch (err: any) {
      setAuthError(err.message || 'Authentication failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const toggleScope = (scope: string) => {
    if (scope === 'mcp:tools') return; // Core MCP access cannot be unchecked if approving
    setSelectedScopes(prev =>
      prev.includes(scope) ? prev.filter(s => s !== scope) : [...prev, scope]
    );
  };

  const handleDecision = async (approved: boolean) => {
    if (!requestDetails) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api.mcp.approveOAuthRequest({
        requestId: requestDetails.requestId,
        approved,
        approvedScopes: approved ? selectedScopes : [],
      });
      const parsed = new URL(res.redirectUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Unsafe redirect URL returned by server.');
      }
      window.location.assign(parsed.toString());
    } catch (err: any) {
      setSubmitError(err.message || 'Failed to complete authorization.');
      setSubmitting(false);
    }
  };

  if (loadingReq || authLoading) {
    return (
      <div className="min-h-screen bg-neutral-50 flex flex-col items-center justify-center p-6 space-y-3">
        <Loader2 className="w-6 h-6 animate-spin text-neutral-900" />
        <p className="text-xs font-mono text-neutral-500">Verifying OAuth 2.0 PKCE request...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-50 flex flex-col justify-between p-4 sm:p-6">
      <header className="max-w-lg w-full mx-auto py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-neutral-900 text-white flex items-center justify-center font-bold text-xs tracking-wider">
            LN
          </div>
          <span className="text-sm font-bold tracking-tight text-neutral-900">LifeNote AI</span>
        </div>
        <span className="text-[11px] font-mono text-neutral-500 flex items-center gap-1">
          <Lock className="w-3 h-3" /> OAuth 2.0 · PKCE (S256)
        </span>
      </header>

      <main className="max-w-lg w-full mx-auto my-auto py-6">
        <div className="bg-white border border-neutral-200 rounded-2xl shadow-sm p-6 sm:p-8 space-y-6">
          {reqError || !requestDetails ? (
            <div className="space-y-4 text-center py-4">
              <div className="w-10 h-10 rounded-full bg-red-50 border border-red-200 text-red-600 flex items-center justify-center mx-auto">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h1 className="text-base font-bold text-neutral-900">Authorization Request Unavailable</h1>
                <p className="text-xs text-neutral-600">{reqError || 'Request not found.'}</p>
              </div>
              <button
                type="button"
                onClick={() => window.location.assign('/')}
                className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white rounded-lg hover:bg-neutral-800 cursor-pointer"
              >
                Return to LifeNote AI
              </button>
            </div>
          ) : !user ? (
            <div className="space-y-5">
              <div className="space-y-1.5 border-b border-neutral-100 pb-4">
                <p className="text-[11px] font-mono uppercase tracking-wider text-neutral-500">
                  Connect Account to MCP Client
                </p>
                <h1 className="text-lg font-bold text-neutral-900">
                  Sign in to authorize <span className="underline decoration-neutral-300">{requestDetails.clientName}</span>
                </h1>
                <p className="text-xs text-neutral-500">
                  Each user connects strictly their own LifeNote AI account. Callback origin:{' '}
                  <span className="font-mono text-neutral-700">{requestDetails.redirectUriOrigin}</span>
                </p>
              </div>

              {authError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-3.5">
                {authMode === 'signup' && (
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="Your Name"
                      className="w-full px-3 py-2 text-xs border border-neutral-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-900"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3 py-2 text-xs border border-neutral-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 text-xs border border-neutral-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-900"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full py-2.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span>{authSubmitting ? 'Authenticating...' : authMode === 'signup' ? 'Create Account & Continue' : 'Sign In & Continue'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>

              <div className="text-center text-xs text-neutral-500 pt-2 border-t border-neutral-100">
                {authMode === 'login' ? (
                  <>
                    Need an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('signup');
                        setAuthError(null);
                      }}
                      className="font-semibold text-neutral-900 hover:underline cursor-pointer"
                    >
                      Create one
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('login');
                        setAuthError(null);
                      }}
                      className="font-semibold text-neutral-900 hover:underline cursor-pointer"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Connected Client Header */}
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-100 text-[11px] font-medium text-neutral-700">
                  <ShieldCheck className="w-3.5 h-3.5 text-neutral-900" />
                  <span>MCP Authorization Request</span>
                </div>
                <h1 className="text-lg font-bold text-neutral-900">
                  Authorize <span className="underline decoration-neutral-300">{requestDetails.clientName}</span>
                </h1>
                <p className="text-xs text-neutral-500">
                  This client is requesting scoped access to your LifeNote AI workspace and will redirect to{' '}
                  <span className="font-mono text-neutral-700">{requestDetails.redirectUriOrigin}</span>.
                </p>
              </div>

              {/* Active User Card */}
              <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-xl flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] text-neutral-500">Signed in as</p>
                  <p className="text-xs font-semibold text-neutral-900 truncate">
                    {user.name} <span className="font-normal text-neutral-500">({user.email})</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={logout}
                  className="px-2.5 py-1.5 text-[11px] font-medium text-neutral-600 hover:text-neutral-900 bg-white border border-neutral-200 rounded-lg flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Switch</span>
                </button>
              </div>

              {submitError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              {/* Requested Scopes Selection */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold text-neutral-900">Select Permitted Scopes</h2>
                  <span className="text-[11px] text-neutral-400">
                    {selectedScopes.length} of {requestDetails.scopeDefinitions.length} enabled
                  </span>
                </div>

                <div className="max-h-64 overflow-y-auto border border-neutral-200 rounded-xl divide-y divide-neutral-100">
                  {requestDetails.scopeDefinitions.map(scopeDef => {
                    const checked = selectedScopes.includes(scopeDef.scope);
                    const locked = scopeDef.scope === 'mcp:tools';
                    return (
                      <label
                        key={scopeDef.scope}
                        className={`flex items-start gap-3 p-3 text-xs transition-colors ${
                          locked ? 'bg-neutral-50/70' : 'hover:bg-neutral-50 cursor-pointer'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => toggleScope(scopeDef.scope)}
                          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                            checked
                              ? 'bg-neutral-900 border-neutral-900 text-white'
                              : 'bg-white border-neutral-300 text-transparent'
                          } ${locked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-neutral-900">{scopeDef.label}</span>
                            <span className="text-[10px] font-mono text-neutral-400">{scopeDef.scope}</span>
                            {scopeDef.sensitive && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                <AlertTriangle className="w-2.5 h-2.5" /> Confirmation Required
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-neutral-500 mt-0.5">{scopeDef.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-neutral-100">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDecision(false)}
                  className="px-4 py-2.5 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  Deny
                </button>
                <button
                  type="button"
                  disabled={submitting || selectedScopes.length === 0}
                  onClick={() => handleDecision(true)}
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shadow-xs"
                >
                  <span>{submitting ? 'Authorizing...' : 'Authorize & Connect'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="max-w-lg w-full mx-auto text-center text-[11px] text-neutral-400 py-2">
        Strict per-user isolation enforced · Revoke anytime in Settings → MCP & ai.com
      </footer>
    </div>
  );
};
