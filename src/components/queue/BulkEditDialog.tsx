import React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useSettings } from '@/stores/AppProvider';
import { bulkEditPlan, type BulkEdit, type BulkField, type ItemChange } from '@/stores/bulk-edit';
import { fromLocalDateTimeInput } from '@/lib/datetime';
import { cn } from '@/lib/utils';
import { DisabledReason } from '@/components/common/DisabledReason';
import { t } from '@/i18n';
import type { DownloadItem, PostCompletionAction } from '@/types/models';

const input = 'bg-input border border-border/40 rounded-md px-1.5 py-1 text-xs text-foreground outline-hidden focus:border-primary/50';
const MIB = 1024 * 1024;

const LEAVE = '__leave';
const CLEAR = '__clear';
const SET = '__set';

type LabelMode = 'add' | 'remove';

function Field({ label, applies, total, why, children }: {
  label: string;
  /** How many of the selection this field changes, once it's set. */
  applies?: number;
  total: number;
  /** Why the rest are left out, shown with the count. */
  why?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3 min-h-[28px]">
        <span className="w-28 shrink-0 text-xs text-muted-foreground">{label}</span>
        <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">{children}</div>
      </div>
      {applies !== undefined && applies < total && (
        <p className="pl-[124px] text-xs text-muted-foreground">
          {t('queue.bulkEdit.applies', { applies, total })}{why ? ` · ${why}` : ''}
        </p>
      )}
    </div>
  );
}

/**
 * One change for several downloads: category, labels, what happens when they
 * finish, a start time and a speed limit. Every field starts at "Leave as
 * is"; each says how many of the selection it can still reach, from the same
 * rules the detail panel follows for one download.
 */
