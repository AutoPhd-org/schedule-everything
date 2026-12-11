// Tasks-by-type board: one group per configured task type. Each group either lists its tasks or folds into a
// summary of its metrics, and takes new tasks inline. Each task has a progress slider, or a checklist of
// subtasks that sets its progress, and a timed task shows when it is due (or how long it has been overdue).
// The board is also where task types are managed: a tile at the end of the shelf adds one, and each group's
// menu renames or deletes its type. Tasks an AI agent suggested wait in their type's group too, drawn apart from
// the user's own (dashed and labeled with who suggested them and why) and left out of every count, until the user
// adds one to their tasks or rejects it.
//
// Two layouts: compact packs the groups in reading order, those with more important work first; spread places
// them by workload (workload.ts), the heaviest in the middle and lighter ones farther out, so the distance
// between two groups shows how different their loads are. Either way the groups keep their places while the
// page stays open: a new task, a finished group, or a group that gets its first task never reshuffles the
// board under the cursor. They are placed afresh when the page is opened again (see boardOrder).
// Rendering is pure (state in, HTML out); render.ts owns the board state and binding.
import { ring } from "./charts";
import { duePicker } from "./due-picker";
import { language, locale, t, tn } from "./i18n";
import type { BoardLayout } from "./prefs";
import { defaultDue, dueAt, dueLabel, clockText, isOverdue, progressControl, progressOf } from "./timers";
import { DEPTH_LIMIT, findStep, pathKey, stepCounts, type StepPath } from "./subtasks";
import type { Snapshot, Subtask, SuggestionItem, TaskItem } from "./types";
import { e, empty, formatDate, hash, icons, isoDay, sw, typeSwatch } from "./ui";
import { describeLoad, workload } from "./workload";

export type BoardView = "expanded" | "folded";
/** The inline form for a new task: which group it is open in, the chosen importance, any unsent text, and, when
 *  the task is to be timed, its finish-by time (local `YYYY-MM-DDTHH:MM`). */
export type Composer = {type: string; priority: number; draft: string; due?: string | null};
/** The subtask field open on a task (by description), with any unsent text: a new subtask (with `parent`, a smaller
 *  step of the subtask at `parent.path`, whose text was `parent.text` when the field opened), or with `edit`, new
 *  wording for the subtask at `edit.path`, whose text was `edit.text`. */
export type SubtaskComposer = {task: string; draft: string; edit?: {path: StepPath; text: string}; parent?: {path: StepPath; text: string}};
/** The feedback form open on a suggestion (by ID): the unsent text, and whether saving also rejects the suggestion. */
export type SuggestionFeedback = {id: string; draft: string; reject: boolean};
/** The longest feedback note the server keeps. */
export const NOTE_LIMIT = 300;

/** A type's tasks and the metrics its folded summary shows: average importance, average progress (0–100),
 *  how many tasks are important, timed, overdue, or deferred, and how many subtasks there are and are done.
 *  `suggestions` are the tasks agents suggested for this type; no metric counts them. */
export type TaskGroup = {id: string; name: string; tasks: TaskItem[]; suggestions: SuggestionItem[]; average: number | null; progress: number | null; high: number; timed: number; overdue: number; deferred: number; steps: number; stepsDone: number};
export type BoardOptions = {
  snapshot: Snapshot;
  query: string;
  isFolded: (id: string) => boolean;
  composer: Composer | null;
  /** Description of a task that was just added, to greet it. */
  added: string | null;
  /** Group whose inline form just opened, to animate it in. */
  opening?: string | null;
  /** Group whose type menu (rename, delete) is open. */
  menu?: string | null;
  /** Group whose name is being edited. */
  renaming?: string | null;
  /** Group asking to confirm its deletion, and where its tasks and deadlines would go. */
  deleting?: {id: string; moveTo: string} | null;
  /** The form for a new type, when open. */
  newType?: {draft: string} | null;
  /** Group to greet after its type was added or renamed. */
  greet?: string | null;
  /** The time to measure timed tasks against; now by default. */
  now?: number;
  /** The groups on the board, in the order they keep while the page stays open (see boardGroups). */
  order?: readonly string[] | null;
  layout?: BoardLayout;
  /** The new-subtask field, when open. */
  subtaskComposer?: SubtaskComposer | null;
  /** The feedback form on a suggestion, when open. */
  suggestionFeedback?: SuggestionFeedback | null;
};

/** What plugins (plugins.ts) add to the board: a group's icon, controls on a task's card, a line about a
 *  suggestion's plugin data, and which types a plugin owns (they are deleted with the plugin, not here). */
export type BoardHooks = {
  groupIcon?: (type: string) => string | null;
  taskExtra?: (task: TaskItem, index: number) => string;
  suggestionExtra?: (item: SuggestionItem) => string;
  pluginType?: (type: string) => string | null;
};
let hooks: BoardHooks = {};
export function setBoardHooks(next: BoardHooks): void { hooks = next; }

const byId = (a: string, b: string) => a.localeCompare(b, undefined, {numeric: true});
/** Names as a list in the active language; English keeps the joiner it always used. */
const nameList = (names: string[], english: string) => language() === "en" ? names.join(english) : new Intl.ListFormat(locale(), {type: "conjunction"}).format(names);
/** The name used for a view transition, stable for a group across redraws. */
export const groupTransitionName = (id: string) => `tg-${hash(id).toString(36)}`;

/** One group per configured type, even without tasks, plus any type that only existing tasks (or suggestions)
 *  still use. Groups are ordered by average importance (to one decimal, as shown), then by how many tasks they
 *  hold; groups without tasks come last in configured order. Tasks and suggestions keep the server's order. */
export function groupTasks(snapshot: Snapshot, now = Date.now()): TaskGroup[] {
  const groups = new Map<string, TaskGroup>();
  const group = (id: string, name: string) => {
    if (!groups.has(id)) groups.set(id, {id, name, tasks: [], suggestions: [], average: null, progress: null, high: 0, timed: 0, overdue: 0, deferred: 0, steps: 0, stepsDone: 0});
    return groups.get(id)!;
  };
  for (const id of Object.keys(snapshot.taskTypes).sort(byId)) group(id, snapshot.taskTypes[id]);
  for (const task of snapshot.tasks) group(task.type, snapshot.taskTypes[task.type] ?? task.typeName ?? t("Other")).tasks.push(task);
  for (const item of snapshot.suggestions ?? []) group(item.type, snapshot.taskTypes[item.type] ?? item.typeName ?? t("Other")).suggestions.push(item);
  for (const item of groups.values()) {
    if (!item.tasks.length) continue;
    item.average = Math.round(item.tasks.reduce((sum, task) => sum + task.priority, 0) / item.tasks.length * 10) / 10;
    item.progress = Math.round(item.tasks.reduce((sum, task) => sum + progressOf(task), 0) / item.tasks.length);
    item.high = item.tasks.filter(task => task.priority >= 8).length;
    item.timed = item.tasks.filter(task => dueAt(task) !== null).length;
    item.overdue = item.tasks.filter(task => isOverdue(task, now)).length;
    item.deferred = item.tasks.filter(task => task.procrastinated).length;
    item.steps = item.tasks.reduce((sum, task) => sum + stepCounts(task.subtasks).total, 0);
    item.stepsDone = item.tasks.reduce((sum, task) => sum + stepCounts(task.subtasks).done, 0);
  }
  return [...groups.values()].sort((a, b) => (b.average ?? -1) - (a.average ?? -1) || b.tasks.length - a.tasks.length || byId(a.id, b.id));
}

