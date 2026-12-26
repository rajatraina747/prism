import React, { useState } from 'react';
import { Check, FolderOpen, X } from 'lucide-react';
import { Field, Fields, TextField } from '@/components/common/form';
import { Reading } from '@/components/common/motion';
import { PickMenu, Segments } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { errorText } from '@/services/errors';
import { useService } from '@/services/ServiceProvider';
import { useSettings } from '@/stores/AppProvider';
import { useSubscriptions } from '@/stores/SubscriptionsProvider';
import { feedEntryAllowed, judgeEntry, notYetDownloadable } from '@/stores/subscription-check';
import { QUALITY_CHOICES, type PlaylistEntry, type Subscription } from '@/types/models';
import { t } from '@/i18n';

/** A few words, with commas between them. */
function WordsField({ label, placeholder, words, onChange }: {
  label: string;
  placeholder: string;
  words?: string[];
  onChange: (words: string[]) => void;
}) {
  const id = React.useId();
  return (
    <Field label={label} id={id}>
      <TextField
        id={id}
        value={(words ?? []).join(', ')}
        placeholder={placeholder}
        onCommit={text => onChange(text.split(',').map(w => w.trim()).filter(Boolean))}
      />
    </Field>
  );
}

/** A regular expression for titles. Checked by Rust before it is saved, so a
 * half-written one never becomes the live rule. */
function PatternField({ pattern, onChange }: { pattern?: string; onChange: (pattern?: string) => void }) {
  const { matchingTitles } = useSubscriptions();
  const [problem, setProblem] = useState<string | null>(null);
  const id = React.useId();
  const commit = async (text: string) => {
    const next = text.trim() || undefined;
    try {
      await matchingTitles(next, []);
      onChange(next);
    } catch (e) {
      setProblem(errorText(e).message);
    }
  };
  return (
    <>
      <Field label={t('subscriptions.pattern.label')} id={id}>
        <TextField
          id={id}
          value={pattern ?? ''}
          onCommit={text => void commit(text)}
          onEdit={() => setProblem(null)}
          maxLength={500}
          placeholder={t('subscriptions.pattern.placeholder')}
          aria-invalid={!!problem}
          aria-describedby={problem ? `${id}-problem` : undefined}
          className="font-mono placeholder:font-sans"
        />
      </Field>
      {problem && (
        <Field>
          <p id={`${id}-problem`} role="alert" className="text-xs text-destructive">
            {t(pattern ? 'subscriptions.pattern.keptOld' : 'subscriptions.pattern.notSaved', { problem })}
          </p>
        </Field>
      )}
    </>
  );
}

/** What the rules above would do with the feed's newest videos. Changing a
 * rule updates the list without asking the site again. */
