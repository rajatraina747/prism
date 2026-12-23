/** An RFC 3339 stamp as the value a `datetime-local` input wants: local time,
 * no zone, "YYYY-MM-DDTHH:mm". A stamp that won't parse shows as empty rather
 * than as an invalid date the input would silently discard. */
export function toLocalDateTimeInput(iso?: string): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** A `datetime-local` value back to RFC 3339 (null when empty or invalid). */
export function fromLocalDateTimeInput(value: string): string | null {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}