/** Whether a group belongs on the board: it has tasks, or suggestions waiting for review. */
const busy = (group: TaskGroup) => group.tasks.length > 0 || group.suggestions.length > 0;

/** The order of the groups on the board as the page opens: the groups with tasks or suggestions, in compact
 *  order, or for the spread layout from the heaviest workload down (equal ones keep their compact order). */
export function boardOrder(snapshot: Snapshot, layout: BoardLayout = "compact", now = Date.now()): string[] {
  const groups = groupTasks(snapshot, now).filter(busy);
  if (layout === "spread") {
    const load = new Map(groups.map(group => [group.id, workload(group.tasks, snapshot.today.date).points]));
    groups.sort((a, b) => load.get(b.id)! - load.get(a.id)!);
  }
  return groups.map(group => group.id);
}

/** The groups on the board. With an `order` (taken when the page opened, plus groups that joined since), every
 *  group in it stays in its place, even once its tasks are all done, and groups that got their first task or
 *  suggestion since join at the end. Without one, the groups with tasks or suggestions, in compact order. */
export function boardGroups(snapshot: Snapshot, order: readonly string[] | null | undefined, now = Date.now()): TaskGroup[] {
  const all = groupTasks(snapshot, now);
  if (!order) return all.filter(busy);
  const found = new Map(all.map(group => [group.id, group]));
  const listed = new Set(order);
  return [...order.flatMap(id => found.get(id) ?? []), ...all.filter(group => busy(group) && !listed.has(group.id))];
}

export function taskBoard(options: BoardOptions): string {
  const {snapshot, query} = options;
  const needle = query.toLowerCase();
  const onBoard = boardGroups(snapshot, options.order, options.now);
  // A search shows only the groups with matches, listing them so the matching tasks can be seen.
  // Types without tasks wait on the shelf below the board (see typeShelf).
  const matches = (text: string) => text.toLowerCase().includes(needle);
  const groups = needle ? onBoard.map(group => ({...group, tasks: group.tasks.filter(task => matches(task.description)), suggestions: group.suggestions.filter(item => matches(item.description))})).filter(busy) : onBoard;
  if (!groups.length) return empty(needle ? t("No tasks match your search.") : t("No open tasks. Add one to a type below, or use New task."));
  return groups.map((group, order) => groupCard(group, order, options, !needle && options.isFolded(group.id), !!needle)).join("");
}

/** Types without tasks, kept out of the board's way: each is a small pill that can take its first task (which
 *  moves it up to the board), be renamed, or be deleted. The shelf also adds new types. Hidden while searching. */
export function typeShelf(options: BoardOptions): string {
  if (options.query) return "";
  const onBoard = new Set(boardGroups(options.snapshot, options.order, options.now).map(group => group.id));
  const waiting = groupTasks(options.snapshot, options.now).filter(group => !busy(group) && !onBoard.has(group.id));
  const heading = waiting.length
    ? `<header class="shelf-heading"><h3>${t("Types without tasks")} <span class="count">${waiting.length}</span></h3><p>${t("Add a task to one and it moves up to the board.")}</p></header>`
    : "";
  return `<section class="type-shelf ${waiting.length ? "" : "is-bare"}" aria-label="${t("Types without tasks")}">${heading}<div class="shelf-items">${waiting.map(group => shelfItem(group, options)).join("")}${newTypeTile(options.newType ?? null)}</div></section>`;
}

function shelfItem(group: TaskGroup, options: BoardOptions): string {
  const {snapshot: s} = options;
  const id = e(group.id);
  const name = e(group.name);
  const deleting = options.deleting?.id === group.id ? options.deleting : null;
  const composing = options.composer?.type === group.id ? options.composer : null;
  const title = options.renaming === group.id
    ? `<input class="type-name-input" name="typeName" data-type-name-input="${id}" value="${name}" maxlength="60" autocomplete="off" aria-label="${t("Name of this type")}" enterkeyhint="done">`
    : `<h4 data-type-title="${id}" title="${t("Double-click to rename")}">${name}</h4>`;
  const open = !!(deleting || composing);
  const classes = ["shelf-item", sw(typeSwatch(s.taskTypes, group.id)), open ? "is-open" : "", options.greet === group.id ? "greet" : "", options.menu === group.id ? "menu-open" : ""].filter(Boolean).join(" ");
  return `<article class="${classes}" data-group="${id}" style="--vt:${groupTransitionName(group.id)}">
      <div class="shelf-head">${hooks.groupIcon?.(group.id) ?? `<span class="shelf-icon" aria-hidden="true">${icons.tasks}</span>`}${title}<button type="button" class="shelf-add" data-compose="${id}" aria-label="${t("Add a task to {type}", {type: name})}" title="${t("Add a task")}">${icons.plus}</button>${typeMenu(group, s, null, options.menu === group.id)}</div>
      ${deleting ? deletePanel(group, s, deleting.moveTo) : composing ? `<div class="compose-slot ${options.opening === group.id ? "opening" : ""}">${composer(group, composing)}</div>` : ""}
    </article>`;
}

