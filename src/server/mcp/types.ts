export const MCP_SCOPES = [
  'mcp:tools',
  'dashboard:read',
  'diary:read',
  'diary:write',
  'diary:delete',
  'plans:read',
  'plans:write',
  'plans:delete',
  'books:read',
  'books:write',
  'books:delete',
  'ideas:read',
  'ideas:write',
  'ideas:delete',
  'skills:read',
  'skills:execute',
  'skills:write',
  'skills:delete',
  'chats:read',
  'ai:use',
  'account:export',
] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

export interface McpScopeDefinition {
  scope: McpScope;
  label: string;
  description: string;
  category: string;
  sensitive?: boolean;
}

export const MCP_SCOPE_DEFINITIONS: McpScopeDefinition[] = [
  {
    scope: 'mcp:tools',
    label: 'Core MCP Access',
    description: 'Connect to the LifeNote AI MCP server and discover permitted tools',
    category: 'Core',
  },
  {
    scope: 'dashboard:read',
    label: 'Dashboard Summary',
    description: 'Read account activity overview and workspace statistics',
    category: 'Dashboard',
  },
  {
    scope: 'diary:read',
    label: 'Read Diary Entries',
    description: 'Search and read your daily diary pages',
    category: 'Diary',
  },
  {
    scope: 'diary:write',
    label: 'Write & AI-Update Diary',
    description: 'Create, update, or AI-weave content into your daily diary pages',
    category: 'Diary',
  },
  {
    scope: 'diary:delete',
    label: 'Delete Diary Entries',
    description: 'Permanently delete diary pages (requires confirmation)',
    category: 'Diary',
    sensitive: true,
  },
  {
    scope: 'plans:read',
    label: 'Read Strategic Plans',
    description: 'View your plans, milestones, tasks, and progress',
    category: 'Plans',
  },
  {
    scope: 'plans:write',
    label: 'Create & Update Plans',
    description: 'Create plans, toggle tasks, and generate AI breakdowns',
    category: 'Plans',
  },
  {
    scope: 'plans:delete',
    label: 'Delete Plans',
    description: 'Permanently delete plans (requires confirmation)',
    category: 'Plans',
    sensitive: true,
  },
  {
    scope: 'books:read',
    label: 'Read Books & Chapters',
    description: 'View your books and manuscript chapters',
    category: 'Books',
  },
  {
    scope: 'books:write',
    label: 'Write Books & Chapters',
    description: 'Create books and add or edit manuscript chapters',
    category: 'Books',
  },
  {
    scope: 'books:delete',
    label: 'Delete Books & Chapters',
    description: 'Permanently delete books or chapters (requires confirmation)',
    category: 'Books',
    sensitive: true,
  },
  {
    scope: 'ideas:read',
    label: 'Read & Analyze Ideas',
    description: 'View structured ideas and run AI critique/analysis',
    category: 'Ideas',
  },
  {
    scope: 'ideas:write',
    label: 'Create & Structure Ideas',
    description: 'Create, update, and AI-structure ideas in your Idea Vault',
    category: 'Ideas',
  },
  {
    scope: 'ideas:delete',
    label: 'Delete Ideas',
    description: 'Permanently delete ideas (requires confirmation)',
    category: 'Ideas',
    sensitive: true,
  },
  {
    scope: 'skills:read',
    label: 'List Writing Skills',
    description: 'Discover system and custom cognitive writing skills',
    category: 'Skills',
  },
  {
    scope: 'skills:execute',
    label: 'Execute Writing Skills',
    description: 'Run cognitive writing skills on your text',
    category: 'Skills',
  },
  {
    scope: 'skills:write',
    label: 'Create Custom Skills',
    description: 'Create new reusable writing skills',
    category: 'Skills',
  },
  {
    scope: 'skills:delete',
    label: 'Delete Custom Skills',
    description: 'Permanently delete custom skills (requires confirmation)',
    category: 'Skills',
    sensitive: true,
  },
  {
    scope: 'chats:read',
    label: 'Read Chat History',
    description: 'List and read past LifeNote AI conversations',
    category: 'Chats',
  },
  {
    scope: 'ai:use',
    label: 'Use LifeNote AI Engine',
    description: 'Run AI text transformations, polishers, and content generation',
    category: 'AI',
  },
  {
    scope: 'account:export',
    label: 'Export Account Archive',
    description: 'Export a complete JSON archive of your personal data (requires confirmation)',
    category: 'Account',
    sensitive: true,
  },
];

