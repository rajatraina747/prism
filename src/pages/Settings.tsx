import React from 'react';
import { Search } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { EmptyState } from '@/components/common';
import { pointOut } from '@/components/common/motion';
import { PageHeader, SearchField } from '@/components/common/page';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useFindShortcut } from '@/hooks/use-find-shortcut';
import { useEngineStatus } from '@/stores/engine-status';
import { Downloads } from './settings/Downloads';
import { Files } from './settings/Files';
import { General } from './settings/General';
import { Network } from './settings/Network';
import { Privacy } from './settings/Privacy';
import { Looking } from './settings/query';
import { Speed } from './settings/Speed';
import { Torrents } from './settings/Torrents';
import { t } from '@/i18n';

const TABS = [
  { id: 'general', Content: General },
  { id: 'downloads', Content: Downloads },
  { id: 'speed', Content: Speed },
  { id: 'files', Content: Files },
  { id: 'torrents', Content: Torrents },
  { id: 'network', Content: Network },
  { id: 'privacy', Content: Privacy },
].map(tab => ({ ...tab, label: t(`settings.tabs.${tab.id}`) }));

export default function Settings() {
  // The address says what's open: `?section=<tab>`, or `<tab>/<group>` to land
  // on one group of it (parts.tsx).
  const [params, setParams] = useSearchParams();
  const { key } = useLocation();
  const [asked, group] = (params.get('section') ?? '').split('/');
  const open = TABS.find(tab => tab.id === asked) ?? TABS[0];

  const [query, setQuery] = React.useState('');
  const searching = query.trim() !== '';
  const box = React.useRef<HTMLInputElement>(null);
  useFindShortcut(box);

  // A search is over once you go somewhere. The scrolling waits for the shell,
  // which puts every page it opens at its top.
  const [arrived, setArrived] = React.useState(key);
  if (arrived !== key) {
    setArrived(key);
    setQuery('');
  }
  const top = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const at = group ? document.getElementById(group) : null;
    (at ?? top.current)?.scrollIntoView();
    if (!at) return;
    at.focus({ preventScroll: true });
    pointOut(at);
  }, [key, group]);

  const engineUpdate = useEngineStatus()?.updateAvailable;
  return (
    <div ref={top} className="page-container mx-auto max-w-4xl">
      <PageHeader title={t('shell.nav.settings')}>
        <SearchField ref={box} value={query} onChange={setQuery} placeholder={t('settings.search')} label={t('settings.searchLabel')} className="w-56" />
      </PageHeader>

      {/* A search looks through every tab, so none is open, and passing over
          them with the keyboard doesn't open one. */}
      <Tabs
        value={searching ? '' : open.id}
        activationMode={searching ? 'manual' : 'automatic'}
        onValueChange={id => setParams({ section: id }, { replace: true })}
      >
        <TabsList aria-label={t('settings.sections')} className="mb-6">
          {TABS.map(({ id, label }) => (
            <TabsTrigger key={id} value={id}>
              {label}
              {id === 'general' && engineUpdate && <span role="img" aria-label={t('settings.updates.engineDot')} className="ml-1.5 size-1.5 rounded-full bg-primary" />}
            </TabsTrigger>
          ))}
        </TabsList>

        {searching ? (
          <div className="group/found flex flex-col gap-8">
            {TABS.map(({ id, label, Content }) => <Looking key={id} value={{ query, tab: label }}><Content /></Looking>)}
            <div role="status">
              <EmptyState
                icon={Search}
                title={t('queue.noMatches')}
                description={t('queue.nothingMatches', { search: query.trim() })}
                className="group-has-[[data-fields]>*]/found:hidden"
              />
            </div>
          </div>
        ) : (
          // Not a stop of its own on the way to what's in it.
          <TabsContent key={open.id} value={open.id} tabIndex={-1} className="flex flex-col gap-8"><open.Content /></TabsContent>
        )}
      </Tabs>
    </div>
  );
}
