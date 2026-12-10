export type BridgeError = {
  code: string;
  message: string;
  details: Record<string, unknown>;
};

export type BridgeResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: BridgeError };

export type ScheduleEvent = {
  time: string;
  label: string;
  block: string | null;
  syncable: boolean;
};

/** One step of a task, which can be broken into smaller steps of its own (subtasks.ts). While a task has subtasks,
 *  its progress is the share of its smallest steps done; a step with smaller steps is done when they all are. */
export type Subtask = {text: string; done: boolean; subtasks?: Subtask[]};

export type TaskItem = {
  description: string;
  priority: number;
  type: string;
  typeName: string;
  alarmFrom: string | null;
  procrastinated: boolean;
  procrastinateDays: number | null;
  /** A timed task's finish-by time, local `YYYY-MM-DDTHH:MM`; normal tasks have none. */
  due?: string | null;
  /** How far along the task is, 0–100. */
  progress?: number;
  subtasks?: Subtask[];
  /** Data for the plugin that owns the task's type, such as a planned workout. */
  plugin?: Record<string, unknown> | null;
};

/** A task an AI agent suggested (`rmd suggest add`). It is not a task yet: it waits on the board, marked as a
 *  suggestion and left out of every count, until the user accepts it (it becomes a normal task) or rejects it. */
export type SuggestionItem = {
  id: string;
  description: string;
  priority: number;
  type: string;
  typeName: string | null;
  /** Finish-by time, local `YYYY-MM-DDTHH:MM`, when it would be a timed task. */
  due?: string | null;
  /** The daily urgent alarm would wait until this date. */
  alarmFrom?: string | null;
  /** Why the agent suggests it, in its own words. */
  reason?: string | null;
  /** The steps the agent broke it into, in order; each becomes a subtask once it is added. */
  steps?: string[];
  /** Where the agent found it, such as Gmail. */
  source?: string | null;
  /** Who suggested it, such as Claude. */
  agent: string;
  suggestedAt?: string | null;
  /** The user asked for more suggestions like it, or fewer. */
  feedback?: "more" | "less" | null;
  /** Data for the plugin that owns its type, such as a workout the agent planned. */
  plugin?: Record<string, unknown> | null;
};
/** Feedback the user wrote for whoever suggests tasks; agents and Suggest follow it until it is removed. `about` and
 *  `aboutType` are the suggestion it was written on, and its type's name, when there was one. */
export type SuggestionNote = {id: string; text: string; at: string | null; about: string | null; aboutType: string | null};

/** A plugin: a task category with its own page, data, and log (see plugins.ts). It owns one task type, so its
 *  tasks are ordinary tasks of that type. */
export type PluginKind = "fitness" | "tracker";
/** Where a plugin shows up: its own page, its metrics in Activity, a card in the timer row, and whether AI agents
 *  see its description and data. */
export type PluginSettings = {page: boolean; activity: boolean; timer: boolean; agent: boolean};
/** One thing done: a finished task, a logged session or entry, a measurement. `at` is local time. */
export type PluginLogEntry = {id: string; at: string; kind: string; task?: string; data: any};
export type PluginItem = {
  id: string;
  kind: PluginKind;
  name: string;
  description: string;
  icon: string | null;
  type: string | null;
  settings: PluginSettings;
  state: Record<string, any>;
  log: PluginLogEntry[];
  createdAt?: string | null;
};

/** A timed task completed this week that was due by the end of it; it counts as finished work in this week's progress, and in today's when it was completed today and due by tonight. */
export type TimedDone = {description: string; priority?: number; type: string | null; due: string; endedAt: string};

export type DeadlineItem = {
  event: string;
  deadline: string;
  daysLeft: number | null;
  status: string;
  type: string | null;
  typeName: string | null;
  color?: string | null;
  repeat?: RepeatRule | null;
  repeatDay?: number | null;
};

export type RepeatRule = "weekly" | "biweekly" | "monthly";

/** A rebuttal with an `endDate` is a period that spans its days; without one it is a single date (often only the end is published). */
export type ConferenceKind = "abstract" | "submission" | "rebuttal" | "conference";
export type ConferenceGroup = "ml" | "vision" | "language" | "ai" | "robotics";
export type ConferenceEvent = {
  id: string;
  conference: string;
  name: string;
  group: ConferenceGroup;
  edition: number;
  fullName?: string | null;
  link?: string | null;
  place?: string | null;
  kind: ConferenceKind;
  label: string;
  date: string;
  endDate: string | null;
  time: string | null;
  sourceTime: string | null;
};
export type ConferencePayload = {
  year: number;
  source: string;
  fetchedAt: string | null;
  error: string | null;
  conferences: {id: string; name: string; group: ConferenceGroup}[];
  events: ConferenceEvent[];
};

export type HabitItem = {
  id: string;
  description: string;
  completed: boolean;
};

export type HistoryItem = {
  description: string;
  priority: number;
  startedAt: string;
  endedAt: string;
  status?: string;
  duration: string;
  type?: string;
  typeName?: string;
};

export type WeekStats = {
  weekStart: string;
  active: boolean;
  completed: number;
  cancelled: number;
  dropped: number;
  added: number;
  habitRate: number | null;
  avgPriority: number | null;
  medianLeadHours: number | null;
  byType: Record<string, number>;
};

export type WeekBaseline = Omit<WeekStats, "weekStart" | "active" | "completed" | "cancelled" | "dropped" | "added"> & {
  weeks: number;
  completed: number | null;
  cancelled: number | null;
  dropped: number | null;
  added: number | null;
};