function RulesPreview({ sub }: { sub: Subscription }) {
  const { previewFeed, matchingTitles } = useSubscriptions();
  const [entries, setEntries] = useState<PlaylistEntry[] | null>(null);
  const [titles, setTitles] = useState<ReadonlySet<string> | undefined>();
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = async () => {
    if (loading) return;
    setLoading(true);
    setProblem(null);
    try {
      setEntries(await previewFeed(sub));
    } catch (e) {
      setEntries(null);
      setProblem(errorText(e, t('subscriptions.checkFailed')).message);
    } finally {
      setLoading(false);
    }
  };

  const { titlePattern } = sub;
  React.useEffect(() => {
    if (!entries) return;
    let live = true;
    matchingTitles(titlePattern, entries)
      .then(found => { if (live) { setTitles(found); setProblem(null); } })
      .catch(e => { if (live) { setTitles(undefined); setProblem(errorText(e).message); } });
    return () => { live = false; };
  }, [entries, titlePattern, matchingTitles]);

  const judged = (entries ?? []).map(entry => {
    const verdict = !feedEntryAllowed(entry.url) ? 'refused' as const
      : notYetDownloadable(entry) ? 'waiting' as const
      : judgeEntry(sub, entry, titles);
    return { entry, verdict };
  });
  const wanted = judged.filter(j => j.verdict === 'wanted').length;

  return (
    <div className="min-w-0 flex-1 space-y-2">
      {/* Still a button while it works, so the keyboard doesn't lose its place. */}
      <Button aria-disabled={loading} onClick={() => void load()} className="relative overflow-hidden">
        {t(loading ? 'subscriptions.preview.loading' : entries ? 'subscriptions.preview.again' : 'subscriptions.preview.button')}
        {loading && <span className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden"><Reading /></span>}
      </Button>
      {problem && <p role="alert" className="text-xs wrap-break-word text-destructive">{problem}</p>}
      {entries && (
        <p role="status" className="text-xs text-muted-foreground tabular-nums">
          {entries.length === 0 ? t('subscriptions.preview.empty') : t('subscriptions.preview.summary', { wanted, count: entries.length })}
        </p>
      )}
      {judged.length > 0 && (
        <ul aria-label={t('subscriptions.preview.listLabel')} tabIndex={0} className="max-h-56 overflow-y-auto rounded-md border py-1">
          {judged.map(({ entry, verdict }) => {
            const Verdict = verdict === 'wanted' ? Check : X;
            return (
              <li key={entry.url} className="flex items-center gap-2 px-2.5 py-1 text-xs text-muted-foreground">
                <Verdict className={cn('size-3 shrink-0', verdict === 'wanted' && 'text-primary')} aria-hidden="true" />
                <span title={entry.title} className={cn('min-w-0 flex-1 truncate', verdict === 'wanted' && 'text-foreground')}>{entry.title}</span>
                <span className="shrink-0">{t(`subscriptions.preview.verdict.${verdict}`)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** One subscription's own settings. Each starts out following the app's. */
export function SubscriptionOptions({ sub, id }: { sub: Subscription; id: string }) {
  const { updateSubscription } = useSubscriptions();
  const { preferences: { categories, defaultSaveFolder } } = useSettings();
  const service = useService();
  const change = (patch: Partial<Subscription>) => updateSubscription(sub.id, patch);
  const category = categories.find(c => c.id === sub.categoryId);
  const folder = sub.destination || category?.destination.trim() || defaultSaveFolder;

  const chooseFolder = async () => {
    const dir = await service.pickDirectory().catch(() => null);
    if (dir) change({ destination: dir });
  };

  return (
    <div id={id} role="group" aria-label={t('subscriptions.options.label', { title: sub.title })} className="py-1">
      <Fields>
        <Field label={t('subscriptions.options.download')}>
          <Segments
            label={t('subscriptions.options.download')}
            options={[{ id: 'video', label: t('add.batch.video') }, { id: 'audio', label: t('add.batch.audioOnly') }]}
            value={sub.audioOnly ? 'audio' : 'video'}
            onPick={way => change({ audioOnly: way === 'audio' })}
          />
        </Field>
        {/* Only channels go through yt-dlp's quality choice; a feed's
            enclosures are single files. Audio has no video quality. */}
        {sub.type !== 'rss' && !sub.audioOnly && (
          <Field label={t('add.batch.quality')}>
            <PickMenu
              label={t('add.batch.quality')}
              value={sub.quality ?? 'best'}
              options={QUALITY_CHOICES.map(c => ({ id: c.value, label: c.label }))}
              onPick={quality => change({ quality: quality === 'best' ? undefined : quality })}
            />
          </Field>
        )}
        {categories.length > 0 && (
          <Field label={t('details.category')}>
            <PickMenu
              label={t('details.category')}
              value={category?.id ?? null}
              options={[{ id: null, label: t('subscriptions.options.sortAuto') }, ...categories.map(c => ({ id: c.id, label: c.name }))]}
              onPick={categoryId => change({ categoryId: categoryId ?? undefined })}
            />
          </Field>
        )}
        <Field label={t('subscriptions.options.saveTo')}>
          <Button
            className="min-w-0 shrink"
            aria-label={t('common.chosen', { label: t('subscriptions.options.saveTo'), value: folder })}
            title={`${t('subscriptions.options.chooseFolder')}\n${folder}`}
            onClick={() => void chooseFolder()}
          >
            <FolderOpen /> <span className="truncate">{folder}</span>
          </Button>
          {sub.destination && <Button onClick={() => change({ destination: undefined })}>{t('subscriptions.options.useDefault')}</Button>}
        </Field>
        <WordsField
          label={t('subscriptions.options.only')}
          placeholder={t('subscriptions.options.onlyHint')}
          words={sub.includeKeywords}
          onChange={includeKeywords => change({ includeKeywords })}
        />
        <WordsField
          label={t('subscriptions.options.never')}
          placeholder={t('subscriptions.options.neverHint')}
          words={sub.excludeKeywords}
          onChange={excludeKeywords => change({ excludeKeywords })}
        />
        <PatternField pattern={sub.titlePattern} onChange={titlePattern => change({ titlePattern })} />
        <Field>
          <p className="text-xs text-pretty text-muted-foreground">{t('subscriptions.options.note')}</p>
        </Field>
        <Field>
          <RulesPreview sub={sub} />
        </Field>
      </Fields>
    </div>
  );
}
