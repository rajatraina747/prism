import React from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FolderOpen, Play } from 'lucide-react';
import { Controls, Cover, Facts, IconButton, ListRow } from '@/components/common/list';
import { Button } from '@/components/ui/button';
import { useMissing } from '@/hooks/use-missing';
import { useService } from '@/services/ServiceProvider';
import { formatBytes } from '@/services';
import { errorText } from '@/services/errors';
import { isMediaFile } from '@/stores/convert';
import { delivered } from '@/stores/library';
import type { HistoryItem, ListDensity } from '@/types/models';
import { formatDay } from '@/lib/datetime';
import { playInPrism } from '@/lib/play';
import { t } from '@/i18n';

/** The last few finished downloads, so a quiet Downloads page still shows
 * something and what just finished is one click from playing. */
export function RecentDownloads({ items, playerAvailable, density }: { items: HistoryItem[]; playerAvailable: boolean; density?: ListDensity }) {
  const service = useService();
  const navigate = useNavigate();
  const missing = useMissing(items);
  const open = (file: string) => service.openFile(file).catch(e => toast.error(errorText(e).message));
  return (
    <section aria-labelledby="recent-downloads" className="mt-8">
      <div data-moves="recent" className="mb-1 flex items-center justify-between">
        <h2 id="recent-downloads" className="text-sm font-semibold text-foreground">{t('queue.home.recentDownloads')}</h2>
        <Button onClick={() => navigate('/library')}>{t('queue.home.openLibrary')}</Button>
      </div>
      {items.map(item => {
        const gone = missing.has(item.id);
        const place = gone ? undefined : item.filePath ?? item.outputFolder;
        // A torrent of several files is a folder, which nothing can play.
        const file = place && (item.files?.length ?? 0) <= 1 && item.filePath && isMediaFile(item.filePath) ? item.filePath : undefined;
        const { title } = item.metadata;
        return (
          // The same two boxes as a row above, which this one was until now.
          <div key={item.id} data-moves={item.id}>
            <div className="-mx-2.5 rounded-md px-2.5 hover:bg-secondary/50">
              <ListRow
                density={density}
                picture={<Cover item={item} size={density} />}
                title={title}
                state={gone && <span className="text-muted-foreground" title={t('library.page.theFileHasBeenMoved')}>{t('library.tabs.missing')}</span>}
                facts={<Facts facts={[delivered(item)?.quality, formatBytes(item.fileSize), formatDay(item.completedAt)]} />}
                actions={place && (
                  <Controls>
                    {file && (
                      <IconButton
                        icon={Play}
                        label={t(playerAvailable ? 'queue.home.playInPrism' : 'queue.home.play')}
                        aria-label={t(playerAvailable ? 'details.playInPrismLabel' : 'queue.home.playLabel', { name: title })}
                        onClick={() => (playerAvailable ? playInPrism(file, title) : open(file))}
                      />
                    )}
                    <IconButton
                      icon={FolderOpen}
                      label={t('queue.home.showInFolder')}
                      aria-label={t('details.showLabel', { name: title })}
                      onClick={() => service.showInFolder(place).catch(() => toast.error(t('library.page.fileNotFound')))}
                    />
                  </Controls>
                )}
              />
            </div>
          </div>
        );
      })}
    </section>
  );
}