export function BulkEditDialog({ open, onOpenChange, items, onApply }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: DownloadItem[];
  onApply: (changes: ItemChange[], changed: number) => void;
}) {
  const { preferences } = useSettings();
  const [category, setCategory] = React.useState(LEAVE);
  const [labels, setLabels] = React.useState<Record<string, LabelMode>>({});
  const [whenComplete, setWhenComplete] = React.useState(LEAVE);
  const [startMode, setStartMode] = React.useState(LEAVE);
  const [startAt, setStartAt] = React.useState('');
  const [speedMode, setSpeedMode] = React.useState(LEAVE);
  const [speed, setSpeed] = React.useState('');

  // A fresh form each time it opens: last time's choices were for other rows.
  React.useEffect(() => {
    if (!open) return;
    setCategory(LEAVE); setLabels({}); setWhenComplete(LEAVE);
    setStartMode(LEAVE); setStartAt(''); setSpeedMode(LEAVE); setSpeed('');
  }, [open]);

  const edit = React.useMemo<BulkEdit>(() => {
    const e: BulkEdit = {};
    if (category === CLEAR) e.category = null;
    else if (category !== LEAVE) e.category = preferences.categories.find(c => c.id === category) ?? null;
    const add = Object.entries(labels).filter(([, m]) => m === 'add').map(([id]) => id);
    const remove = Object.entries(labels).filter(([, m]) => m === 'remove').map(([id]) => id);
    if (add.length) e.addLabels = add;
    if (remove.length) e.removeLabels = remove;
    if (whenComplete === CLEAR) e.whenComplete = null;
    else if (whenComplete !== LEAVE) e.whenComplete = whenComplete as PostCompletionAction;
    if (startMode === CLEAR) e.startAt = null;
    else if (startMode === SET) {
      const iso = fromLocalDateTimeInput(startAt);
      if (iso) e.startAt = iso;
    }
    if (speedMode === CLEAR) e.speedLimit = null;
    else if (speedMode === SET) {
      const mbps = Number(speed.replace(',', '.'));
      if (speed.trim() !== '' && mbps >= 0) e.speedLimit = mbps === 0 ? null : Math.round(mbps * MIB);
    }
    return e;
  }, [category, labels, whenComplete, startMode, startAt, speedMode, speed, preferences.categories]);

  const plan = React.useMemo(() => bulkEditPlan(items, edit), [items, edit]);
  const total = items.length;
  // Shown only once a field has a value: "applies to 2 of 5" before anything
  // is chosen would describe a change nobody asked for.
  const appliesIf = (field: BulkField, set: boolean) => (set ? plan.applies[field] : undefined);

  const cycleLabel = (id: string) => setLabels(prev => {
    const next = { ...prev };
    if (!prev[id]) next[id] = 'add';
    else if (prev[id] === 'add') next[id] = 'remove';
    else delete next[id];
    return next;
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-strong max-w-lg border-border/40 bg-card/95">
        <DialogHeader>
          <DialogTitle className="text-base">{t('queue.bulkEdit.title', { count: total })}</DialogTitle>
          <DialogDescription className="text-xs">{t('queue.bulkEdit.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Field label={t('details.category')} total={total} applies={appliesIf('category', edit.category !== undefined)}>
            <select className={input} value={category} onChange={e => setCategory(e.target.value)} aria-label={t('details.category')}>
              <option value={LEAVE}>{t('queue.bulkEdit.leave')}</option>
              <option value={CLEAR}>{t('queue.bulkEdit.noCategory')}</option>
              {preferences.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {edit.category !== undefined && items.some(i => i.status !== 'queued') && (
              <span className="text-xs text-muted-foreground">{t('queue.bulkEdit.categoryWhy')}</span>
            )}
          </Field>

          {preferences.labels.length > 0 && (
            <Field label={t('details.labels')} total={total}>
              <span className="flex flex-wrap gap-1">
                {preferences.labels.map(label => {
                  const mode = labels[label.id];
                  const name = label.name || 'Unnamed';
                  return (
                    <button
                      key={label.id}
                      type="button"
                      onClick={() => cycleLabel(label.id)}
                      aria-label={t(mode === 'add' ? 'queue.bulkEdit.labelAdd' : mode === 'remove' ? 'queue.bulkEdit.labelRemove' : 'queue.bulkEdit.labelLeave', { name })}
                      className={cn(
                        'px-1.5 py-0.5 rounded-md text-xs border transition-colors',
                        mode === 'add' && 'bg-primary/15 border-primary/40 text-primary',
                        mode === 'remove' && 'bg-destructive/10 border-destructive/40 text-destructive line-through',
                        !mode && 'bg-input border-border/40 text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {mode === 'add' ? '+ ' : mode === 'remove' ? '− ' : ''}{name}
                    </button>
                  );
                })}
              </span>
            </Field>
          )}
          {preferences.labels.length > 0 && (
            <p className="pl-[124px] -mt-1 text-xs text-muted-foreground">{t('queue.bulkEdit.labelsHint')}</p>
          )}

          <Field label={t('details.whenFinishes')} total={total} applies={appliesIf('whenComplete', edit.whenComplete !== undefined)}>
            <select className={input} value={whenComplete} onChange={e => setWhenComplete(e.target.value)} aria-label={t('details.whenFinishes')}>
              <option value={LEAVE}>{t('queue.bulkEdit.leave')}</option>
              <option value={CLEAR}>{t('details.finish.default')}</option>
              <option value="nothing">{t('details.finish.nothing')}</option>
              <option value="notify">{t('details.finish.notify')}</option>
              <option value="open">{t('details.finish.open')}</option>
              <option value="reveal">{t('queue.actions.showInFolder')}</option>
            </select>
          </Field>

          <Field
            label={t('details.startAfter')}
            total={total}
            applies={appliesIf('startAt', edit.startAt !== undefined)}
            why={t('queue.bulkEdit.startAtWhy')}
          >
            <select className={input} value={startMode} onChange={e => setStartMode(e.target.value)} aria-label={t('details.startAfter')}>
              <option value={LEAVE}>{t('queue.bulkEdit.leave')}</option>
              <option value={SET}>{t('queue.bulkEdit.setTime')}</option>
              <option value={CLEAR}>{t('queue.bulkEdit.clearTime')}</option>
            </select>
            {startMode === SET && (
              <input
                type="datetime-local"
                className={`${input} max-w-[190px]`}
                value={startAt}
                onChange={e => setStartAt(e.target.value)}
                aria-label={t('details.startAfter')}
              />
            )}
          </Field>

          <Field
            label={t('details.speedLimit')}
            total={total}
            applies={appliesIf('speedLimit', edit.speedLimit !== undefined)}
            why={t('queue.bulkEdit.speedWhy')}
          >
            <select className={input} value={speedMode} onChange={e => setSpeedMode(e.target.value)} aria-label={t('details.speedLimit')}>
              <option value={LEAVE}>{t('queue.bulkEdit.leave')}</option>
              <option value={SET}>{t('queue.bulkEdit.setLimit')}</option>
              <option value={CLEAR}>{t('queue.bulkEdit.noLimit')}</option>
            </select>
            {speedMode === SET && (
              <>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  inputMode="decimal"
                  className={`${input} w-24`}
                  value={speed}
                  onChange={e => setSpeed(e.target.value)}
                  aria-label={t('options.speedLabel')}
                />
                <span className="text-xs text-muted-foreground">{t('options.speedUnit')}</span>
              </>
            )}
          </Field>
        </div>

        <DialogFooter>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="px-4 py-2 rounded-lg bg-secondary text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors"
          >
            {t('common.cancel')}
          </button>
          <DisabledReason reason={plan.changed === 0 ? t('queue.bulkEdit.nothing') : null}>
            <button
              type="button"
              disabled={plan.changed === 0}
              onClick={() => { onApply(plan.changes, plan.changed); onOpenChange(false); }}
              className="px-4 py-2 rounded-lg bg-primary-fill text-xs font-semibold text-primary-foreground hover:bg-primary-fill/90 transition-colors disabled:opacity-50"
            >
              {t('queue.bulkEdit.apply')}
            </button>
          </DisabledReason>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
