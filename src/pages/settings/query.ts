import { createContext } from 'react';

/** What the search box holds, and the tab being looked through. */
export const Looking = createContext({ query: '', tab: '' });

/** The heading a setting is under. Search looks at it too: "speed" finds what's
 * under "Speed limits". */
export const Heading = createContext('');

/** Whether every word of the query appears in one of the texts. */
export function matchesQuery(query: string, ...texts: (string | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = texts.filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every(word => hay.includes(word));
}
