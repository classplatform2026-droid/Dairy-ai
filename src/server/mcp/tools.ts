import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { decryptSecret } from '../utils/crypto.js';
import {
  transformText,
  generatePlanBreakdown,
  executeSkillAdvanced,
  structureIdeaFromContent,
  analyzeIdeaAndSuggestImprovements,
} from '../services/ai.js';
import { mcpStore } from './store.js';
import { MCP_TOOLS_CATALOG, McpToolMetadata, McpUserSettings } from './types.js';
import { computeArgsHash, sanitizeSummary } from './utils.js';

export interface McpSessionContext {
  userId: string;
  userEmail: string;
  userName: string;
  clientId: string;
  clientName: string;
  tokenId: string;
  scopes: string[];
  sessionId: string;
}

const TOOL_META_BY_NAME = new Map<string, McpToolMetadata>(
  MCP_TOOLS_CATALOG.map(t => [t.name, t])
);

export function isToolPermitted(
  toolMeta: McpToolMetadata,
  grantedScopes: string[],
  settings: McpUserSettings
): boolean {
  if (!settings.mcpEnabled) return false;
  if (settings.disabledTools.includes(toolMeta.name)) return false;

  const grantedSet = new Set(grantedScopes);
  const allowedSet = new Set(settings.allowedScopes);

  return toolMeta.requiredScopes.every(
    scope => grantedSet.has(scope) && allowedSet.has(scope)
  );
}

async function getUserAiConfig(userId: string): Promise<{ customApiKey?: string; model: string }> {
  const user = await db.users.findById(userId);
  let customApiKey: string | undefined;
  if (user && (user as any).customApiKeyEncrypted) {
    try {
      customApiKey = decryptSecret((user as any).customApiKeyEncrypted);
    } catch {
      customApiKey = undefined;
    }
  }
  return {
    customApiKey,
    model: (user as any)?.selectedModel || 'gemini-3.8-flash',
  };
}

