import React from 'react';
import { toast } from 'sonner';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Fields, LinesBox } from '@/components/common/form';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { extractLinks } from '@/lib/add-links';
import { isDirectFileUrl } from '@/services';
import { useService } from '@/services/ServiceProvider';
import { errorText } from '@/services/errors';
import { useSettings } from '@/stores/AppProvider';
import { smartChoice } from '@/stores/smart-mode';
import type { BatchChoice } from '@/types/models';
import { mayBeVideo } from './add-items';
import { BatchOptions } from './BatchOptions';
import { MoreOptions, StartField } from './fields';
import { t } from '@/i18n';

export const MOD_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

interface AddSheetProps {
  onOpenChange: (open: boolean) => void;
  /** `choice` is set when it was asked: not for one link that asks by itself. */
  onAdd: (links: string[], choice?: BatchChoice) => void;
  onCreateTorrent: () => void;
}

/** The one place to add anything: video and playlist links, magnets, a
 * .torrent file, or a text file of links. Opened from the sidebar or with
 * ⌘N / ⌘L from any page; drops anywhere in the window take the same path. */
export function AddSheet({ open, ...props }: AddSheetProps & { open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-xl"><Sheet {...props} /></DialogContent>
    </Dialog>
  );
}

function Sheet({ onOpenChange, onAdd, onCreateTorrent }: AddSheetProps) {
  const service = useService();
  const { preferences } = useSettings();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [text, setText] = React.useState('');
  const [choice, setChoice] = React.useState<BatchChoice>(
    () => smartChoice(preferences) ?? { audioOnly: false, quality: preferences.defaultQuality ?? '1080p', audioQuality: preferences.audioQuality },
  );
  const links = extractLinks(text);
  const several = links.length > 1;
  // One file link has no window of its own that would ask, for its checksum
  // above all.
  const oneFile = links.length === 1 && isDirectFileUrl(links[0]);
  const options = { value: choice.options ?? {}, onChange: (options: BatchChoice['options']) => setChoice({ ...choice, options }) };

  const submit = (list: string[]) => {
    if (list.length === 0) return;
    onAdd(list, list.length > 1 || oneFile ? choice : undefined);
    onOpenChange(false);
  };

  const append = (more: string[]) => {
    if (more.length > 0) setText(text => [text.trim(), ...more].filter(Boolean).join('\n'));
  };

  const paste = async () => {
    const found = extractLinks(await service.readClipboard().catch(() => ''));
    if (found.length === 0) toast.error(t('add.noLinksOnClipboard'));
    append(found);
  };

  const readFile = async (file: File) => {
    try {
      if (/\.torrent$/i.test(file.name)) {
        append([await service.importTorrentFile(file.name, new Uint8Array(await file.arrayBuffer()))]);
        return;
      }
      const found = extractLinks(await file.text());
      if (found.length === 0) toast.error(t('add.noLinksInFile', { name: file.name }));
      append(found);
    } catch (e) {
      toast.error(errorText(e).message);
    }
  };

  const openTorrent = async () => {
    const path = await service.pickTorrentFile().catch(() => null);
    if (path) submit([path]);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('add.sheet.title')}</DialogTitle>
        <DialogDescription>{t('add.sheet.description')}</DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4">
        <div className="space-y-2">
          <LinesBox
            autoFocus
            value={text}
            onChange={setText}
            onKeyDown={e => {
              if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
              e.preventDefault();
              submit(links);
            }}
            aria-label={t('add.sheet.linksLabel')}
            placeholder={'https://www.youtube.com/watch?v=…\nmagnet:?xt=urn:btih:…'}
            // One link to a line, and as much of it as fits.
            wrap="off"
            rows={5}
            className="font-mono text-xs"
          />
          <div className="flex items-center gap-2">
            <Button onClick={() => void paste()}>{t('add.paste')}</Button>
            {!service.isDemo && <Button onClick={() => void openTorrent()}>{t('add.openTorrent')}</Button>}
            <Button onClick={() => fileRef.current?.click()}>{t(service.isDemo ? 'add.sheet.importFile' : 'add.sheet.importList')}</Button>
            <span className="ml-auto text-sm text-muted-foreground tabular-nums" aria-live="polite">
              {links.length > 0 && t('add.sheet.linkCount', { count: links.length })}
            </span>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.text,.csv,.list,.urls,.torrent"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void readFile(file);
            }}
          />
        </div>
        {several && links.some(mayBeVideo) ? <BatchOptions value={choice} onChange={setChoice} /> : (several || oneFile) && (
          <Fields>
            <StartField {...options} />
            <MoreOptions {...options} checksum={oneFile} />
          </Fields>
        )}
      </DialogBody>

      <DialogFooter>
        <Button className="mr-auto" onClick={() => { onOpenChange(false); onCreateTorrent(); }}>{t('share.open')}</Button>
        <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
        <DisabledReason reason={links.length === 0 ? t('add.pasteFirst') : null}>
          <Button variant="primary" disabled={links.length === 0} onClick={() => submit(links)} title={`${MOD_KEY}Enter`}>
            {several ? t('add.sheet.addMany', { count: links.length }) : t('add.sheet.add')}
          </Button>
        </DisabledReason>
      </DialogFooter>
    </>
  );
}
