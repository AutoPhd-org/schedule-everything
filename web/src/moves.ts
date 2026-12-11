// Dragging a task or a subtask on the board, by the grip on its card or row. Dropped on a group (or on a type on
// the shelf), it is a task of that type: a task moves there, and a subtask becomes a task of its own. Dropped on a
// task, it becomes that task's last subtask; dropped on a subtask, its last smaller step, or, near the subtask's top
// or bottom edge, the subtask right before or after it, so subtasks can be put in another order. A task that goes
// under another takes its subtasks along as smaller steps.
// The server makes the move (task_move) and can undo it; this checks, while the drag is under way, whether a place
// can take what is dragged, and says what a drop there would do, or why it can't go there.
// Everything here is pure.
import { t } from "./i18n";
import { countSteps, DEPTH_LIMIT, stepAt, SUBTASK_LIMIT, type StepPath } from "./subtasks";
import { progressOf } from "./timers";
import type { Snapshot, Subtask, TaskItem } from "./types";

/** What is dragged: a task (by description), or with a `path`, one of its subtasks. */
export type DragItem = {task: string; path: StepPath};
/** Where it is dropped: a type, or a task's own list of subtasks (an empty `under`) or a subtask's smaller steps,
 *  at the end, or `at` a place in that list. `beside` says the place was picked at the edge of a subtask in that
 *  list: right before the one at `at`, or right after the one before it. */
export type DropPlace = {type: string} | {task: string; under: StepPath; at?: number; beside?: "before" | "after"};
/** Whether a place takes the dragged item, and what to say over it: what a drop does, or why it can't go there
 *  (null when there is nothing worth saying, such as over the item itself). */
export type DropVerdict = {ok: true; label: string} | {ok: false; reason: string | null};

/** The longest wording a subtask can have, as the server counts it. */
const TEXT_LIMIT = 200;

const yes = (label: string): DropVerdict => ({ok: true, label});
const no = (reason: string | null = null): DropVerdict => ({ok: false, reason});
const startsWith = (path: readonly number[], start: readonly number[]) => start.every((step, i) => path[i] === step);
const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && startsWith(a, b);

/** How many levels a list of subtasks takes up: 0 for none, 1 for a flat checklist. */
export const depthOf = (steps: readonly Subtask[] | null | undefined): number =>
  Math.max(0, ...(steps ?? []).map(step => 1 + depthOf(step.subtasks)));

/** The dragged item as the subtask it would become: a task brings its subtasks along, and is done if finished. */
export function asStep(task: TaskItem, path: StepPath): Subtask | undefined {
  if (path.length) return stepAt(task.subtasks, path);
  const steps = task.subtasks ?? [];
  return steps.length ? {text: task.description, done: steps.every(step => step.done), subtasks: steps} : {text: task.description, done: progressOf(task) === 100};
}

/** Whether `place` takes `item`, and what a drop there would do. */
export function dropVerdict(s: Snapshot, item: DragItem, place: DropPlace): DropVerdict {
  const source = s.tasks.find(task => task.description === item.task);
  const moving = source && asStep(source, item.path);
  if (!source || !moving) return no();
  if ("type" in place) {
    // Only a configured type takes tasks; a group kept for tasks of a type since deleted does not.
    const name = s.taskTypes[place.type];
    if (name === undefined) return no();
    if (!item.path.length) return source.type === place.type ? no() : yes(t("Move to {type}", {type: name}));
    if (s.tasks.some(task => task.description === moving.text)) return no(t("“{task}” is already a task", {task: moving.text}));
    return yes(t("Make it a task in {type}", {type: name}));
  }
  const target = s.tasks.find(task => task.description === place.task);
  if (!target) return no();
  const within = target === source;
  // Not onto itself or into its own smaller steps; in its own list, only to another place in it.
  if (within && (!item.path.length || startsWith(place.under, item.path))) return no();
  const index = item.path[item.path.length - 1];
  if (within && same(place.under, item.path.slice(0, -1)) && (place.at === undefined || place.at === index || place.at === index + 1)) return no();
  const under = place.under.length ? stepAt(target.subtasks, place.under) : null;
  if (under === undefined) return no();
  if (place.under.length + 1 + depthOf(moving.subtasks) > DEPTH_LIMIT) return no(t("Too deep: subtasks go {max} levels down", {max: DEPTH_LIMIT}));
  if (!within && countSteps(target.subtasks) + 1 + countSteps(moving.subtasks) > SUBTASK_LIMIT) return no(t("A task can have at most {max} subtasks.", {max: SUBTASK_LIMIT}));
  if ([...moving.text].length > TEXT_LIMIT) return no(t("Too long for a subtask"));
  const beside = neighbor(target, place);
  if (beside) return yes(beside.after ? t("Put it after “{subtask}”", {subtask: beside.text}) : t("Put it before “{subtask}”", {subtask: beside.text}));
  if (place.at === 0 && under) return yes(t("Make it the first smaller step of “{subtask}”", {subtask: under.text}));
  return yes(under ? t("Make it a smaller step of “{subtask}”", {subtask: under.text}) : t("Make it a subtask of “{task}”", {task: target.description}));
}

/** The subtask a place in a list was picked beside: the one it goes after, or before. None for a place picked
 *  otherwise, such as first among a subtask's smaller steps, picked below the subtask itself. */
function neighbor(target: TaskItem | undefined, place: DropPlace): {text: string; after: boolean} | null {
  if ("type" in place || place.at === undefined || !place.beside) return null;
  const list = place.under.length ? stepAt(target?.subtasks, place.under)?.subtasks ?? [] : target?.subtasks ?? [];
  const step = list[place.beside === "after" ? place.at - 1 : place.at];
  return step ? {text: step.text, after: place.beside === "after"} : null;
}

/** The `task_move` request for a drop. */
export function movePayload(item: DragItem, place: DropPlace): Record<string, unknown> {
  return {description: item.task, ...(item.path.length ? {path: item.path} : {}), ...("type" in place ? {type: place.type} : {into: place.task, under: place.under, ...(place.at === undefined ? {} : {at: place.at})})};
}

/** What the notice says once the move is made: `moved` is the dragged item's wording, `typeName` names a type. */
export function moveNotice(s: Snapshot, item: DragItem, place: DropPlace, moved: string, typeName: (id: string) => string): string {
  if ("type" in place) return item.path.length ? t("“{subtask}” is now a task in {type}.", {subtask: moved, type: typeName(place.type)}) : t("Moved “{task}” to {type}.", {task: moved, type: typeName(place.type)});
  const target = s.tasks.find(task => task.description === place.task);
  const beside = neighbor(target, place);
  if (beside) return beside.after ? t("Moved “{item}” after “{other}”.", {item: moved, other: beside.text}) : t("Moved “{item}” before “{other}”.", {item: moved, other: beside.text});
  const into = place.under.length ? stepAt(target?.subtasks, place.under)?.text : undefined;
  if (into !== undefined && place.at === 0) return t("“{item}” is now the first smaller step of “{target}”.", {item: moved, target: into});
  return t("“{item}” is now a subtask of “{target}”.", {item: moved, target: into ?? place.task});
}