export interface McpToolMetadata {
  name: string;
  title: string;
  description: string;
  category: 'dashboard' | 'diary' | 'plans' | 'books' | 'ideas' | 'skills' | 'chats' | 'ai' | 'account';
  requiredScopes: McpScope[];
  sensitive: boolean;
  readOnly: boolean;
}

export const MCP_TOOLS_CATALOG: McpToolMetadata[] = [
  {
    name: 'dashboard_summary',
    title: 'Get Dashboard Summary',
    description: 'Retrieve workspace statistics, recent diary entries, active plans, books, and recent chats.',
    category: 'dashboard',
    requiredScopes: ['mcp:tools', 'dashboard:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'diary_list',
    title: 'List Diary Entries',
    description: 'List or search your date-organized diary entries by keyword, tag, or mood.',
    category: 'diary',
    requiredScopes: ['mcp:tools', 'diary:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'diary_get_by_date',
    title: 'Get Diary Page by Date',
    description: 'Retrieve the single continuous diary page for a specific YYYY-MM-DD date.',
    category: 'diary',
    requiredScopes: ['mcp:tools', 'diary:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'diary_upsert_page',
    title: 'Create or Update Diary Page',
    description: 'Write, append to, or update your diary page for a specific date.',
    category: 'diary',
    requiredScopes: ['mcp:tools', 'diary:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'diary_ai_update_page',
    title: 'AI Update Diary Page',
    description: 'Intelligently weave new thoughts or updates into a daily diary page while preserving prior text.',
    category: 'diary',
    requiredScopes: ['mcp:tools', 'diary:write', 'ai:use'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'diary_delete',
    title: 'Delete Diary Entry',
    description: 'Permanently delete a diary entry by ID or date. Sensitive operation requiring confirmation.',
    category: 'diary',
    requiredScopes: ['mcp:tools', 'diary:delete'],
    sensitive: true,
    readOnly: false,
  },
  {
    name: 'plan_list',
    title: 'List Plans',
    description: 'List your strategic plans and task progress, optionally filtered by status.',
    category: 'plans',
    requiredScopes: ['mcp:tools', 'plans:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'plan_get',
    title: 'Get Plan Details',
    description: 'Retrieve a specific plan by ID including all tasks and notes.',
    category: 'plans',
    requiredScopes: ['mcp:tools', 'plans:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'plan_create',
    title: 'Create Plan',
    description: 'Create a new strategic plan with tasks, priority, category, and deadline.',
    category: 'plans',
    requiredScopes: ['mcp:tools', 'plans:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'plan_update',
    title: 'Update Plan or Tasks',
    description: 'Update plan details, status, or task checklist items.',
    category: 'plans',
    requiredScopes: ['mcp:tools', 'plans:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'plan_ai_breakdown',
    title: 'AI Generate Plan Breakdown',
    description: 'Generate a structured strategic plan with actionable tasks from a goal description.',
    category: 'plans',
    requiredScopes: ['mcp:tools', 'plans:write', 'ai:use'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'plan_delete',
    title: 'Delete Plan',
    description: 'Permanently delete a strategic plan. Sensitive operation requiring confirmation.',
    category: 'plans',
    requiredScopes: ['mcp:tools', 'plans:delete'],
    sensitive: true,
    readOnly: false,
  },
  {
    name: 'book_list',
    title: 'List Books',
    description: 'List all books in your workspace with chapter and word counts.',
    category: 'books',
    requiredScopes: ['mcp:tools', 'books:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'book_get',
    title: 'Get Book & Chapters',
    description: 'Retrieve a book and all its ordered chapters by book ID.',
    category: 'books',
    requiredScopes: ['mcp:tools', 'books:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'book_create',
    title: 'Create Book',
    description: 'Create a new book project (automatically initializes Chapter 1).',
    category: 'books',
    requiredScopes: ['mcp:tools', 'books:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'book_add_chapter',
    title: 'Add Chapter to Book',
    description: 'Add a new manuscript chapter to one of your books.',
    category: 'books',
    requiredScopes: ['mcp:tools', 'books:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'book_update_chapter',
    title: 'Update Chapter',
    description: 'Edit a chapter title, content, summary, or status.',
    category: 'books',
    requiredScopes: ['mcp:tools', 'books:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'book_delete',
    title: 'Delete Book',
    description: 'Permanently delete a book and all its chapters. Sensitive operation requiring confirmation.',
    category: 'books',
    requiredScopes: ['mcp:tools', 'books:delete'],
    sensitive: true,
    readOnly: false,
  },
  {
    name: 'book_delete_chapter',
    title: 'Delete Chapter',
    description: 'Permanently delete a chapter from a book. Sensitive operation requiring confirmation.',
    category: 'books',
    requiredScopes: ['mcp:tools', 'books:delete'],
    sensitive: true,
    readOnly: false,
  },
  {
    name: 'idea_list',
    title: 'List Ideas',
    description: 'List or filter structured ideas in your Idea Vault.',
    category: 'ideas',
    requiredScopes: ['mcp:tools', 'ideas:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'idea_get',
    title: 'Get Idea Details',
    description: 'Retrieve a structured idea with all 9 canvas sections and version count.',
    category: 'ideas',
    requiredScopes: ['mcp:tools', 'ideas:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'idea_create',
    title: 'Create Structured Idea',
    description: 'Create a new idea in your Idea Vault.',
    category: 'ideas',
    requiredScopes: ['mcp:tools', 'ideas:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'idea_update',
    title: 'Update Idea',
    description: 'Update an idea and automatically save a new version snapshot.',
    category: 'ideas',
    requiredScopes: ['mcp:tools', 'ideas:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'idea_ai_structure',
    title: 'AI Structure Raw Idea',
    description: 'Convert raw notes into a 9-section structured idea using LifeNote AI.',
    category: 'ideas',
    requiredScopes: ['mcp:tools', 'ideas:write', 'ai:use'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'idea_ai_analyze',
    title: 'AI Analyze Idea',
    description: 'Run AI critique, missing info detection, and improvement suggestions on an idea.',
    category: 'ideas',
    requiredScopes: ['mcp:tools', 'ideas:read', 'ai:use'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'idea_delete',
    title: 'Delete Idea',
    description: 'Permanently delete an idea. Sensitive operation requiring confirmation.',
    category: 'ideas',
    requiredScopes: ['mcp:tools', 'ideas:delete'],
    sensitive: true,
    readOnly: false,
  },
  {
    name: 'skill_list',
    title: 'List Writing Skills',
    description: 'List built-in system skills and your custom cognitive writing skills.',
    category: 'skills',
    requiredScopes: ['mcp:tools', 'skills:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'skill_execute',
    title: 'Execute Writing Skill',
    description: 'Run a cognitive writing skill on input text and record the execution.',
    category: 'skills',
    requiredScopes: ['mcp:tools', 'skills:execute', 'ai:use'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'skill_create',
    title: 'Create Custom Skill',
    description: 'Create a new custom cognitive writing skill.',
    category: 'skills',
    requiredScopes: ['mcp:tools', 'skills:write'],
    sensitive: false,
    readOnly: false,
  },
  {
    name: 'skill_delete',
    title: 'Delete Custom Skill',
    description: 'Permanently delete a custom writing skill. Sensitive operation requiring confirmation.',
    category: 'skills',
    requiredScopes: ['mcp:tools', 'skills:delete'],
    sensitive: true,
    readOnly: false,
  },
  {
    name: 'chat_list',
    title: 'List Conversations',
    description: 'List your saved LifeNote AI chat conversations.',
    category: 'chats',
    requiredScopes: ['mcp:tools', 'chats:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'chat_get',
    title: 'Get Conversation Messages',
    description: 'Read messages inside a specific conversation by ID.',
    category: 'chats',
    requiredScopes: ['mcp:tools', 'chats:read'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'ai_transform_text',
    title: 'AI Transform Text',
    description: 'Improve, polish, summarize, expand, fix grammar, or change tone of text via LifeNote AI.',
    category: 'ai',
    requiredScopes: ['mcp:tools', 'ai:use'],
    sensitive: false,
    readOnly: true,
  },
  {
    name: 'account_export_data',
    title: 'Export Full Account Data',
    description: 'Export a complete JSON backup of your personal account content. Sensitive operation requiring confirmation.',
    category: 'account',
    requiredScopes: ['mcp:tools', 'account:export'],
    sensitive: true,
    readOnly: true,
  },
];

export type ConfirmationMode = 'chat_confirm' | 'ui_approval';

export interface McpUserSettings {
  userId: string;
  mcpEnabled: boolean;
  allowedScopes: string[];
  disabledTools: string[];
  confirmationMode: ConfirmationMode;
  updatedAt: string;
}

export interface McpAuditLog {
  id: string;
  userId: string;
  clientId: string;
  clientName: string;
  sessionId: string;
  toolName: string;
  category: string;
  sensitive: boolean;
  status: 'success' | 'error' | 'denied' | 'confirmation_required' | 'confirmed_success';
  argsSummary: string;
  resultSummary: string;
  durationMs: number;
  confirmationId?: string;
  createdAt: string;
}

export interface McpConfirmation {
  id: string;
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
  createdAt: string;
  resolvedAt?: string;
}
