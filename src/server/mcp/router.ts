import crypto from 'crypto';
import express, { Request, Response, NextFunction, RequestHandler } from 'express';
import cors from 'cors';
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { mcpOAuthProvider } from './oauthProvider.js';
import { createUserMcpServer } from './tools.js';
import { MCP_SCOPES } from './types.js';
import { getRequestBaseUrl } from './utils.js';

interface ActiveMcpSession {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  userId: string;
  tokenId: string;
  lastActivityAt: number;
}

const activeSessions = new Map<string, ActiveMcpSession>();

// Sweep idle MCP sessions older than 30 minutes
const SESSION_IDLE_MS = 30 * 60 * 1000;
setInterval(() => {
  const cutoff = Date.now() - SESSION_IDLE_MS;
  for (const [sid, session] of activeSessions.entries()) {
    if (session.lastActivityAt < cutoff) {
      activeSessions.delete(sid);
      void session.transport.close().catch(() => {});
      void session.server.close().catch(() => {});
    }
  }
}, 5 * 60 * 1000).unref();

function isValidHttpOrigin(origin?: string): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function buildDynamicCors(options?: { allowCredentials?: boolean }): RequestHandler {
  return cors({
    origin: (origin, callback) => {
      // Allow same-origin / non-browser requests (no Origin header) or valid http/https browser origins (e.g. ai.com)
      if (!origin || isValidHttpOrigin(origin)) {
        callback(null, origin || false);
      } else {
        callback(null, false);
      }
    },
    credentials: Boolean(options?.allowCredentials),
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'mcp-session-id',
      'mcp-protocol-version',
      'Last-Event-ID',
    ],
    exposedHeaders: ['mcp-session-id', 'WWW-Authenticate'],
  });
}

function getDefaultBaseUrl(): string {
  const appUrl = process.env.APP_URL;
  if (appUrl) {
    try {
      return new URL(appUrl).origin;
    } catch {
      // ignore invalid APP_URL
    }
  }
  return 'http://localhost:3000';
}

export function createMcpRouter(): express.Router {
  const router = express.Router();
  const defaultBaseUrl = getDefaultBaseUrl();
  const mcpCors = buildDynamicCors({ allowCredentials: false });

  // Dynamic OAuth 2.0 Protected Resource Metadata (RFC 9728)
  const serveProtectedResourceMetadata = (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      resource: `${baseUrl}/mcp`,
      authorization_servers: [baseUrl],
      scopes_supported: [...MCP_SCOPES],
      bearer_methods_supported: ['header'],
      resource_name: 'LifeNote AI MCP Server',
    });
  };

  router.options('/.well-known/oauth-protected-resource', mcpCors);
  router.get('/.well-known/oauth-protected-resource', mcpCors, serveProtectedResourceMetadata);
  router.options('/.well-known/oauth-protected-resource/mcp', mcpCors);
  router.get('/.well-known/oauth-protected-resource/mcp', mcpCors, serveProtectedResourceMetadata);

  // Dynamic OAuth 2.0 Authorization Server Metadata (RFC 8414)
  const serveAuthServerMetadata = (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/authorize`,
      token_endpoint: `${baseUrl}/token`,
      registration_endpoint: `${baseUrl}/register`,
      revocation_endpoint: `${baseUrl}/revoke`,
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      scopes_supported: [...MCP_SCOPES],
      revocation_endpoint_auth_methods_supported: ['client_secret_post'],
      client_id_metadata_document_supported: true,
    });
  };

  router.options('/.well-known/oauth-authorization-server', mcpCors);
  router.get('/.well-known/oauth-authorization-server', mcpCors, serveAuthServerMetadata);
  router.options('/.well-known/oauth-authorization-server/mcp', mcpCors);
  router.get('/.well-known/oauth-authorization-server/mcp', mcpCors, serveAuthServerMetadata);

  // Official MCP SDK OAuth 2.0 PKCE Router (/authorize, /token, /register, /revoke)
  router.use(
    mcpAuthRouter({
      provider: mcpOAuthProvider,
      issuerUrl: new URL(defaultBaseUrl),
      baseUrl: new URL(defaultBaseUrl),
      resourceServerUrl: new URL(`${defaultBaseUrl}/mcp`),
      scopesSupported: [...MCP_SCOPES],
      resourceName: 'LifeNote AI MCP Server',
    })
  );

  // Strict OAuth Bearer Token check for Remote MCP Streamable HTTP endpoint
  const bearerAuthMiddleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const baseUrl = getRequestBaseUrl(req);
    return requireBearerAuth({
      verifier: mcpOAuthProvider,
      requiredScopes: ['mcp:tools'],
      resourceMetadataUrl: `${baseUrl}/.well-known/oauth-protected-resource/mcp`,
    })(req, res, next);
  };

  router.options('/mcp', mcpCors);

  router.all('/mcp', mcpCors, bearerAuthMiddleware, async (req: Request, res: Response): Promise<void> => {
    const auth = req.auth;
    const userId = auth?.extra?.userId as string | undefined;
    const userEmail = (auth?.extra?.userEmail as string | undefined) || '';
    const userName = (auth?.extra?.userName as string | undefined) || '';
    const clientName = (auth?.extra?.clientName as string | undefined) || auth?.clientId || 'MCP Client';
    const tokenId = (auth?.extra?.tokenId as string | undefined) || '';

    if (!auth || !userId) {
      res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Unauthorized: valid OAuth token required.' },
        id: null,
      });
      return;
    }

    if (req.method !== 'POST' && req.method !== 'GET' && req.method !== 'DELETE') {
      res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
      res.status(405).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed.' },
        id: null,
      });
      return;
    }

    const sessionIdHeader = typeof req.headers['mcp-session-id'] === 'string'
      ? req.headers['mcp-session-id'].trim()
      : '';

    try {
      if (sessionIdHeader) {
        const existingSession = activeSessions.get(sessionIdHeader);
        if (!existingSession) {
          res.status(404).json({
            jsonrpc: '2.0',
            error: { code: -32001, message: 'Session not found or expired. Re-initialize connection.' },
            id: null,
          });
          return;
        }

        // Strict multi-tenant isolation: prevent cross-user session hijacking
        if (existingSession.userId !== userId) {
          res.status(403).json({
            jsonrpc: '2.0',
            error: { code: -32003, message: 'Forbidden: session belongs to a different user.' },
            id: null,
          });
          return;
        }

        existingSession.lastActivityAt = Date.now();
        await existingSession.transport.handleRequest(req, res, req.body);
        return;
      }

      if (req.method === 'POST' && isInitializeRequest(req.body)) {
        const newSessionId = crypto.randomUUID();
        const { server } = await createUserMcpServer({
          userId,
          userEmail,
          userName,
          clientId: auth.clientId,
          clientName,
          tokenId,
          scopes: auth.scopes,
          sessionId: newSessionId,
        });

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => newSessionId,
          onsessioninitialized: (sid) => {
            activeSessions.set(sid, {
              transport,
              server,
              userId,
              tokenId,
              lastActivityAt: Date.now(),
            });
          },
          onsessionclosed: (sid) => {
            activeSessions.delete(sid);
            void server.close().catch(() => {});
          },
        });

        transport.onclose = () => {
          if (transport.sessionId) {
            activeSessions.delete(transport.sessionId);
          }
          void server.close().catch(() => {});
        };

        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      res.status(400).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Bad Request: Missing mcp-session-id header for non-initialization request.',
        },
        id: null,
      });
    } catch (err: any) {
      console.error('[MCP Transport] Error handling /mcp request:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal MCP server error.' },
          id: null,
        });
      }
    }
  });

  return router;
}