function groupCard(group: TaskGroup, order: number, options: BoardOptions, folded: boolean, searching: boolean): string {
  const {snapshot: s} = options;
  const count = group.tasks.length;
  const name = e(group.name);
  const id = e(group.id);
  const now = options.now ?? Date.now();
  const greeted = !!options.added && group.tasks.some(task => task.description === options.added);
  const deleting = !searching && options.deleting?.id === group.id ? options.deleting : null;
  const load = workload(group.tasks, s.today.date);
  const toggle = searching || !count ? "" : `<button type="button" class="group-toggle" data-group-toggle="${id}" aria-expanded="${!folded}" aria-label="${folded ? t("Show the tasks in {type}", {type: name}) : t("Fold {type}", {type: name})}" title="${folded ? t("Show tasks") : t("Fold into a summary")}">${icons.chevron}</button>`;
  const title = !searching && options.renaming === group.id
    ? `<input class="type-name-input" name="typeName" data-type-name-input="${id}" value="${name}" maxlength="60" autocomplete="off" aria-label="${t("Name of this type")}" enterkeyhint="done">`
    : `<h3 data-type-title="${id}" ${searching ? "" : `title="${t("Double-click to rename")}"`}>${name}</h3>`;
  const writing = options.subtaskComposer;
  const offers = group.suggestions;
  const body = deleting ? deletePanel(group, s, deleting.moveTo)
    : !count ? (offers.length ? "" : cleared())
    : folded ? groupSummary(group, s.tasks.length)
    : `<div class="task-cards">${group.tasks.map((task, position) => taskCard(task, s.tasks.indexOf(task), position, now, task.description === options.added, writing?.task === task.description ? writing : null, true)).join("")}</div>`;
  // Suggestions wait below the tasks; a folded group only says how many there are, and opens to show them.
  const review = deleting || !offers.length ? "" : folded && count ? suggestionNote(group) : suggestionList(group, count, now, options.suggestionFeedback ?? null);
  // In the spread layout each group wears its workload, which is what places it.
  const badge = options.layout === "spread" ? `<span class="group-load load-${load.level}" data-tip="${e(describeLoad(load))}">${icons.gauge}<b>${load.points.toFixed(1)}</b></span>` : "";
  const classes = ["task-group", sw(typeSwatch(s.taskTypes, group.id)), folded && count ? "is-folded" : "", count || offers.length ? "" : "is-cleared", offers.length ? "has-suggestions" : "", greeted && folded ? "just-added" : "", options.greet === group.id ? "greet" : "", deleting ? "is-deleting" : "", options.menu === group.id && !searching ? "menu-open" : ""].filter(Boolean).join(" ");
  return `<article class="${classes}" data-group="${id}" data-load="${load.points}" style="--tilt:${(hash(group.id) % 5 - 2) * 0.6}deg; --shape:${hash(group.name) % 4}; --vt:${groupTransitionName(group.id)}; --g:${order}">
    ${badge}<header class="group-heading">${hooks.groupIcon?.(group.id) ?? `<span class="group-icon">${icons.tasks}</span>`}${title}${searching ? (count ? countBadge(count) : "") : typeMenu(group, s, count || !offers.length ? count : null, options.menu === group.id)}${toggle}</header>
    ${body}${review}
    ${deleting ? "" : `<div class="compose-slot ${options.opening === group.id ? "opening" : ""}">${composer(group, options.composer?.type === group.id ? options.composer : null)}</div>`}
  </article>`;
}

/** A group whose tasks were all finished since the page opened keeps its place until the page is opened again. */
const cleared = () => `<div class="group-cleared"><span class="cleared-icon" aria-hidden="true">${icons.party}</span><p><strong>${t("All done here.")}</strong><span>${t("This type moves to the shelf the next time you open the page.")}</span></p></div>`;

const countBadge = (count: number) => `<span class="group-count" title="${tn("{count} task", "{count} tasks", count)}">${count}</span>`;

/** The task count (when given), which gives way to a menu button on hover or focus: rename or delete the type. */
function typeMenu(group: TaskGroup, s: Snapshot, count: number | null, open: boolean): string {
  const id = e(group.id);
  const name = e(group.name);
  // Deleting needs another type to remain for the tasks and deadlines.
  const lastType = group.id in s.taskTypes && Object.keys(s.taskTypes).length <= 1;
  const plugin = hooks.pluginType?.(group.id) ?? null;
  return `<span class="group-badge ${open ? "is-open" : ""} ${count === null ? "no-count" : ""}">${count === null ? "" : countBadge(count)}<button type="button" class="group-more" data-type-menu="${id}" aria-haspopup="menu" aria-expanded="${open}" aria-label="${t("Options for the type {type}", {type: name})}" title="${t("Rename or delete this type")}">${icons.more}</button>
    ${open ? `<span class="type-menu" role="menu" aria-label="${name}"><button type="button" role="menuitem" data-type-rename="${id}">${icons.edit}<span>${t("Rename")}</span></button><button type="button" role="menuitem" class="danger" data-type-delete="${id}" ${lastType ? `disabled title="${t("Keep at least one task type")}"` : plugin ? `disabled title="${e(t("This type belongs to the plugin “{plugin}”. Remove the plugin in Settings first.", {plugin}))}"` : ""}>${icons.trash}<span>${t("Delete type")}</span></button></span>` : ""}</span>`;
}

/** Asks before deleting a type, and where its open tasks (required) and deadlines (optional) should go. */
function deletePanel(group: TaskGroup, s: Snapshot, moveTo: string): string {
  const name = e(group.name);
  const tasks = s.tasks.filter(task => task.type === group.id).length;
  const deadlines = s.deadlines.filter(item => item.type === group.id).length;
  const targets = Object.keys(s.taskTypes).filter(id => id !== group.id).sort(byId);
  const choice = targets.includes(moveTo) ? moveTo : tasks ? targets[0] : "";
  // Where its tasks and deadlines go, as one sentence for each mix of counts.
  const moves = tasks && deadlines
    ? tasks === 1
      ? tn("Its {tasks} task and {count} deadline move to", "Its {tasks} task and {count} deadlines move to", deadlines, {tasks})
      : tn("Its {tasks} tasks and {count} deadline move to", "Its {tasks} tasks and {count} deadlines move to", deadlines, {tasks})
    : tasks ? tn("Its {count} task moves to", "Its {count} tasks move to", tasks)
    : deadlines ? tn("Its {count} deadline moves to", "Its {count} deadlines move to", deadlines) : "";
  const move = moves ? `<label class="type-move"><span>${moves}</span><select name="moveTo" data-type-move>${tasks ? "" : `<option value="">${t("No type")}</option>`}${targets.map(id => `<option value="${e(id)}" ${id === choice ? "selected" : ""}>${e(s.taskTypes[id])}</option>`).join("")}</select></label>`
    : `<p class="type-delete-note">${t("No tasks or deadlines use it.")}</p>`;
  return `<div class="type-delete" role="group" aria-label="${t("Delete the type {type}", {type: name})}">
      <p class="type-delete-title">${t("Delete “{type}”?", {type: name})}</p>
      ${move}
      <div class="type-delete-actions"><button type="button" class="button small delete-type" data-type-delete-confirm="${e(group.id)}">${icons.trash}<span>${t("Delete type")}</span></button><button type="button" class="button small ghost" data-type-delete-cancel>${t("Keep it")}</button></div>
    </div>`;
}

/** The last item on the shelf: a button that becomes a form for naming a new type. */
function newTypeTile(open: {draft: string} | null): string {
  if (!open) return `<div class="new-type" data-slot="new-type"><button type="button" class="new-type-button" data-type-new><span class="new-type-icon">${icons.plus}</span><span>${t("New type")}</span></button></div>`;
  return `<div class="new-type is-open" data-slot="new-type"><form class="new-type-form" autocomplete="off">
      <span class="new-type-icon">${icons.tasks}</span>
      <input name="newTypeName" aria-label="${t("Name of the new type")}" placeholder="${t("Name a new type…")}" maxlength="60" value="${e(open.draft)}" enterkeyhint="done">
      <div class="new-type-actions"><button type="submit" class="composer-add">${icons.enter}<span>${t("Add type")}</span></button><button type="button" class="composer-close" data-type-new-cancel aria-label="${t("Close the new type form")}" title="${t("Close (Esc)")}">${icons.close}</button></div>
    </form></div>`;
}

