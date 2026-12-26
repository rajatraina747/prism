/** What stands in for a picture that isn't there: whatever tells this one from
 * the next first — its episode, its season, its year, or the kind of file it
 * is (`file`, or null when it isn't one). Null when the name says none. */
export function coverText(title: string, file?: string | null): string | null {
  // Release names use dots and spaces alike, so a word ends at anything that
  // isn't a letter or a digit (1080p and x264 are words of their own).
  const find = (what: string) => new RegExp(`(?:^|[^a-z0-9])(?:${what})(?![a-z0-9])`, 'i').exec(title);
  const two = (n: string) => n.replace(/\D/g, '').padStart(2, '0');

  const episode = find('s(\\d{1,2})[ .]?e(\\d{1,3})');
  if (episode) return `S${two(episode[1])}E${two(episode[2])}`;
  const numbered = find('(\\d{4}x\\d{1,3}|\\d{1,2}x\\d{2})');
  if (numbered) return numbered[1].toLowerCase();
  const season = find('(?:s|seasons?[ .]+)(\\d{1,2})(?:[ .]*[-–][ .]*(s?\\d{1,2}))?');
  if (season) return season[2] ? `S${two(season[1])}–S${two(season[2])}` : `S${two(season[1])}`;
  const year = find('((?:19[2-9]|20[0-4])\\d)');
  if (year) return year[1];
  const kind = file !== null && /\.([a-z][a-z0-9]{1,3})$/i.exec(file ?? title);
  return kind ? kind[1].toUpperCase() : null;
}

/** For someone rather than something: the first letters of the first two
 * words. Null when there are none. */
export function initials(name: string): string | null {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.slice(0, 2).map(word => [...word][0]).join('').toUpperCase() || null;
}
