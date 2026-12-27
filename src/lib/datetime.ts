/** An RFC 3339 stamp as the value a `datetime-local` input wants: local time,
 * no zone, "YYYY-MM-DDTHH:mm". A stamp that won't parse shows as empty rather
 * than as an invalid date the input would silently discard. */
export function toLocalDateTimeInput(iso?: string): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number, digits = 2) => String(n).padStart(digits, '0');
  // Typing 2027 goes by way of the year 2, which is 0002 to the box.
  return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** A `datetime-local` value back to RFC 3339 (null when empty or invalid). */
export function fromLocalDateTimeInput(value: string): string | null {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The next hour on the clock, RFC 3339: somewhere to start when asking when. */
export function nextHour(now = new Date()): string {
  const at = new Date(now);
  at.setHours(at.getHours() + 1, 0, 0, 0);
  return at.toISOString();
}

// The one way Prism shows a date: medium ("Dec 23, 2026"), in the system's
// own order. A stamp that won't parse shows as a dash, not "Invalid Date".
function shown(at: Date, options: Intl.DateTimeFormatOptions): string {
  return Number.isNaN(at.getTime()) ? '—' : at.toLocaleString(undefined, options);
}

export const formatDate = (iso: string) => shown(new Date(iso), { dateStyle: 'medium' });
/** Where many stand together: "21 Dec", and the year only when it isn't this one. */
export function formatDay(iso: string, now = new Date()): string {
  const at = new Date(iso);
  return at.getFullYear() === now.getFullYear() ? shown(at, { day: 'numeric', month: 'short' }) : formatDate(iso);
}
/** A moment that's near: "05:00", and its day when that isn't today. */
export function formatSoon(iso: string, now = new Date()): string {
  const at = new Date(iso);
  return shown(at, at.toDateString() === now.toDateString()
    ? { timeStyle: 'short' }
    : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
export const formatDateTime = (iso: string) => shown(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

/** A stretch of time as one phrase: "3:15 – 3:30 PM", or with its day. */
export const formatTimeRange = (from: Date, to: Date, withDay = false) =>
  new Intl.DateTimeFormat(undefined, { ...(withDay && { weekday: 'short' }), hour: 'numeric', minute: '2-digit' }).formatRange(from, to);

/** A statistics bucket, "2026-11-24" or "2026-11". Those are local days;
 * `new Date` would read them as UTC and show the day before in the Americas. */
export function formatBucket(key: string): string {
  const [year, month, day] = key.split('-').map(Number);
  return day
    ? shown(new Date(year, month - 1, day), { dateStyle: 'medium' })
    : shown(new Date(year, month - 1, 1), { month: 'short', year: 'numeric' });
}