/** A task's card as the board draws it, for pages that list tasks of one type (a plugin's page). */
export const boardTaskCard = (task: TaskItem, index: number, position: number, now = Date.now(), writing: SubtaskComposer | null = null) => taskCard(task, index, position, now, false, writing, false);

/** The grip a task or subtask is dragged by (moves.ts); `step` is the subtask's path, as pathKey writes it. */
const dragGrip = (index: number, step?: string) =>
  `<span class="drag-grip" draggable="true" data-drag-task="${index}" ${step === undefined ? "" : `data-drag-step="${step}"`} title="${t("Drag to move it to another type, or onto a task or subtask")}" aria-hidden="true">${icons.grip}</span>`;

/** A task's card. On the board (`movable`), the card and each of its subtasks can be dragged by a grip. */
function taskCard(task: TaskItem, index: number, position: number, now: number, added: boolean, writing: SubtaskComposer | null, movable: boolean): string {
  const at = dueAt(task);
  const overdue = at !== null && at <= now;
  const progress = progressOf(task);
  const name = e(task.description);
  const steps = task.subtasks ?? [];
  const level = task.priority >= 8 ? "high" : task.priority >= 5 ? "medium" : "low";
  const classes = ["task-card", task.procrastinated ? "deferred" : "", task.priority >= 8 ? "high-priority" : "", at !== null ? "is-timed" : "", overdue ? "is-overdue" : "", progress === 100 ? "is-full" : "", added ? "just-added" : ""].filter(Boolean).join(" ");
  // A timed task shows when it is due and how long is left, or how long it has been overdue; render.ts ticks it.
  const timer = at !== null
    ? `<p class="task-detail task-timer">${icons.clock}<span><span data-clock="due">${clockText("due", at, now)}</span> ${e(dueLabel(task.due!, now))} · <span data-clock="short">${clockText("short", at, now)}</span> <span data-clock="word">${clockText("word", at, now)}</span></span></p>`
    : "";
  const deferred = task.procrastinated ? `<p class="task-detail">${icons.hourglass}${e(task.procrastinateDays === null ? t("Deferred") : t("Deferred · {days} days", {days: task.procrastinateDays}))}</p>` : "";
  const timing = at !== null
    ? `<button type="button" class="neutral" data-task="${index}" data-operation="timer">${t("Change the finish time…")}</button><button type="button" class="neutral" data-task="${index}" data-operation="untime">${t("Stop timing · make it a normal task")}</button>`
    : `<button type="button" class="neutral" data-task="${index}" data-operation="timer">${t("Make it a timed task…")}</button>`;
  // Without subtasks, a button beside the slider breaks the task down; from then on the subtasks set its progress.
  const adding = !!writing && !writing.edit;
  const breakDown = steps.length || adding ? "" : `<button type="button" class="subtask-start" data-subtask-open="${index}" aria-label="${e(t("Add subtasks to {task}", {task: task.description}))}" title="${t("Break it into subtasks. Progress then follows them.")}">${icons.subtaskAdd}</button>`;
  return `<div class="${classes}" style="--i:${position}" data-card="${index}" ${at !== null ? `data-at="${at}" data-kind="task"` : ""}><div class="task-main"><button type="button" class="complete-button" data-task="${index}" data-operation="deleted" aria-label="${t("Complete {task}", {task: name})}" title="${t("Complete task")}">${icons.check}</button><h4><span class="task-title">${name}</span></h4>${movable ? dragGrip(index) : ""}</div><div class="task-meta"><span class="priority p-${level}">${icons.flag} ${t("Importance {n}/10", {n: task.priority})}</span>${importanceSlider(task, index)}<button class="text-button edit" type="button" data-task="${index}" data-operation="edit" aria-label="${t("Edit {task}", {task: name})}">${t("Edit")}</button></div>${timer}${deferred}${hooks.taskExtra?.(task, index) ?? ""}${steps.length || adding ? subtaskList(task, index, writing, movable) : ""}<div class="task-progress-row">${progressControl(index, task, "task-progress")}${breakDown}</div><details class="task-more"><summary>${t("More options")}</summary>${timing}<button type="button" data-task="${index}" data-operation="cancelled">${t("Cancel · added by mistake")}</button><button type="button" data-task="${index}" data-operation="dropped">${t("Drop · no longer pursuing")}</button></details></div>`;
}

/** A task's checklist: check a subtask off, reword it, remove it, break it into smaller steps, or add another; the
 *  task's progress follows its smallest steps. */
function subtaskList(task: TaskItem, index: number, writing: SubtaskComposer | null, movable: boolean): string {
  const steps = task.subtasks ?? [];
  const editing = writing?.edit ? findStep(steps, writing.edit) : null;
  // A new smaller step goes under the subtask it was opened on, wherever that is now; once that is gone, at the end.
  const under = writing && !writing.edit ? (writing.parent ? findStep(steps, writing.parent) ?? [] : []) : null;
  const where = {index, writing, editing: editing && pathKey(editing), under: under && pathKey(under), movable};
  const field = under?.length === 0
    ? newStepForm(index, [], writing!, steps.length ? t("Another subtask…") : t("First subtask…"), t("New subtask for {task}", {task: task.description}))
    : `<button type="button" class="subtask-add" data-subtask-open="${index}">${icons.plus}<span>${t("Add a subtask")}</span></button>`;
  const {done, total} = stepCounts(steps);
  return `<div class="subtasks ${total && done === total ? "is-done" : ""}">${steps.length ? `<ul class="subtask-list" aria-label="${e(t("Subtasks of {task}", {task: task.description}))}">${stepItems(steps, [], where)}</ul>` : ""}${field}</div>`;
}

type StepPlace = {index: number; writing: SubtaskComposer | null; editing: string | null; under: string | null; movable: boolean};

