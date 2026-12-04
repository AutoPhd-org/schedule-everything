// Picking a finish-by time by rolling two wheels: one of days, one of hours (on the hour). The calendar field
// stays under them, so the time can still be typed or picked on the mini calendar, minutes and all; it holds
// the value the form sends, and the wheels follow it. A wheel scrolls like any list and snaps to the row in the
// middle band; a mouse wheel's notch moves it one row. A click on a row, the arrow keys, Page Up/Down, and
// Home/End move it too.
import { locale, t } from "./i18n";
import { addDays, e, formatDate, isoDay } from "./ui";
import { reducedMotion } from "./effects";

/** A row's height in pixels; `--roller-item` in styles.css must match. */
export const ROLLER_ITEM = 32;
/** How far ahead the day wheel reaches from today. */
const DAYS_AHEAD = 60;
const HOURS = Array.from({length: 24}, (_, hour) => hour);

type Wheel = "day" | "hour";
type Options = {name: string; value: string; disabled?: boolean; required?: boolean; label?: string; now?: number};

/** The days the wheel offers: today through two months ahead, stretched to take in the day of `due`. */
function daysAround(due: string, now: number): string[] {
  const today = isoDay(new Date(now));
  const day = /^\d{4}-\d{2}-\d{2}/.test(due) ? due.slice(0, 10) : today;
  const first = day < today ? day : today;
  const ahead = addDays(today, DAYS_AHEAD);
  const last = day > ahead ? day : ahead;
  const days: string[] = [];
  for (let at = first; at <= last; at = addDays(at, 1)) days.push(at);
  return days;
}
function dayLabel(day: string, now: number): string {
  const today = isoDay(new Date(now));
  if (day === today) return t("Today");
  if (day === addDays(today, 1)) return t("Tomorrow");
  if (day === addDays(today, -1)) return t("Yesterday");
  return formatDate(day, {weekday: "short", month: "short", day: "numeric"});
}
const hourFormats = new Map<string, Intl.DateTimeFormat>();
function hourLabel(hour: number): string {
  const key = locale();
  if (!hourFormats.has(key)) hourFormats.set(key, new Intl.DateTimeFormat(key, {hour: "numeric", minute: "2-digit"}));
  return hourFormats.get(key)!.format(new Date(2000, 0, 1, hour));
}
/** The hour of a `YYYY-MM-DDTHH:MM` value; 11 pm without one. */
const hourOf = (value: string) => { const hour = /T(\d{2})/.exec(value)?.[1]; return hour === undefined ? 23 : Number(hour); };
const rows = (wheel: Wheel, values: string[], labels: string[], selected: number) => values.map((value, i) =>
  `<div class="roller-item" role="option" data-${wheel}="${e(value)}" aria-selected="${i === selected}">${e(labels[i])}</div>`).join("");

/** The picker for a finish-by time: the two wheels, and under them the calendar field named `name`. */
export function duePicker({name, value, disabled = false, required = false, label = t("Finish by"), now = Date.now()}: Options): string {
  const days = daysAround(value, now);
  const day = Math.max(0, days.indexOf(value.slice(0, 10)));
  const hour = hourOf(value);
  const off = disabled ? `tabindex="-1" aria-disabled="true"` : `tabindex="0"`;
  return `<div class="due-picker" data-due-picker>
      <div class="due-rollers">
        <div class="roller roller-day" data-roller="day" role="listbox" aria-label="${e(t("Day"))}" ${off}><div class="roller-track">${rows("day", days, days.map(d => dayLabel(d, now)), day)}</div></div>
        <div class="roller roller-hour" data-roller="hour" role="listbox" aria-label="${e(t("Hour"))}" ${off}><div class="roller-track">${rows("hour", HOURS.map(String), HOURS.map(hourLabel), hour)}</div></div>
      </div>
      <input type="datetime-local" class="due-exact" name="${e(name)}" value="${e(value)}" aria-label="${e(label)}" title="${e(t("Type a time, or pick one on the calendar"))}" ${disabled ? "disabled" : ""} ${required && !disabled ? "required" : ""}>
    </div>`;
}

export type DuePickerControl = {
  /** Bring the wheels in line with the calendar field (its value, and whether it is disabled). */
  sync(): void;
};

/** Make a picker drawn by `duePicker` work. Turning a wheel writes the field and sends `input` and `change`
 *  from it, so forms listen to the field alone. */
