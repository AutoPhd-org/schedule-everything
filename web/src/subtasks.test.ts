// Tests for nested subtasks: paths, counting the smallest steps, and changes at any level.
import { describe, expect, it } from "vitest";
import { addUnder, countSteps, findStep, insertAt, nextStep, parsePath, pathKey, removeAt, renameAt, setDone, settle, stepAt, stepCounts } from "./subtasks";
import type { Subtask } from "./types";

const thesis = (): Subtask[] => [
  {text: "Intro", done: true},
  {text: "Methods", done: false, subtasks: [
    {text: "Data", done: true},
    {text: "Analysis", done: false, subtasks: [{text: "Stats", done: false}, {text: "Plots", done: true}]}
  ]},
  {text: "Proofread", done: false}
];

describe("paths", () => {
  it("are written as dotted places and read back", () => {
    expect(pathKey([1, 0, 2])).toBe("1.0.2");
    expect(parsePath("1.0.2")).toEqual([1, 0, 2]);
    expect(parsePath("3")).toEqual([3]);
    for (const bad of ["", undefined, null, "1..2", "a", "-1", "1."]) expect(parsePath(bad)).toBeNull();
  });

  it("find a step at any level", () => {
    expect(stepAt(thesis(), [1, 1, 0])?.text).toBe("Stats");
    expect(stepAt(thesis(), [1, 5])).toBeUndefined();
    expect(stepAt(thesis(), [0, 0])).toBeUndefined();
  });
});

describe("counting", () => {
  it("counts the smallest steps, so a broken-down step counts through its parts", () => {
    expect(stepCounts(thesis())).toEqual({done: 3, total: 5});
    expect(stepCounts([])).toEqual({done: 0, total: 0});
    expect(stepCounts(undefined)).toEqual({done: 0, total: 0});
    expect(countSteps(thesis())).toBe(7);
  });

  it("settles each broken-down step to done exactly when all its smaller steps are", () => {
    const steps: Subtask[] = [{text: "A", done: true, subtasks: [{text: "a", done: false}]}, {text: "B", done: false, subtasks: [{text: "b", done: true, subtasks: []}]}];
    expect(settle(steps)).toEqual([{text: "A", done: false, subtasks: [{text: "a", done: false}]}, {text: "B", done: true, subtasks: [{text: "b", done: true}]}]);
    // The steps it was given stay as they were.
    expect(steps[0].done).toBe(true);
  });
});

describe("changes", () => {
  it("check a step off with everything in it, and settle the steps above", () => {
    const all = setDone(thesis(), [1], true);
    // Everything in Methods; Proofread stays as it was.
    expect(stepCounts(all)).toEqual({done: 4, total: 5});
    expect(stepAt(all, [1, 1])?.done).toBe(true);
    const one = setDone(thesis(), [1, 1, 0], true);
    expect(stepAt(one, [1, 1])?.done).toBe(true);
    expect(stepAt(one, [1])?.done).toBe(true);
    expect(stepAt(setDone(one, [1, 0], false), [1])?.done).toBe(false);
  });

  it("rename, remove, and put back steps at any level", () => {
    expect(stepAt(renameAt(thesis(), [1, 1, 1], "Figures"), [1, 1, 1])?.text).toBe("Figures");
    const removed = removeAt(thesis(), [1, 1, 0]);
    expect(stepAt(removed, [1, 1])).toEqual({text: "Analysis", done: true, subtasks: [{text: "Plots", done: true}]});
    expect(insertAt(removed, [1, 1, 0], {text: "Stats", done: false})).toEqual(thesis());
    const without = removeAt(thesis(), [1]);
    expect(without.map(step => step.text)).toEqual(["Intro", "Proofread"]);
    expect(insertAt(without, [1], thesis()[1])).toEqual(thesis());
    // When the step it went under is gone too, it comes back at the end of the task's own list.
    expect(insertAt(without, [1, 1, 0], {text: "Stats", done: false}).map(step => step.text)).toEqual(["Intro", "Proofread", "Stats"]);
    // A path that leads nowhere changes nothing.
    expect(removeAt(thesis(), [4, 2])).toEqual(thesis());
  });

  it("add smaller steps under a step, which is then no longer done until they are", () => {
    const added = addUnder(thesis(), [0], {text: "Hook", done: false});
    expect(stepAt(added, [0])).toEqual({text: "Intro", done: false, subtasks: [{text: "Hook", done: false}]});
    expect(addUnder(thesis(), [], {text: "Submit", done: false}).map(step => step.text)).toEqual(["Intro", "Methods", "Proofread", "Submit"]);
  });
});

describe("finding steps again", () => {
  it("offers the next smallest step not done, with the steps it is part of", () => {
    expect(nextStep(thesis())).toEqual({path: [1, 1, 0], step: {text: "Stats", done: false}, trail: ["Methods", "Analysis"]});
    expect(nextStep(setDone(thesis(), [1], true))).toEqual({path: [2], step: {text: "Proofread", done: false}, trail: []});
    expect(nextStep(setDone(setDone(thesis(), [1], true), [2], true))).toBeNull();
  });

  it("follows a step by its text when it moved, and gives up once it is gone", () => {
    expect(findStep(thesis(), {path: [1, 1], text: "Analysis"})).toEqual([1, 1]);
    expect(findStep(removeAt(thesis(), [0]), {path: [1, 1], text: "Analysis"})).toEqual([0, 1]);
    expect(findStep(thesis(), {path: [0], text: "Gone"})).toBeNull();
  });
});