/** The subtasks in one list, each followed by the smaller steps it was broken into, as deep as they go. */
function stepItems(steps: readonly Subtask[], base: StepPath, where: StepPlace): string {
  const {index, writing} = where;
  return steps.map((step, i) => {
    const path = [...base, i];
    const key = pathKey(path);
    const parts = step.subtasks ?? [];
    const adding = where.under === key;
    const nested = parts.length || adding
      ? `<ul class="subtask-list is-nested" aria-label="${e(t("Subtasks of {task}", {task: step.text}))}">${stepItems(parts, path, where)}${adding ? `<li class="subtask-compose">${newStepForm(index, path, writing!, parts.length ? t("Another subtask…") : t("First subtask…"), t("New subtask for {task}", {task: step.text}))}</li>` : ""}</ul>`
      : "";
    const state = [step.done ? "is-done" : "", parts.length ? "has-steps" : ""].join(" ");
    if (where.editing === key) {
      return `<li class="subtask is-editing ${state}" style="--s:${i}"><form class="subtask-form subtask-edit" data-subtask-edit="${index}" data-step="${key}" autocomplete="off"><span class="subtask-form-icon" aria-hidden="true">${icons.edit}</span><input name="subtaskEdit" maxlength="200" value="${e(writing!.draft)}" aria-label="${e(t("New wording for the subtask {subtask}", {subtask: step.text}))}" enterkeyhint="done"><button type="submit" class="subtask-submit" aria-label="${t("Save the subtask")}" title="${t("Save (Enter)")}">${icons.check}</button><button type="button" class="subtask-close" data-subtask-close aria-label="${t("Keep the subtask as it was")}" title="${t("Cancel (Esc)")}">${icons.close}</button></form>${nested}</li>`;
    }
    // A broken-down subtask shows how many of its smallest steps are done; checking it checks them all.
    const counts = parts.length ? stepCounts(parts) : null;
    const tally = counts ? `<span class="subtask-tally" title="${e(t("{done} of {total} subtasks done", counts))}">${counts.done}/${counts.total}</span>` : "";
    const breakDown = path.length < DEPTH_LIMIT && !adding
      ? `<button type="button" class="subtask-split" data-subtask-open="${index}" data-under="${key}" aria-label="${e(t("Break the subtask {subtask} into smaller steps", {subtask: step.text}))}" title="${t("Break it into smaller steps")}">${icons.subtaskAdd}</button>`
      : "";
    return `<li class="subtask ${state}" style="--s:${i}"><div class="subtask-row"><label class="subtask-label"><input type="checkbox" data-subtask="${index}" data-step="${key}" ${step.done ? "checked" : ""}><span class="subtask-box" aria-hidden="true">${icons.check}</span><span class="subtask-text">${e(step.text)}</span>${tally}</label><span class="subtask-actions">${where.movable ? dragGrip(index, key) : ""}${breakDown}<button type="button" class="subtask-edit-button" data-subtask-edit-open="${index}" data-step="${key}" aria-label="${e(t("Edit the subtask {subtask}", {subtask: step.text}))}" title="${t("Edit")}">${icons.edit}</button><button type="button" class="subtask-remove" data-subtask-remove="${index}" data-step="${key}" aria-label="${e(t("Remove the subtask {subtask}", {subtask: step.text}))}" title="${t("Remove")}">${icons.close}</button></span></div>${nested}</li>`;
  }).join("");
}

/** The field for a new subtask: in the task's own list (an empty `parent`), or as a smaller step of a subtask. */
function newStepForm(index: number, parent: StepPath, writing: SubtaskComposer, placeholder: string, label: string): string {
  return `<form class="subtask-form" data-subtask-form="${index}" data-under="${pathKey(parent)}" autocomplete="off"><span class="subtask-form-icon" aria-hidden="true">${icons.next}</span><input name="subtaskText" maxlength="200" placeholder="${placeholder}" value="${e(writing.draft)}" aria-label="${e(label)}" enterkeyhint="done"><button type="submit" class="subtask-submit" aria-label="${t("Add the subtask")}" title="${t("Add (Enter)")}">${icons.enter}</button><button type="button" class="subtask-close" data-subtask-close aria-label="${t("Close the new subtask field")}" title="${t("Close (Esc)")}">${icons.close}</button></form>`;
}

/** A task's importance as a slider: drag it, click along it, or use the arrow keys, and the task's importance
 *  follows (render.ts saves it once the slider is let go). */
function importanceSlider(task: TaskItem, index: number): string {
  const priority = Math.max(1, Math.min(10, Math.round(task.priority)));
  return `<input type="range" class="importance-range task-importance" data-importance="${index}" min="1" max="10" step="1" value="${priority}" style="--p:${((priority - 1) / 9).toFixed(3)}" aria-label="${e(t("Importance of {task}", {task: task.description}))}" aria-valuetext="${e(t("Importance {n}/10", {n: priority}))}" title="${t("Slide to change its importance")}">`;
}

/** A folded group's suggestions: how many wait for review, as a button that opens the group to show them. */
function suggestionNote(group: TaskGroup): string {
  const count = group.suggestions.length;
  const agents = [...new Set(group.suggestions.map(item => item.agent))];
  const label = tn("Show {count} suggested task from {agents} in {type}", "Show {count} suggested tasks from {agents} in {type}", count, {agents: nameList(agents, " and "), type: group.name});
  return `<button type="button" class="suggestion-note" data-group-toggle="${e(group.id)}" aria-label="${e(label)}">${icons.spark}<span>${t("<b>{count}</b> suggested by {agents}", {count, agents: e(nameList(agents, ", "))})}</span><span class="suggestion-note-go">${t("Review")} ${icons.arrow}</span></button>`;
}

/** The suggestions in a group, under a label that says they are not tasks yet. */
function suggestionList(group: TaskGroup, tasks: number, now: number, writing: SuggestionFeedback | null): string {
  const count = group.suggestions.length;
  const label = `<p class="suggestion-label">${icons.spark}<span>${tn("Suggested for you", "{count} suggested for you", count)}</span><span class="suggestion-hint">${tn("Not on your list until you add it", "Not on your list until you add them", count)}</span></p>`;
  return `<section class="suggestion-list ${tasks ? "" : "is-alone"}" aria-label="${e(t("Suggested tasks in {type}", {type: group.name}))}">${label}${group.suggestions.map((item, position) => suggestionCard(item, position, now, writing?.id === item.id ? writing : null)).join("")}</section>`;
}

/** A suggested task: who suggested it and where they found it, what it would be, why, and the choice to add it to
 *  the user's tasks (as it is, or adjusted first) or reject it, to ask for more or fewer tasks like it, and to write
 *  feedback that every later suggestion follows (`writing` is that form, when open). */
