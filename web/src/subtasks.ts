// Subtasks nest: any subtask can be broken into smaller steps, and those into smaller ones, up to DEPTH_LIMIT
// levels below the task. A subtask with smaller steps is done exactly when they all are, and a task's progress is
// the share of its smallest steps done, so a subtask that was broken down counts through its parts.
// A subtask is found by its path: its place in the task's list, then in each list of smaller steps below that.
// Everything here is pure: each change returns new lists and leaves the old ones as they were.
import type { Subtask } from "./types";

export type StepPath = number[];
/** The most subtasks a task can have, at every level together (the server's limit too). */
export const SUBTASK_LIMIT = 100;
/** How many levels deep subtasks go: a task's own subtasks are level 1. */
export const DEPTH_LIMIT = 5;

/** A path as it is written in the page (`data-step`), such as `0.2.1`. */
export const pathKey = (path: readonly number[]) => path.join(".");
/** A path written with pathKey; null when it is not one. */
export function parsePath(key: string | null | undefined): StepPath | null {
  if (!key || !/^\d+(\.\d+)*$/.test(key)) return null;
  return key.split(".").map(Number);
}

/** A copy of the steps, as deep as they go, with each broken-down step done exactly when all its smaller steps
 *  are, and no empty lists of smaller steps. */
export function settle(steps: readonly Subtask[]): Subtask[] {
  return steps.map(step => {
    const parts = step.subtasks?.length ? settle(step.subtasks) : [];
    return parts.length ? {text: step.text, done: parts.every(part => part.done), subtasks: parts} : {text: step.text, done: step.done};
  });
}

/** How many of the smallest steps (those not broken down) are done, and how many there are. */
export function stepCounts(steps: readonly Subtask[] | null | undefined): {done: number; total: number} {
  let done = 0;
  let total = 0;
  for (const step of steps ?? []) {
    if (step.subtasks?.length) {
      const inner = stepCounts(step.subtasks);
      done += inner.done;
      total += inner.total;
    } else {
      total += 1;
      if (step.done) done += 1;
    }
  }
  return {done, total};
}

/** Every subtask, at any level. */
export const countSteps = (steps: readonly Subtask[] | null | undefined): number =>
  (steps ?? []).reduce((sum, step) => sum + 1 + countSteps(step.subtasks), 0);

export function stepAt(steps: readonly Subtask[] | null | undefined, path: readonly number[]): Subtask | undefined {
  let list = steps ?? [];
  let step: Subtask | undefined;
  for (const i of path) {
    step = list[i];
    if (!step) return undefined;
    list = step.subtasks ?? [];
  }
  return step;
}

/** The steps with the one at `path` replaced by what `change` makes of it, or taken out when that is null. */
function updateAt(steps: readonly Subtask[], path: readonly number[], change: (step: Subtask) => Subtask | null): Subtask[] {
  const [i, ...rest] = path;
  if (i === undefined || !steps[i]) return settle(steps);
  const next = rest.length ? {...steps[i], subtasks: updateAt(steps[i].subtasks ?? [], rest, change)} : change(steps[i]);
  return settle(next ? [...steps.slice(0, i), next, ...steps.slice(i + 1)] : [...steps.slice(0, i), ...steps.slice(i + 1)]);
}

/** A step and every smaller step in it, all checked or all unchecked. */
const markAll = (step: Subtask, done: boolean): Subtask =>
  step.subtasks?.length ? {text: step.text, done, subtasks: step.subtasks.map(part => markAll(part, done))} : {text: step.text, done};

/** Check a step off, or uncheck it; a broken-down step takes all its smaller steps with it. */
export const setDone = (steps: readonly Subtask[], path: readonly number[], done: boolean) => updateAt(steps, path, step => markAll(step, done));
export const renameAt = (steps: readonly Subtask[], path: readonly number[], text: string) => updateAt(steps, path, step => ({...step, text}));
/** Take a step out, with every smaller step in it. */
export const removeAt = (steps: readonly Subtask[], path: readonly number[]) => updateAt(steps, path, () => null);

/** Put a step in at `path`, moving the steps from there on down one. When the step above it is gone, it goes back
 *  at the end of the task's own list. */
export function insertAt(steps: readonly Subtask[], path: readonly number[], step: Subtask): Subtask[] {
  const parent = path.slice(0, -1);
  const at = path[path.length - 1] ?? steps.length;
  const into = (list: readonly Subtask[]) => { const i = Math.min(at, list.length); return [...list.slice(0, i), step, ...list.slice(i)]; };
  if (!parent.length) return settle(into(steps));
  if (!stepAt(steps, parent)) return settle([...steps, step]);
  return updateAt(steps, parent, above => ({...above, subtasks: into(above.subtasks ?? [])}));
}

/** Add a step at the end of the smaller steps of the one at `parent`; an empty path is the task's own list. */
export function addUnder(steps: readonly Subtask[], parent: readonly number[], step: Subtask): Subtask[] {
  const list = parent.length ? stepAt(steps, parent)?.subtasks ?? [] : steps;
  return insertAt(steps, [...parent, list.length], step);
}

/** The first smallest step not done yet, in reading order, with the steps it is part of (outermost first). */
export function nextStep(steps: readonly Subtask[] | null | undefined, base: StepPath = [], trail: string[] = []): {path: StepPath; step: Subtask; trail: string[]} | null {
  for (const [i, step] of (steps ?? []).entries()) {
    const path = [...base, i];
    if (step.subtasks?.length) {
      const inner = nextStep(step.subtasks, path, [...trail, step.text]);
      if (inner) return inner;
    } else if (!step.done) {
      return {path, step, trail};
    }
  }
  return null;
}

/** Where a step is now: at `was.path` if its text is still there, else the first step with that text, at any
 *  level; null once it is gone. Used for a step being reworded or added to while others change. */
export function findStep(steps: readonly Subtask[] | null | undefined, was: {path: readonly number[]; text: string}): StepPath | null {
  if (stepAt(steps, was.path)?.text === was.text) return [...was.path];
  const search = (list: readonly Subtask[], base: StepPath): StepPath | null => {
    for (const [i, step] of list.entries()) {
      if (step.text === was.text) return [...base, i];
      const inner = search(step.subtasks ?? [], [...base, i]);
      if (inner) return inner;
    }
    return null;
  };
  return search(steps ?? [], []);
}
