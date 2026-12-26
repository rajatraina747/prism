/** The addresses in a list of trackers. They're published one to a line, and an
 * address has no spaces in it, so anything between them will do. Rust reads the
 * list the same way (`split_trackers`). */
export const trackerList = (text: string) => text.split(/[\s,]+/).filter(Boolean);