export function suggestionCard(item: SuggestionItem, position: number, now = Date.now(), writing: SuggestionFeedback | null = null): string {
  const name = e(item.description);
  const level = item.priority >= 8 ? "high" : item.priority >= 5 ? "medium" : "low";
  const due = item.due ? `<span class="suggestion-fact">${icons.clock}${t("Finish by {time}", {time: e(dueLabel(item.due, now))})}</span>` : "";
  const later = item.alarmFrom && item.alarmFrom > isoDay(new Date(now)) ? `<span class="suggestion-fact">${icons.hourglass}${t("Reminders from {date}", {date: e(formatDate(item.alarmFrom, {month: "short", day: "numeric"}))})}</span>` : "";
  // Where the agent found it is a note of its own after who suggested it.
  const from = item.source ? ` <span class="suggestion-source">${t("· from {source}", {source: e(item.source)})}</span>` : "";
  return `<article class="suggestion" data-suggestion="${e(item.id)}" style="--i:${position}">
      <p class="suggestion-from">${icons.spark}<span>${t("Suggested by <b>{agent}</b>", {agent: e(item.agent)})}${from}</span></p>
      <h4 class="suggestion-title">${name}</h4>
      <div class="suggestion-meta"><span class="priority p-${level}">${icons.flag} ${t("Importance {n}/10", {n: item.priority})}</span>${due}${later}</div>
      ${item.reason ? `<p class="suggestion-reason">${e(item.reason)}</p>` : ""}
      ${hooks.suggestionExtra?.(item) ?? ""}
      ${suggestionSteps(item)}
      <div class="suggestion-actions">
        <button type="button" class="suggestion-accept" data-suggestion-accept="${e(item.id)}" aria-label="${e(t("Add {task} to your tasks", {task: item.description}))}">${icons.check}<span>${t("Add to my tasks")}</span></button>
        <button type="button" class="suggestion-adjust" data-suggestion-adjust="${e(item.id)}" aria-label="${e(t("Adjust {task}, then add it", {task: item.description}))}" title="${t("Change it, then add it")}">${icons.edit}<span>${t("Adjust")}</span></button>
        <button type="button" class="suggestion-reject" data-suggestion-reject="${e(item.id)}" aria-label="${e(t("Reject {task}", {task: item.description}))}" title="${t("Not for me")}">${icons.close}<span>${t("Reject")}</span></button>
      </div>
      <div class="suggestion-tune">
        <button type="button" class="suggestion-more" data-suggestion-more="${e(item.id)}" aria-pressed="${item.feedback === "more"}" aria-label="${e(t("More tasks like {task}", {task: item.description}))}" title="${t("Ask for more ideas like this one")}">${icons.thumbsUp}<span>${t("More like this")}</span></button>
        <button type="button" class="suggestion-less" data-suggestion-less="${e(item.id)}" aria-label="${e(t("Fewer tasks like {task}", {task: item.description}))}" title="${t("Turn it down, and get fewer ideas like it")}">${icons.thumbsDown}<span>${t("Fewer like this")}</span></button>
        <button type="button" class="suggestion-write" data-suggestion-write="${e(item.id)}" aria-expanded="${!!writing}" aria-label="${e(t("Write feedback on {task}", {task: item.description}))}" title="${t("Tell suggestions what to keep in mind, such as a class you won’t take")}">${icons.feedback}<span>${t("Write feedback")}</span></button>
      </div>
      ${writing ? feedbackForm(item, writing) : ""}
    </article>`;
}

/** The steps a suggestion comes with, drawn as the subtasks they become once it is added. */
function suggestionSteps(item: SuggestionItem): string {
  const steps = item.steps ?? [];
  if (!steps.length) return "";
  const label = tn("{count} step to check off", "{count} steps to check off", steps.length);
  return `<div class="suggestion-steps"><p class="suggestion-steps-label">${icons.tasks}<span>${label}</span></p><ol class="suggestion-step-list" aria-label="${e(t("Steps of {task}", {task: item.description}))}">${steps.map(step => `<li class="suggestion-step"><span class="suggestion-step-box" aria-hidden="true"></span><span>${e(step)}</span></li>`).join("")}</ol></div>`;
}

/** The feedback form on a suggestion: what later suggestions should know, and whether to reject this one too. */
function feedbackForm(item: SuggestionItem, writing: SuggestionFeedback): string {
  const id = e(item.id);
  return `<form class="suggestion-feedback" data-suggestion-feedback="${id}" autocomplete="off">
        <label class="suggestion-feedback-label" for="suggestion-feedback-${id}">${icons.feedback}<span>${t("What should suggestions keep in mind?")}</span></label>
        <textarea id="suggestion-feedback-${id}" name="suggestionFeedback" rows="2" maxlength="${NOTE_LIMIT}" placeholder="${e(t("For example: I dropped this class, so skip anything about it."))}" enterkeyhint="done">${e(writing.draft)}</textarea>
        <label class="suggestion-feedback-reject"><input type="checkbox" name="suggestionFeedbackReject" ${writing.reject ? "checked" : ""}><span>${t("Reject this suggestion too")}</span></label>
        <div class="suggestion-feedback-actions">
          <button type="submit" class="suggestion-feedback-save">${icons.check}<span>${t("Save feedback")}</span></button>
          <button type="button" class="suggestion-feedback-close" data-suggestion-feedback-close title="${t("Cancel (Esc)")}">${t("Cancel")}</button>
        </div>
        <p class="suggestion-feedback-hint">${t("Suggest and your AI agents follow it from now on. Remove it any time in Settings.")}</p>
      </form>`;
}

/** A folded group: average importance as a ring, every task as a dot on a 1–10 strip, how far along its tasks
 *  are on average, its share of the list, and how many tasks are important, timed, overdue, or deferred, and
 *  how many of their subtasks are done. */
function groupSummary(group: TaskGroup, total: number): string {
  if (!group.tasks.length) return cleared();
  const average = group.average ?? 0;
  const stacks = new Map<number, number>();
  const dots = [...group.tasks].sort((a, b) => a.priority - b.priority).map((task, i) => {
    const priority = Math.max(1, Math.min(10, Math.round(task.priority)));
    const stack = stacks.get(priority) ?? 0;
    stacks.set(priority, stack + 1);
    return `<i class="${task.procrastinated ? "deferred" : ""}" style="--x:${((priority - 1) / 9).toFixed(3)}; --stack:${Math.min(stack, 3)}; --d:${i}"></i>`;
  }).join("");
  const share = total ? group.tasks.length / total : 0;
  const chips = [
    group.high ? `<span class="tg-chip high">${icons.flag}${t("{n} important", {n: group.high})}</span>` : "",
    group.overdue ? `<span class="tg-chip overdue">${icons.clock}${t("{n} overdue", {n: group.overdue})}</span>` : "",
    group.timed > group.overdue ? `<span class="tg-chip">${icons.clock}${t("{n} timed", {n: group.timed - group.overdue})}</span>` : "",
    group.deferred ? `<span class="tg-chip deferred">${icons.hourglass}${t("{n} deferred", {n: group.deferred})}</span>` : "",
    group.steps ? `<span class="tg-chip steps">${icons.subtasks}${t("{done}/{total} subtasks", {done: group.stepsDone, total: group.steps})}</span>` : ""
  ].join("");
  const progress = group.progress ?? 0;
  const finished = group.tasks.filter(task => progressOf(task) === 100).length;
  const spread = group.tasks.map(task => task.priority);
  const size = group.tasks.length;
  const rated = tn("{count} task rated from {low} to {high} out of 10", "{count} tasks rated from {low} to {high} out of 10", size, {low: Math.min(...spread), high: Math.max(...spread)});
  const along = finished
    ? tn("Average progress {progress}%, {finished} of {count} task at 100%", "Average progress {progress}%, {finished} of {count} tasks at 100%", size, {progress, finished})
    : t("Average progress {progress}%", {progress});
  return `<div class="tg-summary">
      ${ring({value: average / 10, size: 66, label: t("Average importance {n} out of 10", {n: average}), center: average.toFixed(1), tone: ""})}
      <div class="tg-stats"><span class="tg-label">${t("Average importance")}</span>
        <div class="tg-strip" role="img" aria-label="${e(rated)}">${dots}<b class="tg-avg" style="--x:${((Math.max(1, Math.min(10, average)) - 1) / 9).toFixed(3)}"></b></div>
        <span class="tg-scale" aria-hidden="true"><span>1</span><span>10</span></span></div>
      <div class="tg-progress ${progress === 100 ? "is-full" : ""}" role="img" aria-label="${e(along)}"><span class="tg-label">${t("Progress")}</span><span class="tg-progress-bar" style="--w:${(progress / 100).toFixed(3)}" aria-hidden="true"></span><b>${progress}%</b>${finished ? `<span class="tg-progress-note">${t("{n} at 100%", {n: finished})}</span>` : ""}</div>
      <div class="tg-meta"><span class="tg-share"><span class="tg-share-bar" style="--w:${share.toFixed(3)}" aria-hidden="true"></span>${t("{percent}% of open tasks", {percent: Math.round(share * 100)})}</span>${chips}</div>
    </div>`;
}

