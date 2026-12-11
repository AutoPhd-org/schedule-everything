// Tests for dragging tasks and subtasks: what is dragged, as the subtask it would become, and the move request.
import { describe, expect, it } from "vitest";
import { asStep, depthOf, movePayload } from "./moves";
import type { TaskItem } from "./types";

const task = (extra: Partial<TaskItem> = {}): TaskItem =>
  ({description: "Write thesis", priority: 8, type: "1", typeName: "", alarmFrom: null, procrastinated: false, procrastinateDays: null, ...extra});

describe("moves", () => {
  it("measures how deep subtasks go", () => {
    expect(depthOf(undefined)).toBe(0);
    expect(depthOf([{text: "A", done: false}, {text: "B", done: false}])).toBe(1);
    expect(depthOf([{text: "A", done: false}, {text: "B", done: false, subtasks: [{text: "C", done: false, subtasks: [{text: "D", done: false}]}]}])).toBe(3);
  });

  it("turns a task into the subtask it would become, done only if finished", () => {
    expect(asStep(task({progress: 60}), [])).toEqual({text: "Write thesis", done: false});
    expect(asStep(task({progress: 100}), [])).toEqual({text: "Write thesis", done: true});
    const steps = [{text: "Outline", done: true}, {text: "Draft", done: true, subtasks: [{text: "Intro", done: true}]}];
    expect(asStep(task({subtasks: steps}), [])).toEqual({text: "Write thesis", done: true, subtasks: steps});
    expect(asStep(task({subtasks: steps}), [1, 0])).toEqual({text: "Intro", done: true});
    expect(asStep(task({subtasks: steps}), [2])).toBeUndefined();
  });

  it("asks the server for a move to a type, or into a task, at the end or at a place in a list", () => {
    expect(movePayload({task: "Write thesis", path: []}, {type: "2"})).toEqual({description: "Write thesis", type: "2"});
    expect(movePayload({task: "Write thesis", path: [1, 0]}, {task: "Read paper", under: []})).toEqual({description: "Write thesis", path: [1, 0], into: "Read paper", under: []});
    expect(movePayload({task: "Write thesis", path: [2]}, {task: "Write thesis", under: [], at: 0})).toEqual({description: "Write thesis", path: [2], into: "Write thesis", under: [], at: 0});
  });
});
