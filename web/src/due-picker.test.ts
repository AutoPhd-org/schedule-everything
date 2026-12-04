// Tests for the finish-by picker: a wheel of days and a wheel of hours over the calendar field.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindDuePicker, duePicker, ROLLER_ITEM } from "./due-picker";

let root: HTMLElement;
let changes: string[];
const field = () => root.querySelector<HTMLInputElement>('input[name="due"]')!;
const wheel = (name: "day" | "hour") => root.querySelector<HTMLElement>(`[data-roller="${name}"]`)!;
const chosen = (name: "day" | "hour") => wheel(name).querySelector('[aria-selected="true"]')?.textContent;
const key = (name: "day" | "hour", key: string) => wheel(name).dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
function draw(value: string, options: {disabled?: boolean} = {}) {
  root.innerHTML = duePicker({name: "due", value, required: true, ...options});
  const control = bindDuePicker(root.querySelector<HTMLElement>("[data-due-picker]")!);
  field().addEventListener("change", () => changes.push(field().value));
  return control;
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = document.querySelector("#root")!;
  changes = [];
  vi.stubGlobal("matchMedia", vi.fn(() => ({matches: true, addEventListener: vi.fn()})));
  vi.useFakeTimers({toFake: ["Date"]});
  vi.setSystemTime(new Date(2026, 9, 5, 12, 0));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the finish-by wheels", () => {
  it("start on the field's day and hour, with the calendar field kept under them", () => {
    draw("2026-10-05T23:00");
    expect(chosen("day")).toBe("Today");
    expect(chosen("hour")).toBe("11:00 PM");
    expect(wheel("hour").querySelectorAll(".roller-item")).toHaveLength(24);
    // Today through two months ahead.
    expect(wheel("day").querySelectorAll(".roller-item")).toHaveLength(61);
    expect(field().type).toBe("datetime-local");
    expect(field().required).toBe(true);
    expect(field().getAttribute("aria-label")).toBe("Finish by");
  });

  it("roll with the keys and clicks: a new hour is on the hour, a new day keeps the time", () => {
    draw("2026-10-05T23:00");
    key("day", "ArrowDown");
    expect(field().value).toBe("2026-10-06T23:00");
    expect(chosen("day")).toBe("Tomorrow");
    wheel("hour").querySelector<HTMLElement>('[data-hour="17"]')!.click();
    expect(field().value).toBe("2026-10-06T17:00");
    key("hour", "PageUp");
    expect(field().value).toBe("2026-10-06T11:00");
    key("day", "Home");
    expect(field().value).toBe("2026-10-05T11:00");
    key("day", "ArrowUp");
    expect(field().value).toBe("2026-10-05T11:00");
    expect(changes).toEqual(["2026-10-06T23:00", "2026-10-06T17:00", "2026-10-06T11:00", "2026-10-05T11:00"]);
  });

  it("follow a time typed or picked on the calendar, minutes and all, and reach days past their range", () => {
    draw("2026-10-05T23:00");
    field().value = "2026-10-07T09:45";
    field().dispatchEvent(new Event("change"));
    expect(chosen("day")).toBe("Wed, Oct 7");
    expect(chosen("hour")).toBe("9:00 AM");
    key("day", "ArrowDown");
    expect(field().value).toBe("2026-10-08T09:45");
    key("hour", "ArrowDown");
    expect(field().value).toBe("2026-10-08T10:00");
    field().value = "2027-03-01T08:00";
    field().dispatchEvent(new Event("input"));
    expect(chosen("day")).toBe("Mon, Mar 1");
    // An overdue task's day comes before today on the wheel.
    draw("2026-10-01T18:00");
    expect(chosen("day")).toBe("Thu, Oct 1");
    expect(wheel("day").querySelector(".roller-item")?.textContent).toBe("Thu, Oct 1");
  });

  it("move one row per notch of a mouse wheel, and leave a trackpad's small steps to the scroll", () => {
    draw("2026-10-05T23:00");
    const notch = (name: "day" | "hour", deltaY: number, deltaMode = 0) => {
      const event = new WheelEvent("wheel", {deltaY, deltaMode, cancelable: true, bubbles: true});
      wheel(name).dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(notch("hour", -100)).toBe(true);
    expect(field().value).toBe("2026-10-05T22:00");
    expect(notch("day", 3, 1)).toBe(true);
    expect(field().value).toBe("2026-10-06T22:00");
    expect(notch("hour", 4)).toBe(false);
    expect(field().value).toBe("2026-10-06T22:00");
    // Notches that come as one event each still count.
    expect(notch("hour", -200)).toBe(true);
    expect(field().value).toBe("2026-10-06T20:00");
  });

  it("pick the row a scroll comes to rest on", () => {
    draw("2026-10-05T23:00");
    const hour = wheel("hour");
    Object.defineProperty(hour, "clientHeight", {value: ROLLER_ITEM * 3});
    hour.scrollTop = 0;
    Object.defineProperty(hour, "scrollTop", {value: ROLLER_ITEM * 8 + 3, writable: true});
    hour.dispatchEvent(new Event("scrollend"));
    expect(field().value).toBe("2026-10-05T08:00");
    expect(chosen("hour")).toBe("8:00 AM");
  });

  it("stay put while the field is off, and come back with it", () => {
    const control = draw("2026-10-05T23:00", {disabled: true});
    expect(wheel("day").tabIndex).toBe(-1);
    key("day", "ArrowDown");
    expect(field().value).toBe("2026-10-05T23:00");
    field().disabled = false;
    control.sync();
    expect(wheel("day").tabIndex).toBe(0);
    expect(wheel("day").getAttribute("aria-disabled")).toBe("false");
    key("day", "ArrowDown");
    expect(field().value).toBe("2026-10-06T23:00");
  });
});