function composer(group: TaskGroup, open: Composer | null): string {
  if (!open) return `<button type="button" class="add-inline" data-compose="${e(group.id)}">${icons.plus}<span>${t("Add a task")}</span></button>`;
  const priority = open.priority;
  const timed = !!open.due;
  return `<form class="composer ${timed ? "is-timed" : ""}" data-composer="${e(group.id)}" autocomplete="off">
      <input name="composerText" aria-label="${t("New task in {type}", {type: e(group.name)})}" placeholder="${t("What needs doing?")}" maxlength="500" value="${e(open.draft)}" enterkeyhint="done">
      <div class="composer-row">
        <label class="composer-importance"><span>${t("Importance")}</span><input type="range" class="importance-range" name="composerPriority" min="1" max="10" step="1" value="${priority}" style="--p:${((priority - 1) / 9).toFixed(3)}" aria-label="${t("Importance, 1 to 10")}"><b>${priority}</b></label>
        <button type="button" class="composer-timed" data-compose-timed aria-pressed="${timed}" aria-label="${t("Timed task")}" title="${t("Give it a time to finish by")}">${icons.clock}</button>
        <button type="submit" class="composer-add" title="${t("Add task (Enter)")}">${icons.enter}<span>${t("Add")}</span></button>
        <button type="button" class="composer-close" data-compose-close aria-label="${t("Close the new task form")}" title="${t("Close (Esc)")}">${icons.close}</button>
      </div>
      <div class="composer-due" ${timed ? "" : "hidden"}><p class="composer-due-label">${icons.clock}<span>${t("Finish by")}</span></p>${duePicker({name: "composerDue", value: open.due ?? defaultDue(Date.now()), disabled: !timed, required: timed})}</div>
    </form>`;
}

// ----- Layout ------------------------------------------------------------------

const observers = new WeakMap<HTMLElement, ResizeObserver>();
/** Each group's column in the compact layout, per board kind, so redraws keep the groups where they were. */
const placements = new Map<string, {columns: number; columnOf: Map<string, number>}>();
const kindOf = (board: HTMLElement) => board.classList.contains("flow-board") ? "flow" : "grid";

/** Masonry that keeps reading order. The board is a grid of short rows: each group, in order, goes to the
 *  shortest column and spans as many rows as its height needs. Once placed, a group keeps its column while
 *  it grows or shrinks in place (a form opening, a task added, one group folding), and a group that joins
 *  goes to the shortest column, so nothing jumps across the board; `fresh` places every group anew, as when
 *  the page opens or after folding or expanding them all. */
export function masonry(board: HTMLElement, fresh = false): void {
  observers.get(board)?.disconnect();
  const items = [...board.children] as HTMLElement[];
  const reset = () => items.forEach(item => { item.style.removeProperty("grid-row"); item.style.removeProperty("grid-column"); });
  // Folded summaries are all about the same height, so they sit in plain rows (see .is-uniform).
  if (board.classList.contains("is-uniform")) { reset(); return; }
  const kind = kindOf(board);
  const ids = items.map((item, i) => item.dataset.group ?? item.dataset.slot ?? `#${i}`);
  const place = (reuse: boolean) => {
    // The resolved track list also counts the extra columns that groups placed for a wider board create, so a
    // board that narrowed would keep them. Read it with the groups unplaced; they are placed again below, before
    // anything is painted.
    reset();
    const style = getComputedStyle(board);
    const unit = parseFloat(style.gridAutoRows);
    const columns = style.gridTemplateColumns.split(" ").filter(Boolean).length;
    if (!(unit > 0) || !columns || !items.some(item => item.offsetHeight)) return;
    const saved = placements.get(kind);
    const columnOf = reuse && saved?.columns === columns ? saved.columnOf : new Map<string, number>();
    // Read every height before writing any placement, so the layout is computed only once more.
    const spans = items.map(item => Math.max(1, Math.ceil((item.offsetHeight + (parseFloat(getComputedStyle(item).marginBottom) || 0)) / unit)));
    const heights = new Array<number>(columns).fill(0);
    items.forEach((item, i) => {
      if (item.classList.contains("empty")) {
        // A message, such as for a search without matches, spans the whole board.
        const top = Math.max(...heights);
        item.style.gridColumn = "1 / -1";
        item.style.gridRow = `${top + 1} / span ${spans[i]}`;
        heights.fill(top + spans[i]);
        return;
      }
      let column = columnOf.get(ids[i]);
      if (column === undefined || column >= columns) { column = heights.indexOf(Math.min(...heights)); columnOf.set(ids[i], column); }
      item.style.gridColumn = String(column + 1);
      item.style.gridRow = `${heights[column] + 1} / span ${spans[i]}`;
      heights[column] += spans[i];
    });
    placements.set(kind, {columns, columnOf});
  };
  place(!fresh);
  if (typeof ResizeObserver !== "function") return;
  // A group changing height keeps its column; a board that gains or loses a column places everything anew.
  const observer = new ResizeObserver(() => place(true));
  for (const element of [board, ...items]) observer.observe(element);
  observers.set(board, observer);
}

type Spot = {x: number; y: number};
type Box = Spot & {w: number; h: number};
/** Where each group sits in the spread layout, per board kind, and what the places were measured against. */
const spreads = new Map<string, {width: number; max: number; reach: number; center: Spot; spots: Map<string, Spot>}>();
const GAP = 22;
/** Narrower boards stack the groups in one column, the gap before each growing with how much lighter it is. */
const STACK_BELOW = 700;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const apart = (a: Box, b: Box) => a.x + a.w + GAP <= b.x || b.x + b.w + GAP <= a.x || a.y + a.h + GAP <= b.y || b.y + b.h + GAP <= a.y;

/** Look for room for a box along a spiral that starts `radius` from the center, so it lands as near that
 *  distance as the boxes already placed allow, and never past the board's sides. */