export function bindDuePicker(picker: HTMLElement): DuePickerControl {
  const input = picker.querySelector<HTMLInputElement>("input.due-exact")!;
  const wheels = {day: picker.querySelector<HTMLElement>('[data-roller="day"]')!, hour: picker.querySelector<HTMLElement>('[data-roller="hour"]')!};
  const items = (wheel: Wheel) => [...wheels[wheel].querySelectorAll<HTMLElement>(".roller-item")];
  const selected = (wheel: Wheel) => Math.max(0, items(wheel).findIndex(item => item.getAttribute("aria-selected") === "true"));
  let writing = false;

  const scrollTo = (wheel: Wheel, index: number, smooth: boolean) => {
    const roller = wheels[wheel];
    const top = index * ROLLER_ITEM;
    if (typeof roller.scrollTo === "function") roller.scrollTo({top, behavior: smooth && !reducedMotion() ? "smooth" : "auto"});
    else roller.scrollTop = top;
  };
  const mark = (wheel: Wheel, index: number) => {
    items(wheel).forEach((item, i) => item.setAttribute("aria-selected", String(i === index)));
  };
  /** The field's value from the wheels: a new hour comes on the hour; a new day keeps the time of day. */
  const write = (wheel: Wheel) => {
    const day = items("day")[selected("day")]?.dataset.day;
    if (!day) return;
    const hour = String(selected("hour")).padStart(2, "0");
    const time = wheel === "day" && /T\d{2}:\d{2}/.test(input.value) ? input.value.slice(11, 16) : `${hour}:00`;
    const value = `${day}T${time}`;
    if (value === input.value) return;
    input.value = value;
    writing = true;
    input.dispatchEvent(new Event("input", {bubbles: true}));
    input.dispatchEvent(new Event("change", {bubbles: true}));
    writing = false;
  };
  const choose = (wheel: Wheel, index: number, scroll: boolean) => {
    if (input.disabled) return;
    const last = items(wheel).length - 1;
    const at = Math.max(0, Math.min(last, index));
    mark(wheel, at);
    if (scroll) scrollTo(wheel, at, true);
    write(wheel);
  };

  for (const wheel of ["day", "hour"] as const) {
    const roller = wheels[wheel];
    // Where a scroll comes to rest picks the row in the band; a click or a key picks a row and rolls to it.
    let resting = 0;
    const settle = () => {
      window.clearTimeout(resting);
      if (input.disabled || !roller.clientHeight) return;
      const index = Math.round(roller.scrollTop / ROLLER_ITEM);
      if (index !== selected(wheel)) choose(wheel, index, false);
      if (Math.abs(roller.scrollTop - index * ROLLER_ITEM) > 1) scrollTo(wheel, index, true);
    };
    roller.addEventListener("scroll", () => { window.clearTimeout(resting); resting = window.setTimeout(settle, 140); }, {passive: true});
    // A mouse wheel's notch (about 100 pixels, or 3 lines) moves one row; a trackpad's small steps scroll the
    // wheel as they come.
    roller.addEventListener("wheel", event => {
      if (input.disabled || !event.deltaY || (event.deltaMode === 0 && Math.abs(event.deltaY) < 50)) return;
      event.preventDefault();
      const size = Math.abs(event.deltaY);
      const notches = Math.max(1, Math.round(event.deltaMode === 0 ? size / 100 : event.deltaMode === 1 ? size / 3 : size));
      choose(wheel, selected(wheel) + Math.sign(event.deltaY) * notches, true);
    }, {passive: false});
    roller.addEventListener("scrollend", settle);
    roller.addEventListener("click", event => {
      const item = (event.target as HTMLElement).closest<HTMLElement>(".roller-item");
      if (item) choose(wheel, items(wheel).indexOf(item), true);
    });
    roller.addEventListener("keydown", event => {
      const page = wheel === "day" ? 7 : 6;
      const moves: Record<string, (index: number) => number> = {
        ArrowDown: i => i + 1, ArrowUp: i => i - 1, PageDown: i => i + page, PageUp: i => i - page,
        Home: () => 0, End: () => items(wheel).length - 1
      };
      const move = moves[event.key];
      if (!move) return;
      event.preventDefault();
      choose(wheel, move(selected(wheel)), true);
    });
  }

  /** Redraw the day wheel's rows when the field's day lies outside them. */
  const fitDays = (value: string) => {
    const day = value.slice(0, 10);
    if (items("day").some(item => item.dataset.day === day)) return;
    const now = Date.now();
    const days = daysAround(value, now);
    wheels.day.querySelector(".roller-track")!.innerHTML = rows("day", days, days.map(d => dayLabel(d, now)), days.indexOf(day));
  };
  const sync = () => {
    for (const roller of Object.values(wheels)) {
      roller.tabIndex = input.disabled ? -1 : 0;
      roller.setAttribute("aria-disabled", String(input.disabled));
    }
    const value = input.value;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}/.test(value)) {
      fitDays(value);
      mark("day", Math.max(0, items("day").findIndex(item => item.dataset.day === value.slice(0, 10))));
      mark("hour", hourOf(value));
    }
    scrollTo("day", selected("day"), false);
    scrollTo("hour", selected("hour"), false);
  };
  input.addEventListener("input", () => { if (!writing) sync(); });
  input.addEventListener("change", () => { if (!writing) sync(); });
  // A picker drawn while hidden (a closed timed field, a dialog not open yet) has nothing to scroll; once it
  // has a size, roll the wheels to the chosen rows.
  if (typeof ResizeObserver === "function") {
    let height = 0;
    new ResizeObserver(() => {
      const now = wheels.day.clientHeight;
      if (now && !height) sync();
      height = now;
    }).observe(wheels.day);
  }
  sync();
  return {sync};
}