function jsonTextResult(payload: unknown, isError = false): CallToolResult {
  return {
    isError,
    content: [
      {
        type: 'text',
        text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export async function createUserMcpServer(sessionCtx: McpSessionContext): Promise<{
  server: McpServer;
  registeredToolNames: string[];
}> {
  const server = new McpServer(
    {
      name: 'LifeNote AI',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  const initialSettings = await mcpStore.getUserSettings(sessionCtx.userId);
  const registeredToolNames: string[] = [];

  async function runAuditedTool<TArgs extends Record<string, unknown>>(
    toolName: string,
    args: TArgs,
    extra: { authInfo?: AuthInfo; sessionId?: string },
    executor: (ctx: { userId: string }) => Promise<unknown>,
    describeSensitiveTarget?: (args: TArgs, userId: string) => Promise<{ ok: true; summary: string } | { ok: false; error: string }>
  ): Promise<CallToolResult> {
    const startMs = Date.now();
    const meta = TOOL_META_BY_NAME.get(toolName);
    if (!meta) {
      return jsonTextResult({ error: `Unknown tool: ${toolName}` }, true);
    }

    // Enforce tenant binding between verified token authInfo and MCP session context
    const authUserId = extra.authInfo?.extra?.userId as string | undefined;
    const effectiveUserId = authUserId || sessionCtx.userId;
    if (effectiveUserId !== sessionCtx.userId) {
      await mcpStore.recordAuditLog({
        userId: sessionCtx.userId,
        clientId: sessionCtx.clientId,
        clientName: sessionCtx.clientName,
        sessionId: sessionCtx.sessionId,
        toolName,
        category: meta.category,
        sensitive: meta.sensitive,
        status: 'denied',
        argsSummary: sanitizeSummary(args),
        resultSummary: 'Tenant session mismatch blocked.',
        durationMs: Date.now() - startMs,
      });
      return jsonTextResult({ error: 'Unauthorized: tenant session mismatch.' }, true);
    }

    // Re-check live account-level permissions on every call
    const liveSettings = await mcpStore.getUserSettings(effectiveUserId);
    const liveScopes = extra.authInfo?.scopes || sessionCtx.scopes;
    if (!isToolPermitted(meta, liveScopes, liveSettings)) {
      await mcpStore.recordAuditLog({
        userId: effectiveUserId,
        clientId: sessionCtx.clientId,
        clientName: sessionCtx.clientName,
        sessionId: sessionCtx.sessionId,
        toolName,
        category: meta.category,
        sensitive: meta.sensitive,
        status: 'denied',
        argsSummary: sanitizeSummary(args),
        resultSummary: 'Permission revoked or tool disabled by user.',
        durationMs: Date.now() - startMs,
      });
      return jsonTextResult(
        { error: `Permission denied: "${toolName}" is not permitted for this user or token.` },
        true
      );
    }

    let confirmationId: string | undefined;
    let wasConfirmed = false;

    if (meta.sensitive) {
      const argsHash = computeArgsHash(args);
      const rawConfirmToken = typeof args.confirmToken === 'string' ? args.confirmToken.trim() : '';

      if (!rawConfirmToken) {
        let actionSummary = `Execute sensitive tool "${toolName}"`;
        if (describeSensitiveTarget) {
          const targetCheck = await describeSensitiveTarget(args, effectiveUserId);
          if (!targetCheck.ok) {
            await mcpStore.recordAuditLog({
              userId: effectiveUserId,
              clientId: sessionCtx.clientId,
              clientName: sessionCtx.clientName,
              sessionId: sessionCtx.sessionId,
              toolName,
              category: meta.category,
              sensitive: true,
              status: 'error',
              argsSummary: sanitizeSummary(args),
              resultSummary: targetCheck.error,
              durationMs: Date.now() - startMs,
            });
            return jsonTextResult({ error: targetCheck.error }, true);
          }
          actionSummary = targetCheck.summary;
        }

        const requiresUiApproval = liveSettings.confirmationMode === 'ui_approval';
        const { confirmation, rawToken } = await mcpStore.createConfirmation({
          userId: effectiveUserId,
          clientId: sessionCtx.clientId,
          clientName: sessionCtx.clientName,
          toolName,
          argsHash,
          actionSummary,
          requiresUiApproval,
        });

        await mcpStore.recordAuditLog({
          userId: effectiveUserId,
          clientId: sessionCtx.clientId,
          clientName: sessionCtx.clientName,
          sessionId: sessionCtx.sessionId,
          toolName,
          category: meta.category,
          sensitive: true,
          status: 'confirmation_required',
          argsSummary: sanitizeSummary(args),
          resultSummary: `Awaiting confirmation (${confirmation.id}): ${actionSummary}`,
          durationMs: Date.now() - startMs,
          confirmationId: confirmation.id,
        });

        return jsonTextResult({
          status: 'confirmation_required',
          confirmationId: confirmation.id,
          confirmToken: rawToken,
          requiresUiApproval,
          actionSummary,
          expiresInSeconds: 300,
          instructions: requiresUiApproval
            ? 'Ask the user to open LifeNote AI -> Settings -> MCP & ai.com and click Approve on this pending confirmation, then retry this exact tool call with the same arguments plus confirmToken.'
            : 'Explain the irreversible impact clearly to the user and ask for explicit confirmation. Only after the user agrees, retry this exact tool call with the exact same arguments plus confirmToken.',
        });
      }

      const consumed = await mcpStore.consumeConfirmation({
        rawToken: rawConfirmToken,
        userId: effectiveUserId,
        toolName,
        argsHash,
      });

      if (!consumed.ok) {
        await mcpStore.recordAuditLog({
          userId: effectiveUserId,
          clientId: sessionCtx.clientId,
          clientName: sessionCtx.clientName,
          sessionId: sessionCtx.sessionId,
          toolName,
          category: meta.category,
          sensitive: true,
          status: 'denied',
          argsSummary: sanitizeSummary(args),
          resultSummary: consumed.reason || 'Confirmation check failed.',
          durationMs: Date.now() - startMs,
        });
        return jsonTextResult({ error: consumed.reason || 'Confirmation check failed.' }, true);
      }

      wasConfirmed = true;
      confirmationId = consumed.confirmationId;
    }

    try {
      const result = await executor({ userId: effectiveUserId });
      await mcpStore.recordAuditLog({
        userId: effectiveUserId,
        clientId: sessionCtx.clientId,
        clientName: sessionCtx.clientName,
        sessionId: sessionCtx.sessionId,
        toolName,
        category: meta.category,
        sensitive: meta.sensitive,
        status: wasConfirmed ? 'confirmed_success' : 'success',
        argsSummary: sanitizeSummary(args),
        resultSummary: sanitizeSummary(result),
        durationMs: Date.now() - startMs,
        confirmationId,
      });
      return jsonTextResult(result);
    } catch (err: any) {
      const message = err?.message || 'Tool execution failed.';
      await mcpStore.recordAuditLog({
        userId: effectiveUserId,
        clientId: sessionCtx.clientId,
        clientName: sessionCtx.clientName,
        sessionId: sessionCtx.sessionId,
        toolName,
        category: meta.category,
        sensitive: meta.sensitive,
        status: 'error',
        argsSummary: sanitizeSummary(args),
        resultSummary: sanitizeSummary(message),
        durationMs: Date.now() - startMs,
        confirmationId,
      });
      return jsonTextResult({ error: message }, true);
    }
  }

  function registerPermittedTool<InputShape extends z.ZodRawShape>(
    name: string,
    inputSchema: InputShape,
    handler: (
      args: z.infer<z.ZodObject<InputShape>>,
      extra: { authInfo?: AuthInfo; sessionId?: string }
    ) => Promise<CallToolResult>
  ) {
    const meta = TOOL_META_BY_NAME.get(name);
    if (!meta) return;
    if (!isToolPermitted(meta, sessionCtx.scopes, initialSettings)) {
      return;
    }

    registeredToolNames.push(name);
    server.registerTool(
      name,
      {
        title: meta.title,
        description: meta.description,
        inputSchema,
        annotations: {
          title: meta.title,
          readOnlyHint: meta.readOnly,
          destructiveHint: meta.sensitive,
          openWorldHint: false,
        },
      },
      handler as any
    );
  }

  // ==================== DASHBOARD ====================
  registerPermittedTool('dashboard_summary', {}, async (args, extra) =>
    runAuditedTool('dashboard_summary', args, extra, async ({ userId }) => {
      const [diaries, plans, books, ideas, skills, chats] = await Promise.all([
        db.diaries.findMany(userId),
        db.plans.findMany(userId),
        db.books.findMany(userId),
        db.ideas.findMany(userId),
        db.skills.findMany(userId),
        db.chats.findMany(userId),
      ]);
      return {
        stats: {
          totalDiaries: diaries.length,
          totalPlans: plans.length,
          activePlansCount: plans.filter((p: any) => p.status !== 'completed').length,
          totalBooks: books.length,
          totalIdeas: ideas.length,
          totalSkills: skills.length,
          totalChats: chats.length,
        },
        recentDiaries: diaries.slice(0, 5),
        activePlans: plans.filter((p: any) => p.status !== 'completed').slice(0, 5),
        books: books.slice(0, 5),
        recentIdeas: ideas.slice(0, 5),
        recentChats: chats.slice(0, 5),
      };
    })
  );

  // ==================== DIARIES ====================
  registerPermittedTool(
    'diary_list',
    {
      search: z.string().optional().describe('Search keyword in title or content'),
      tag: z.string().optional().describe('Filter by tag'),
      mood: z.string().optional().describe('Filter by mood'),
    },
    async (args, extra) =>
      runAuditedTool('diary_list', args, extra, async ({ userId }) => {
        const entries = await db.diaries.findMany(userId, args.search, args.tag, args.mood);
        return { count: entries.length, entries };
      })
  );

  registerPermittedTool(
    'diary_get_by_date',
    {
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Calendar date in YYYY-MM-DD format'),
    },
    async (args, extra) =>
      runAuditedTool('diary_get_by_date', args, extra, async ({ userId }) => {
        const entry = await db.diaries.findByDate(userId, args.date);
        return { date: args.date, entry: entry || null };
      })
  );

  registerPermittedTool(
    'diary_upsert_page',
    {
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Date in YYYY-MM-DD (defaults to today)'),
      content: z.string().min(1).describe('Diary reflection text to add or write'),
      title: z.string().optional().describe('Optional title for the day page'),
      mood: z.string().optional().describe('Mood such as thoughtful, peaceful, happy, energetic, reflective'),
      weather: z.string().optional(),
      tags: z.array(z.string()).optional(),
      location: z.string().optional(),
      favorite: z.boolean().optional(),
      mode: z.enum(['append', 'replace']).default('append').describe('append preserves existing text for this date; replace overwrites content'),
    },
    async (args, extra) =>
      runAuditedTool('diary_upsert_page', args, extra, async ({ userId }) => {
        const targetDate = args.date || new Date().toISOString().split('T')[0];
        const existing = await db.diaries.findByDate(userId, targetDate);

        if (existing) {
          const existingId = (existing as any).id || (existing as any)._id.toString();
          const prevContent = ((existing as any).content || '').trim();
          const newContent = args.content.trim();
          let finalContent = newContent;

          if (args.mode !== 'replace' && prevContent && newContent) {
            if (!newContent.includes(prevContent) && !prevContent.includes(newContent)) {
              finalContent = `${prevContent}\n\n${newContent}`;
            } else if (prevContent.includes(newContent)) {
              finalContent = prevContent;
            }
          }

          const updated = await db.diaries.update(userId, existingId, {
            title:
              (existing as any).title && !(existing as any).title.startsWith('Journal: 202')
                ? args.title || (existing as any).title
                : args.title || (existing as any).title,
            content: finalContent,
            mood: args.mood || (existing as any).mood,
            weather: args.weather || (existing as any).weather,
            tags: Array.isArray(args.tags)
              ? Array.from(new Set([...((existing as any).tags || []), ...args.tags]))
              : (existing as any).tags,
            location: args.location !== undefined ? args.location : (existing as any).location,
            favorite: args.favorite !== undefined ? args.favorite : (existing as any).favorite,
            date: targetDate,
          });
          return { action: 'updated', entry: updated };
        }

        const created = await db.diaries.create(userId, {
          title: args.title || `Journal: ${targetDate}`,
          content: args.content,
          mood: args.mood || 'thoughtful',
          weather: args.weather || 'sunny',
          tags: args.tags || [],
          location: args.location || '',
          date: targetDate,
          favorite: Boolean(args.favorite),
        });
        return { action: 'created', entry: created };
      })
  );

  registerPermittedTool(
    'diary_ai_update_page',
    {
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Calendar date YYYY-MM-DD (defaults to today)'),
      userMessage: z.string().min(1).describe('New thoughts, events, or update instructions for this day'),
    },
    async (args, extra) =>
      runAuditedTool('diary_ai_update_page', args, extra, async ({ userId }) => {
        const targetDate = args.date || new Date().toISOString().split('T')[0];
        const existing = await db.diaries.findByDate(userId, targetDate);
        const currentContent = ((existing as any)?.content || '').trim();
        const { customApiKey, model } = await getUserAiConfig(userId);

        const prompt = `You are LifeNote AI, a thoughtful and personal diary companion.
A diary is strictly organized by DATE. Each calendar day has ONE single continuous page.
Target Date: ${targetDate}

=== PREVIOUS DIARY TEXT FOR THIS DAY (${targetDate}) ===
${currentContent || "(No writing recorded yet for this date - this is the start of today's page)"}

=== USER'S MESSAGE / UPDATE INSTRUCTION ===
"${args.userMessage.trim()}"

TASK:
1. If no previous text exists, write a warm, personal first-person journal entry reflecting what the user shared.
2. If previous text exists, naturally weave new thoughts into the page or update specific details as instructed while preserving prior events.
3. Return ONLY valid JSON:
{
  "updatedContent": "Complete updated text for this date's page",
  "explanation": "Brief 1-sentence note of what was added or updated",
  "title": "Short title for this day",
  "mood": "thoughtful"
}`;

        const aiResult = await transformText({
          text: prompt,
          action: 'improve',
          customApiKey,
          model,
        });

        let parsed: any = {};
        try {
          const cleaned = aiResult.replace(/```json/gi, '').replace(/```/g, '').trim();
          parsed = JSON.parse(cleaned);
        } catch {
          parsed = {
            updatedContent: currentContent ? `${currentContent}\n\n${aiResult}` : aiResult,
            explanation: 'Updated diary page with your thoughts.',
            title: `Journal: ${targetDate}`,
            mood: 'thoughtful',
          };
        }

        const finalContent = (parsed.updatedContent || aiResult || '').trim();
        const finalTitle = parsed.title || `Journal: ${targetDate}`;
        const finalMood = parsed.mood || 'thoughtful';

        let savedEntry: any;
        if (existing) {
          const existingId = (existing as any).id || (existing as any)._id.toString();
          savedEntry = await db.diaries.update(userId, existingId, {
            content: finalContent || currentContent,
            title: (existing as any).title && !(existing as any).title.startsWith('Journal: 202')
              ? (existing as any).title
              : finalTitle,
            mood: finalMood,
            date: targetDate,
          });
        } else {
          savedEntry = await db.diaries.create(userId, {
            title: finalTitle,
            content: finalContent,
            date: targetDate,
            mood: finalMood,
            weather: 'sunny',
            tags: [],
          });
        }

        return {
          date: targetDate,
          explanation: parsed.explanation || 'Diary page updated.',
          entry: savedEntry,
        };
      })
  );

  registerPermittedTool(
    'diary_delete',
    {
      id: z.string().optional().describe('Diary entry ID'),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Diary date YYYY-MM-DD (used if ID is omitted)'),
      confirmToken: z.string().optional().describe('One-time confirmation token returned from initial confirmation prompt'),
    },
    async (args, extra) =>
      runAuditedTool(
        'diary_delete',
        args,
        extra,
        async ({ userId }) => {
          const entry = args.id
            ? await db.diaries.findById(userId, args.id)
            : args.date
            ? await db.diaries.findByDate(userId, args.date)
            : null;
          if (!entry) throw new Error('Diary entry not found.');
          const entryId = (entry as any).id || (entry as any)._id.toString();
          const deleted = await db.diaries.delete(userId, entryId);
          if (!deleted) throw new Error('Failed to delete diary entry.');
          return { success: true, deletedId: entryId, date: (entry as any).date, title: (entry as any).title };
        },
        async (targetArgs, userId) => {
          if (!targetArgs.id && !targetArgs.date) {
            return { ok: false, error: 'Either id or date is required to delete a diary entry.' };
          }
          const entry = targetArgs.id
            ? await db.diaries.findById(userId, targetArgs.id)
            : await db.diaries.findByDate(userId, targetArgs.date!);
          if (!entry) {
            return { ok: false, error: 'Diary entry not found in your account.' };
          }
          return {
            ok: true,
            summary: `Permanently delete diary entry "${(entry as any).title}" (${(entry as any).date})`,
          };
        }
      )
  );

  // ==================== PLANS ====================
  registerPermittedTool(
    'plan_list',
    {
      status: z.enum(['all', 'pending', 'in_progress', 'completed']).optional().describe('Filter by plan status'),
    },
    async (args, extra) =>
      runAuditedTool('plan_list', args, extra, async ({ userId }) => {
        const plans = await db.plans.findMany(userId, args.status);
        return { count: plans.length, plans };
      })
  );

  registerPermittedTool(
    'plan_get',
    {
      id: z.string().min(1).describe('Plan ID'),
    },
    async (args, extra) =>
      runAuditedTool('plan_get', args, extra, async ({ userId }) => {
        const plan = await db.plans.findById(userId, args.id);
        if (!plan) throw new Error('Plan not found.');
        return { plan };
      })
  );

  registerPermittedTool(
    'plan_create',
    {
      title: z.string().min(1).describe('Plan title'),
      description: z.string().optional(),
      category: z.string().optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      deadline: z.string().optional(),
      tasks: z.array(z.object({ title: z.string().min(1), completed: z.boolean().optional() })).optional(),
      notes: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool('plan_create', args, extra, async ({ userId }) => {
        const plan = await db.plans.create(userId, {
          title: args.title,
          description: args.description || '',
          category: args.category || 'Personal',
          priority: args.priority || 'medium',
          deadline: args.deadline || '',
          tasks: (args.tasks || []).map((t, idx) => ({
            title: t.title,
            completed: Boolean(t.completed),
            order: idx + 1,
          })),
          notes: args.notes || '',
        });
        return { plan };
      })
  );

  registerPermittedTool(
    'plan_update',
    {
      id: z.string().min(1).describe('Plan ID'),
      title: z.string().optional(),
      description: z.string().optional(),
      category: z.string().optional(),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      deadline: z.string().optional(),
      status: z.enum(['pending', 'in_progress', 'completed']).optional(),
      tasks: z
        .array(
          z.object({
            id: z.string().optional(),
            title: z.string().min(1),
            completed: z.boolean(),
            order: z.number().optional(),
          })
        )
        .optional(),
      notes: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool('plan_update', args, extra, async ({ userId }) => {
        const { id, ...updates } = args;
        const plan = await db.plans.update(userId, id, updates);
        if (!plan) throw new Error('Plan not found.');
        return { plan };
      })
  );

  registerPermittedTool(
    'plan_ai_breakdown',
    {
      goal: z.string().min(1).describe('Goal description to break down into tasks'),
      category: z.string().optional(),
      saveAsPlan: z.boolean().default(true).describe('Whether to automatically save the generated breakdown as a new plan'),
    },
    async (args, extra) =>
      runAuditedTool('plan_ai_breakdown', args, extra, async ({ userId }) => {
        const { customApiKey, model } = await getUserAiConfig(userId);
        const breakdown = await generatePlanBreakdown({
          goal: args.goal,
          category: args.category,
          customApiKey,
          model,
        });

        let createdPlan: any = null;
        if (args.saveAsPlan) {
          createdPlan = await db.plans.create(userId, {
            title: breakdown.title || args.goal,
            description: breakdown.description || '',
            category: args.category || 'Personal',
            priority: 'medium',
            tasks: (breakdown.tasks || []).map((t, i) => ({
              title: t.title,
              completed: false,
              order: t.order ?? i + 1,
            })),
            notes: breakdown.notes || '',
          });
        }
        return { breakdown, plan: createdPlan };
      })
  );

  registerPermittedTool(
    'plan_delete',
    {
      id: z.string().min(1).describe('Plan ID to delete'),
      confirmToken: z.string().optional().describe('One-time confirmation token'),
    },
    async (args, extra) =>
      runAuditedTool(
        'plan_delete',
        args,
        extra,
        async ({ userId }) => {
          const deleted = await db.plans.delete(userId, args.id);
          if (!deleted) throw new Error('Plan not found.');
          return { success: true, deletedId: args.id };
        },
        async (targetArgs, userId) => {
          const plan = await db.plans.findById(userId, targetArgs.id);
          if (!plan) return { ok: false, error: 'Plan not found in your account.' };
          return { ok: true, summary: `Permanently delete plan "${(plan as any).title}"` };
        }
      )
  );

  // ==================== BOOKS & CHAPTERS ====================
  registerPermittedTool('book_list', {}, async (args, extra) =>
    runAuditedTool('book_list', args, extra, async ({ userId }) => {
      const books = await db.books.findMany(userId);
      return { count: books.length, books };
    })
  );

  registerPermittedTool(
    'book_get',
    {
      bookId: z.string().min(1).describe('Book ID'),
    },
    async (args, extra) =>
      runAuditedTool('book_get', args, extra, async ({ userId }) => {
        const book = await db.books.findById(userId, args.bookId);
        if (!book) throw new Error('Book not found.');
        return { book };
      })
  );

  registerPermittedTool(
    'book_create',
    {
      title: z.string().min(1),
      subtitle: z.string().optional(),
      genre: z.string().optional(),
      description: z.string().optional(),
      status: z.enum(['draft', 'in_progress', 'completed']).optional(),
    },
    async (args, extra) =>
      runAuditedTool('book_create', args, extra, async ({ userId }) => {
        const book = await db.books.create(userId, {
          title: args.title,
          subtitle: args.subtitle || '',
          genre: args.genre || 'Memoir',
          description: args.description || '',
          coverStyle: 'classic-dark',
          status: args.status || 'draft',
        });
        const createdId = (book as any).id || (book as any)._id.toString();
        await db.chapters.create(userId, createdId, {
          title: 'Chapter 1: The Beginning',
          content: '',
          order: 1,
          status: 'draft',
        });
        const fullBook = await db.books.findById(userId, createdId);
        return { book: fullBook };
      })
  );

  registerPermittedTool(
    'book_add_chapter',
    {
      bookId: z.string().min(1),
      title: z.string().min(1),
      content: z.string().default(''),
      summary: z.string().optional(),
      status: z.enum(['draft', 'revised', 'final']).optional(),
      order: z.number().int().positive().optional(),
    },
    async (args, extra) =>
      runAuditedTool('book_add_chapter', args, extra, async ({ userId }) => {
        const book = await db.books.findById(userId, args.bookId);
        if (!book) throw new Error('Book not found.');
        const chapter = await db.chapters.create(userId, args.bookId, {
          title: args.title,
          content: args.content,
          summary: args.summary || '',
          status: args.status || 'draft',
          order: args.order,
        });
        return { chapter };
      })
  );

  registerPermittedTool(
    'book_update_chapter',
    {
      chapterId: z.string().min(1),
      title: z.string().optional(),
      content: z.string().optional(),
      summary: z.string().optional(),
      status: z.enum(['draft', 'revised', 'final']).optional(),
      order: z.number().int().positive().optional(),
    },
    async (args, extra) =>
      runAuditedTool('book_update_chapter', args, extra, async ({ userId }) => {
        const { chapterId, ...updates } = args;
        const chapter = await db.chapters.update(userId, chapterId, updates);
        if (!chapter) throw new Error('Chapter not found.');
        return { chapter };
      })
  );

  registerPermittedTool(
    'book_delete',
    {
      bookId: z.string().min(1),
      confirmToken: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool(
        'book_delete',
        args,
        extra,
        async ({ userId }) => {
          const deleted = await db.books.delete(userId, args.bookId);
          if (!deleted) throw new Error('Book not found.');
          return { success: true, deletedBookId: args.bookId };
        },
        async (targetArgs, userId) => {
          const book = await db.books.findById(userId, targetArgs.bookId);
          if (!book) return { ok: false, error: 'Book not found in your account.' };
          return {
            ok: true,
            summary: `Permanently delete book "${(book as any).title}" and all its chapters`,
          };
        }
      )
  );

  registerPermittedTool(
    'book_delete_chapter',
    {
      chapterId: z.string().min(1),
      confirmToken: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool(
        'book_delete_chapter',
        args,
        extra,
        async ({ userId }) => {
          const deleted = await db.chapters.delete(userId, args.chapterId);
          if (!deleted) throw new Error('Chapter not found.');
          return { success: true, deletedChapterId: args.chapterId };
        },
        async (targetArgs, userId) => {
          const chapter = await db.chapters.findById(userId, targetArgs.chapterId);
          if (!chapter) return { ok: false, error: 'Chapter not found in your account.' };
          return {
            ok: true,
            summary: `Permanently delete chapter "${(chapter as any).title}"`,
          };
        }
      )
  );

  // ==================== IDEAS ====================
  registerPermittedTool(
    'idea_list',
    {
      status: z.string().optional(),
      category: z.string().optional(),
      search: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool('idea_list', args, extra, async ({ userId }) => {
        const ideas = await db.ideas.findMany(userId, args);
        return { count: ideas.length, ideas };
      })
  );

  registerPermittedTool(
    'idea_get',
    {
      id: z.string().min(1),
    },
    async (args, extra) =>
      runAuditedTool('idea_get', args, extra, async ({ userId }) => {
        const idea = await db.ideas.findById(userId, args.id);
        if (!idea) throw new Error('Idea not found.');
        return { idea };
      })
  );

  registerPermittedTool(
    'idea_create',
    {
      title: z.string().min(1),
      category: z.string().optional(),
      status: z.enum(['draft', 'active', 'archived']).optional(),
      tags: z.array(z.string()).optional(),
      sections: z
        .object({
          overview: z.string().optional(),
          problemAndSolution: z.string().optional(),
          targetAudience: z.string().optional(),
          features: z.string().optional(),
          businessModel: z.string().optional(),
          competitors: z.string().optional(),
          implementationPlan: z.string().optional(),
          risks: z.string().optional(),
          improvementOpportunities: z.string().optional(),
        })
        .optional(),
    },
    async (args, extra) =>
      runAuditedTool('idea_create', args, extra, async ({ userId }) => {
        const idea = await db.ideas.create(userId, args);
        return { idea };
      })
  );

  registerPermittedTool(
    'idea_update',
    {
      id: z.string().min(1),
      title: z.string().optional(),
      category: z.string().optional(),
      status: z.enum(['draft', 'active', 'archived']).optional(),
      tags: z.array(z.string()).optional(),
      changeNote: z.string().optional(),
      sections: z
        .object({
          overview: z.string().optional(),
          problemAndSolution: z.string().optional(),
          targetAudience: z.string().optional(),
          features: z.string().optional(),
          businessModel: z.string().optional(),
          competitors: z.string().optional(),
          implementationPlan: z.string().optional(),
          risks: z.string().optional(),
          improvementOpportunities: z.string().optional(),
        })
        .optional(),
    },
    async (args, extra) =>
      runAuditedTool('idea_update', args, extra, async ({ userId }) => {
        const { id, ...updates } = args;
        const idea = await db.ideas.update(userId, id, updates);
        if (!idea) throw new Error('Idea not found.');
        return { idea };
      })
  );

  registerPermittedTool(
    'idea_ai_structure',
    {
      content: z.string().min(1).describe('Raw idea notes or brainstorm text'),
      category: z.string().optional(),
      saveAsIdea: z.boolean().default(true).describe('Whether to save the structured 9-section idea into Idea Vault'),
    },
    async (args, extra) =>
      runAuditedTool('idea_ai_structure', args, extra, async ({ userId }) => {
        const { customApiKey, model } = await getUserAiConfig(userId);
        const structured = await structureIdeaFromContent({
          content: args.content,
          category: args.category,
          customApiKey,
          model,
        });
        let savedIdea: any = null;
        if (args.saveAsIdea) {
          savedIdea = await db.ideas.create(userId, {
            title: structured.title,
            category: structured.category,
            status: 'active',
            tags: structured.tags,
            sections: structured.sections,
          });
        }
        return { structured, idea: savedIdea };
      })
  );

  registerPermittedTool(
    'idea_ai_analyze',
    {
      id: z.string().min(1).describe('Idea ID from your Idea Vault'),
    },
    async (args, extra) =>
      runAuditedTool('idea_ai_analyze', args, extra, async ({ userId }) => {
        const idea = await db.ideas.findById(userId, args.id);
        if (!idea) throw new Error('Idea not found.');
        const { customApiKey, model } = await getUserAiConfig(userId);
        const analysis = await analyzeIdeaAndSuggestImprovements({
          idea,
          customApiKey,
          model,
        });
        return { ideaId: args.id, title: (idea as any).title, analysis };
      })
  );

  registerPermittedTool(
    'idea_delete',
    {
      id: z.string().min(1),
      confirmToken: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool(
        'idea_delete',
        args,
        extra,
        async ({ userId }) => {
          const deleted = await db.ideas.delete(userId, args.id);
          if (!deleted) throw new Error('Idea not found.');
          return { success: true, deletedId: args.id };
        },
        async (targetArgs, userId) => {
          const idea = await db.ideas.findById(userId, targetArgs.id);
          if (!idea) return { ok: false, error: 'Idea not found in your account.' };
          return { ok: true, summary: `Permanently delete idea "${(idea as any).title}"` };
        }
      )
  );

  // ==================== SKILLS ====================
  registerPermittedTool('skill_list', {}, async (args, extra) =>
    runAuditedTool('skill_list', args, extra, async ({ userId }) => {
      const skills = await db.skills.findMany(userId);
      return { count: skills.length, skills };
    })
  );

  registerPermittedTool(
    'skill_execute',
    {
      skillId: z.string().min(1).describe('Skill ID to execute'),
      input: z.string().min(1).describe('Text input for the cognitive writing skill'),
      variables: z.record(z.string(), z.string()).optional(),
    },
    async (args, extra) =>
      runAuditedTool('skill_execute', args, extra, async ({ userId }) => {
        const skill = await db.skills.findById(args.skillId, userId);
        if (!skill) throw new Error('Skill not found.');
        const { customApiKey, model } = await getUserAiConfig(userId);

        const result = await executeSkillAdvanced({
          promptTemplate: (skill as any).promptTemplate,
          skillMd: (skill as any).skillMd,
          input: args.input,
          variables: args.variables,
          customApiKey,
          model,
        });

        await db.skills.recordExecution(userId, args.skillId, {
          input: args.input.slice(0, 1000),
          output: result.output.slice(0, 4000),
          model: result.model,
          durationMs: result.durationMs,
          status: 'success',
        });

        return {
          skillId: (skill as any).id || (skill as any)._id,
          skillName: (skill as any).name,
          output: result.output,
          durationMs: result.durationMs,
          model: result.model,
        };
      })
  );

  registerPermittedTool(
    'skill_create',
    {
      name: z.string().min(1),
      description: z.string().min(1),
      category: z.string().default('Writing'),
      promptTemplate: z.string().min(1).describe('Executable prompt template supporting {text} placeholder'),
      skillMd: z.string().optional(),
      variables: z.array(z.string()).optional(),
      tags: z.array(z.string()).optional(),
      icon: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool('skill_create', args, extra, async ({ userId }) => {
        const skill = await db.skills.create(userId, {
          name: args.name,
          description: args.description,
          category: args.category,
          promptTemplate: args.promptTemplate,
          skillMd: args.skillMd || '',
          variables: args.variables || ['text'],
          tags: args.tags || [],
          icon: args.icon || 'Sparkles',
        });
        return { skill };
      })
  );

  registerPermittedTool(
    'skill_delete',
    {
      skillId: z.string().min(1),
      confirmToken: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool(
        'skill_delete',
        args,
        extra,
        async ({ userId }) => {
          const deleted = await db.skills.delete(userId, args.skillId);
          if (!deleted) throw new Error('Skill not found or built-in system skills cannot be deleted.');
          return { success: true, deletedSkillId: args.skillId };
        },
        async (targetArgs, userId) => {
          const skill = await db.skills.findById(targetArgs.skillId, userId);
          if (!skill) return { ok: false, error: 'Skill not found in your account.' };
          if ((skill as any).isSystem) {
            return { ok: false, error: 'Built-in system skills cannot be deleted.' };
          }
          return { ok: true, summary: `Permanently delete custom skill "${(skill as any).name}"` };
        }
      )
  );

  // ==================== CHATS ====================
  registerPermittedTool('chat_list', {}, async (args, extra) =>
    runAuditedTool('chat_list', args, extra, async ({ userId }) => {
      const chats = await db.chats.findMany(userId);
      return { count: chats.length, chats };
    })
  );

  registerPermittedTool(
    'chat_get',
    {
      chatId: z.string().min(1),
    },
    async (args, extra) =>
      runAuditedTool('chat_get', args, extra, async ({ userId }) => {
        const chat = await db.chats.findById(userId, args.chatId);
        if (!chat) throw new Error('Conversation not found.');
        return { chat };
      })
  );

  // ==================== AI TRANSFORM ====================
  registerPermittedTool(
    'ai_transform_text',
    {
      text: z.string().min(1),
      action: z.enum(['improve', 'beautify', 'grammar', 'expand', 'shorten', 'tone', 'custom']),
      tone: z.string().optional(),
      customPrompt: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool('ai_transform_text', args, extra, async ({ userId }) => {
        const { customApiKey, model } = await getUserAiConfig(userId);
        const output = await transformText({
          text: args.text,
          action: args.action,
          tone: args.tone,
          customPrompt: args.customPrompt,
          customApiKey,
          model,
        });
        return { action: args.action, output };
      })
  );

  // ==================== ACCOUNT EXPORT (SENSITIVE) ====================
  registerPermittedTool(
    'account_export_data',
    {
      confirmToken: z.string().optional(),
    },
    async (args, extra) =>
      runAuditedTool(
        'account_export_data',
        args,
        extra,
        async ({ userId }) => {
          const [user, diaries, plans, books, ideas, skills, chats] = await Promise.all([
            db.users.findById(userId),
            db.diaries.findMany(userId),
            db.plans.findMany(userId),
            db.books.findMany(userId),
            db.ideas.findMany(userId),
            db.skills.findMany(userId),
            db.chats.findMany(userId),
          ]);
          const fullBooks = await Promise.all(
            books.map((b: any) => db.books.findById(userId, b.id || b._id.toString()))
          );
          const safeUser = user
            ? {
                id: (user as any).id || (user as any)._id?.toString(),
                name: (user as any).name,
                email: (user as any).email,
                bio: (user as any).bio,
                writingPreference: (user as any).writingPreference,
                selectedModel: (user as any).selectedModel,
              }
            : null;
          return {
            exportedAt: new Date().toISOString(),
            user: safeUser,
            diaries,
            plans,
            books: fullBooks.filter(Boolean),
            ideas,
            skills: skills.filter((s: any) => !s.isSystem),
            chats,
          };
        },
        async (_targetArgs, userId) => {
          const user = await db.users.findById(userId);
          return {
            ok: true,
            summary: `Export complete personal archive for ${(user as any)?.email || 'your account'}`,
          };
        }
      )
  );

  return { server, registeredToolNames };
}