function findRoom(center: Spot, radius: number, angle: number, w: number, h: number, width: number, placed: Box[]): Spot {
  for (let step = 0; step < 6000; step++) {
    const turn = step * 0.2;
    const r = radius + turn * 5;
    const x = Math.round(center.x + r * Math.cos(angle + turn) - w / 2);
    const y = Math.round(center.y + r * Math.sin(angle + turn) - h / 2);
    if (x < 0 || x + w > width) continue;
    if (placed.every(box => apart({x, y, w, h}, box))) return {x, y};
  }
  return {x: Math.max(0, Math.round(center.x - w / 2)), y: Math.max(0, ...placed.map(box => box.y + box.h + GAP))};
}

/** The spread layout. Groups carry their workload (data-load). The heaviest sits in the middle; every other
 *  group aims for a distance from it that grows with how much lighter it is, the lightest reaching the board's
 *  edge, and takes the nearest free spot along a spiral from there. Rings behind the groups mark a third, two
 *  thirds, and all of that reach. Places are kept while groups grow or shrink: a group that grows pushes the
 *  groups below it down, and a group that joins finds room the same way. `fresh`, or a change in the board's
 *  width, places every group anew. */
export function spreadOut(board: HTMLElement, fresh = false): void {
  observers.get(board)?.disconnect();
  const items = [...board.children] as HTMLElement[];
  const groups = items.filter(item => item.dataset.group);
  const kind = kindOf(board);
  let measured = -1;
  const place = (anew: boolean) => {
    const width = board.clientWidth;
    measured = width;
    const ready = groups.length > 0 && width > 0 && groups.some(item => item.offsetHeight);
    board.classList.toggle("is-placed", ready);
    board.classList.toggle("is-stacked", ready && width < STACK_BELOW);
    if (!ready) { board.style.removeProperty("height"); return; }
    const loads = groups.map(item => Number(item.dataset.load) || 0);
    if (width < STACK_BELOW) {
      board.style.removeProperty("height");
      const max = Math.max(...loads, 0.1);
      groups.forEach((item, i) => {
        item.style.removeProperty("left");
        item.style.removeProperty("top");
        item.style.setProperty("--gap-before", `${i ? Math.round(Math.max(0, loads[i - 1] - loads[i]) / max * 72) : 0}px`);
      });
      return;
    }
    // Read every size before writing any place.
    const sizes = groups.map(item => ({w: item.offsetWidth, h: item.offsetHeight}));
    let saved = spreads.get(kind);
    if (anew || !saved || saved.width !== width) {
      const max = Math.max(...loads, 0);
      const reach = Math.max(width / 2, 320);
      const center = {x: width / 2, y: 0};
      const spots = new Map<string, Spot>();
      const placed: Box[] = [];
      groups.forEach((item, i) => {
        const distance = max > 0 ? (max - loads[i]) / max : 0;
        const spot = findRoom(center, distance * reach, i * GOLDEN - Math.PI / 2, sizes[i].w, sizes[i].h, width, placed);
        placed.push({...spot, ...sizes[i]});
        spots.set(item.dataset.group!, spot);
      });
      // Start at the top of the board.
      const top = Math.min(...placed.map(box => box.y));
      for (const spot of spots.values()) spot.y -= top;
      saved = {width, max, reach, center: {x: center.x, y: center.y - top}, spots};
      spreads.set(kind, saved);
    }
    const {spots} = saved;
    // Keep each group's place, pushed down below any group above it that grew into it.
    const boxes: Box[] = [];
    const spotOf = (i: number) => spots.get(groups[i].dataset.group!);
    const known = groups.map((_, i) => i).filter(i => spotOf(i))
      .sort((a, b) => spotOf(a)!.y - spotOf(b)!.y || spotOf(a)!.x - spotOf(b)!.x);
    const at = new Map<number, Spot>();
    for (const i of known) {
      const {x, y} = spotOf(i)!;
      const {w, h} = sizes[i];
      const top = boxes.filter(box => x < box.x + box.w + GAP && box.x < x + w + GAP).reduce((lowest, box) => Math.max(lowest, box.y + box.h + GAP), y);
      boxes.push({x, y: top, w, h});
      at.set(i, {x, y: top});
    }
    // A group that joined since finds room near the distance its workload calls for.
    groups.forEach((item, i) => {
      if (at.has(i)) return;
      const distance = saved!.max > 0 ? Math.max(0, saved!.max - loads[i]) / saved!.max : 0;
      const spot = findRoom(saved!.center, distance * saved!.reach, i * GOLDEN - Math.PI / 2, sizes[i].w, sizes[i].h, width, boxes);
      spots.set(item.dataset.group!, spot);
      boxes.push({...spot, ...sizes[i]});
      at.set(i, spot);
    });
    groups.forEach((item, i) => {
      item.style.left = `${at.get(i)!.x}px`;
      item.style.top = `${at.get(i)!.y}px`;
      item.style.removeProperty("--gap-before");
    });
    board.style.height = `${Math.max(...boxes.map(box => box.y + box.h)) + 8}px`;
    board.style.setProperty("--cx", `${Math.round(saved.center.x)}px`);
    board.style.setProperty("--cy", `${Math.round(saved.center.y)}px`);
    board.style.setProperty("--reach", `${Math.round(saved.reach)}px`);
  };
  place(fresh);
  if (typeof ResizeObserver !== "function") return;
  // A group changing size keeps its place; a board that changes width places everything anew.
  const observer = new ResizeObserver(() => place(board.clientWidth !== measured));
  for (const element of [board, ...groups]) observer.observe(element);
  observers.set(board, observer);
}

export function foldSwitch(view: BoardView): string {
  const folded = view === "folded";
  return `<div class="fold-switch ${folded ? "is-folded" : ""}" role="group" aria-label="${t("Task board view")}"><span class="fold-thumb" aria-hidden="true"></span><button type="button" data-board-view="expanded" aria-pressed="${!folded}" title="${t("Show every task")}">${icons.expand}<span>${t("Expand")}</span></button><button type="button" data-board-view="folded" aria-pressed="${folded}" title="${t("Fold each group into a summary")}">${icons.fold}<span>${t("Fold")}</span></button></div>`;
}

export function layoutSwitch(layout: BoardLayout): string {
  const spread = layout === "spread";
  return `<div class="layout-toggle ${spread ? "is-spread" : ""}" role="group" aria-label="${t("Task board layout")}"><span class="fold-thumb" aria-hidden="true"></span><button type="button" data-board-layout="compact" aria-pressed="${!spread}" title="${t("Compact · groups packed in rows, those with more important work first")}">${icons.grid}<span>${t("Compact")}</span></button><button type="button" data-board-layout="spread" aria-pressed="${spread}" title="${t("Spread · groups placed by workload, the heaviest in the middle and lighter ones farther out")}">${icons.orbit}<span>${t("Spread")}</span></button></div>`;
}
