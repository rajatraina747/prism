import React from 'react';
import { Film } from 'lucide-react';
import { BatchOptions } from '@/components/add/BatchOptions';
import { Thumb } from '@/components/common';
import { DisabledReason } from '@/components/common/DisabledReason';
import { TickList } from '@/components/common/pick';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDuration } from '@/services';
import type { BatchChoice, PlaylistEntry, PlaylistInfo } from '@/types/models';
import { t } from '@/i18n';

/** Lists up to this long open with every entry ticked. */
export const PRESELECT_LIMIT = 100;

interface ListProps {
  onClose: () => void;
  playlist: PlaylistInfo;
  onQueueSelected: (entries: PlaylistEntry[], choice: BatchChoice) => void;
  /** What it starts on. */
  defaultChoice?: BatchChoice;
}

/** Which videos of a playlist or a channel, and how to download them. */
export function PlaylistModal({ open, playlist, ...props }: Omit<ListProps, 'playlist'> & { open: boolean; playlist: PlaylistInfo | null }) {
  return (
    <Dialog open={open && !!playlist} onOpenChange={props.onClose}>
      <DialogContent className="max-w-xl">{playlist && <List playlist={playlist} {...props} />}</DialogContent>
    </Dialog>
  );
}

function List({ playlist: { title, entries }, onClose, onQueueSelected, defaultChoice = { audioOnly: false, quality: '1080p' } }: ListProps) {
  // A playlist is usually wanted whole; a channel's uploads (1,212 for
  // Blender) are not, and one click queued them all (Windows test run
  // 2026-09-26). Big lists start empty; "Select all" is still there.
  const [ticked, setTicked] = React.useState(() => new Set(entries.length <= PRESELECT_LIMIT ? entries.keys() : []));
  const [choice, setChoice] = React.useState(defaultChoice);
  const pictures = entries.some(e => e.thumbnail);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="line-clamp-3" title={title}>{title}</DialogTitle>
        <DialogDescription>{t('add.playlist.videos', { count: entries.length })}</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <TickList label={t('add.playlist.listLabel')} items={entries} ticked={ticked} onChange={setTicked} estimateSize={pictures ? 44 : 28}>
          {entry => (
            <>
              {pictures && <Thumb src={entry.thumbnail} className="aspect-video w-16" fallbackIcon={<Film className="size-4" strokeWidth={1.5} />} />}
              <span className="min-w-0 flex-1 truncate" title={entry.title}>{entry.title}</span>
              {entry.duration > 0 && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatDuration(entry.duration)}</span>}
            </>
          )}
        </TickList>
        <BatchOptions value={choice} onChange={setChoice} />
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <DisabledReason reason={ticked.size === 0 ? t('add.playlist.selectOne') : null}>
          <Button variant="primary" disabled={ticked.size === 0} onClick={() => onQueueSelected(entries.filter((_, i) => ticked.has(i)), choice)}>
            {t('add.playlist.add', { count: ticked.size })}
          </Button>
        </DisabledReason>
      </DialogFooter>
    </>
  );
}
