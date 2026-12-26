// Service abstraction
export type { IPrismService, ProgressCallback, CompletionCallback, UpdateCheckResult } from './types';
export { ServiceProvider, useService } from './ServiceProvider';

// Utilities (pure functions — no service dependency)
export { generateId, formatBytes, formatDuration, formatSpeed, formatEta, sanitizeFilename, isSameFolder, formatReleaseNotes, isTorrentUrl, isDirectFileUrl, isFormatlessLookup, directFileName, torrentDisplayName, sourceKey, siteKey, shortUrl, mixVideoUrl } from './utils';

// Diagnostics singleton
export { diagnostics } from './diagnostics';