export type WeekDay = {
  date: string;
  completed: number;
  byType: Record<string, number>;
  habitsDone: number;
  habitsTotal: number;
  future: boolean;
};

export type WeeklyOverview = {
  weekStart: string;
  weekEnd: string;
  today: string;
  isCurrentWeek: boolean;
  firstActivity: string | null;
  taskTypes: Record<string, string>;
  current: WeekStats;
  previous: WeekStats;
  baseline: WeekBaseline;
  trend: WeekStats[];
  days: WeekDay[];
  previousDays: WeekDay[];
  habits: {id: string; description: string; days: (boolean | null)[]; rate: number | null; previousRate: number | null}[];
  streak: number;
  highlights: {description: string; priority: number; type: string; endedAt: string}[];
};

/** One day's statistics for the daily overview: what was finished, when (per hour, by type), and how that
 *  compares with yesterday and the usual day. Comparisons are null before there is history for them. */
export type DailyOverview = {
  date: string;
  today: string;
  isToday: boolean;
  firstActivity: string | null;
  taskTypes: Record<string, string>;
  completed: number;
  cancelled: number;
  dropped: number;
  added: number;
  byType: Record<string, number>;
  hours: Record<string, number>[];
  yesterday: number | null;
  usual: number | null;
  usualDays: number;
  habitsDone: number;
  habitsTotal: number;
  streak: number;
  medianLeadHours: number | null;
  highlights: {description: string; priority: number; type: string; endedAt: string}[];
};

/** `language` is `[settings] language` as the server reads it (see i18n.ts). */
/** How `rmd web` opens the workspace (`[settings] open_workspace_in`). */
export type OpenIn = "window" | "app" | "tab";
export type Workspace = {configIds: number[]; activeId: number; rootDir: string; mode: string; language?: string; openIn?: OpenIn};

export type Snapshot = {
  config: {
    rootDir: string;
    activeId: number;
    activeConfigDir: string;
    tasksPath: string;
    deadlinesPath: string;
    habitsPath: string;
    recordsPath: string;
    error?: string | null;
  };
  today: {
    date: string;
    weekday: string;
    parity: string;
  };
  schedule: {
    isSkipped: boolean;
    current: string | null;
    next: string | null;
    timeToNext: string | null;
    events: ScheduleEvent[];
    hasSyncedOverlay: boolean;
  };
  tasks: TaskItem[];
  deadlines: DeadlineItem[];
  habits: HabitItem[];
  taskTypes: Record<string, string>;
  /** Saved type colors; a type without one is colored by its place among the types. */
  taskTypeColors?: Record<string, string>;
  history: HistoryItem[];
  timedDone?: TimedDone[];
  /** Tasks suggested by AI agents, waiting for review. */
  suggestions?: SuggestionItem[];
  /** The feedback the user wrote on suggestions. */
  suggestionNotes?: SuggestionNote[];
  plugins?: PluginItem[];
  /** Whether the Suggest button is connected to a model, and who it asks. */
  ai?: AiStatus;
  /** What LaunchX lets this workspace do with the user's shared memory. */
  memory?: MemoryStatus;
};

export type AiStatus = {ready: boolean; agent: string};
export type MemoryAccess = "none" | "read" | "write";
/** The shared memory LaunchX keeps for the user's apps (`memory` in the state document). `available` is false outside
 *  LaunchX; `access` is null until LaunchX has answered. `change` is the command that grants what the app asks for. */
export type MemoryStatus = {
  available: boolean;
  access: MemoryAccess | null;
  wants: MemoryAccess;
  reachable: boolean | null;
  error: string | null;
  change: string;
  schedule: {page: string; rev: string | null; syncedAt: string | null; error: string | null} | null;
};
export type AiProvider = "anthropic" | "openai";
/** One provider's connection as the browser sees it: whether a key is saved and how it ends, never the key. */
/** How Suggest signs in to Anthropic: an API key, or an auth token such as `claude setup-token` prints. */
/** How Suggest signs in: an API key; for Anthropic an auth token such as `claude setup-token` prints; for OpenAI the
 *  Codex CLI with its own sign-in (`codex login`). */
export type AiAuth = "apiKey" | "token" | "codex";
/** Where the Codex CLI is, and whether it is signed in (`codex login status`). */
export type CodexStatus = {path: string | null; signedIn: boolean; status: string | null};
/** `hasToken` and `tokenHint` come only with Anthropic's connection. */
export type AiConnection = {
  model: string; baseUrl: string; hasKey: boolean; keyHint: string | null; defaultModel: string | null; defaultBaseUrl: string;
  auth?: AiAuth; hasToken?: boolean; tokenHint?: string | null;
};
/** Settings → AI suggestions: the provider in use, each provider's connection, and the options for Suggest. */
export type AiSettings = {
  provider: AiProvider; count: number; instructions: string; ready: boolean; agent: string; model: string;
  providers: Record<AiProvider, AiConnection>; limits: {maxCount: number; instructions: number};
  /** Present while OpenAI is set to go through the Codex CLI. */
  codex?: CodexStatus | null;
};
/** What one press of Suggest did: suggestions added, ones already waiting that it refreshed, and ideas it skipped. */
export type AiSuggestResult = {agent: string; added: string[]; updated: string[]; skipped: {description: string; reason: string}[]};

export type BridgeClient = {
  send<T = unknown>(command: string, payload: Record<string, unknown>): Promise<T>;
};
