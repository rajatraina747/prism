import React from 'react';
import { StartTime } from '@/components/add/fields';
import { DisabledReason } from '@/components/common/DisabledReason';
import { Field, Fields, NumberField } from '@/components/common/form';
import { PickMenu } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { nextHour } from '@/lib/datetime';
import { cn } from '@/lib/utils';
import { useSettings } from '@/stores/AppProvider';
import { bulkEditPlan, type BulkEdit, type BulkField, type ItemChange } from '@/stores/bulk-edit';
import { COMPLETION_CHOICES } from '@/stores/completion';
import { isWaiting } from '@/stores/queue-reducer';
import type { DownloadItem } from '@/types/models';
import { t } from '@/i18n';

const MIB = 1024 * 1024;

interface EditProps {
  items: DownloadItem[];
  onOpenChange: (open: boolean) => void;
  onApply: (changes: ItemChange[], changed: number) => void;
}

/**
 * One change for several downloads: category, labels, what happens when they
 * finish, a start time and a speed limit. Every field starts at "Leave as
 * is"; each says how many of the selection it can still reach, from the same
 * rules the detail panel follows for one download.
 */
export function BulkEditDialog({ open, ...props }: EditProps & { open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-xl"><Edit {...props} /></DialogContent>
    </Dialog>
  );
}

/** What a menu is on: leaving each as it is, clearing it, or something to set. */
const LEAVE = 'leave';
const CLEAR = 'clear';
const SET = 'set';
const modeOf = (value: unknown) => (value === undefined ? LEAVE : value === null ? CLEAR : SET);

/** What pressing a label does: add it, then take it off, then leave it again. */
const NEXT = { leave: 'add', add: 'remove', remove: 'leave' } as const;
type LabelMode = keyof typeof NEXT;
const SAID = { leave: 'queue.bulkEdit.labelLeave', add: 'queue.bulkEdit.labelAdd', remove: 'queue.bulkEdit.labelRemove' } as const;
const LOOKS = { leave: 'text-secondary-foreground hover:text-foreground', add: 'bg-primary-fill text-primary-foreground', remove: 'text-destructive line-through' };

function Edit({ items, onOpenChange, onApply }: EditProps) {
  const { preferences: { categories, labels, bandwidthLimit } } = useSettings();
  const [edit, setEdit] = React.useState<BulkEdit>({});
  const change = (patch: BulkEdit) => setEdit(e => ({ ...e, ...patch }));
  /** In MB/s, as it's typed. */
  const [speed, setSpeed] = React.useState<number | null>();
  const [modes, setModes] = React.useState<Record<string, LabelMode>>({});
  const total = items.length;

  const plan = React.useMemo(() => {
    const those = (mode: LabelMode) => Object.keys(modes).filter(id => modes[id] === mode);
    return bulkEditPlan(items, {
      ...edit,
      speedLimit: speed && Math.round(speed * MIB),
      addLabels: those('add'),
      removeLabels: those('remove'),
    });
  }, [items, edit, speed, modes]);

  /** How many it can be changed on, once it's changed and that isn't all of
   * them, and why not on the rest. */
  const reach = (field: BulkField, value: unknown, why?: string) =>
    value !== undefined && plan.applies[field] < total
    && [t('queue.bulkEdit.applies', { applies: plan.applies[field], total }), why].filter(Boolean).join(t('common.separator'));

  const leave = { id: LEAVE, label: t('queue.bulkEdit.leave') };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('queue.bulkEdit.title', { count: total })}</DialogTitle>
        <DialogDescription>{t('queue.bulkEdit.description')}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <Fields>
          <Field
            label={t('details.category')}
            note={reach('category', edit.category) || (edit.category !== undefined && !items.every(isWaiting) && t('queue.bulkEdit.categoryWhy'))}
          >
            <PickMenu
              label={t('details.category')}
              value={edit.category?.id ?? modeOf(edit.category)}
              options={[leave, { id: CLEAR, label: t('queue.bulkEdit.noCategory') }, ...categories.map(c => ({ id: c.id, label: c.name || t('common.unnamed') }))]}
              onPick={id => change({ category: id === LEAVE ? undefined : categories.find(c => c.id === id) ?? null })}
            />
          </Field>
          {labels.length > 0 && (
            <Field label={t('details.labels')} note={t('queue.bulkEdit.labelsHint')} group>
              <div className="flex w-fit flex-wrap gap-0.5 rounded-md bg-secondary p-0.5">
                {labels.map(({ id, name: given }) => {
                  const mode = modes[id] ?? 'leave';
                  const name = given || t('common.unnamed');
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-label={t(SAID[mode], { name })}
                      onClick={() => setModes(m => ({ ...m, [id]: NEXT[mode] }))}
                      className={cn('h-6 rounded-sm px-2 text-sm font-medium transition-colors', LOOKS[mode])}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
          <Field label={t('details.whenFinishes')} note={reach('whenComplete', edit.whenComplete)}>
            <PickMenu
              label={t('details.whenFinishes')}
              value={edit.whenComplete ?? modeOf(edit.whenComplete)}
              options={[leave, { id: CLEAR, label: t('details.finish.default') }, ...COMPLETION_CHOICES]}
              onPick={id => change({ whenComplete: id === LEAVE ? undefined : COMPLETION_CHOICES.find(c => c.id === id)?.id ?? null })}
            />
          </Field>
          <Field
            label={t('options.start.label')}
            note={reach('startAt', edit.startAt, t('queue.bulkEdit.startAtWhy'))}
          >
            <PickMenu
              label={t('options.start.label')}
              value={modeOf(edit.startAt)}
              options={[leave, { id: SET, label: t('queue.bulkEdit.setTime') }, { id: CLEAR, label: t('queue.bulkEdit.clearTime') }]}
              onPick={id => change({ startAt: id === LEAVE ? undefined : id === CLEAR ? null : nextHour() })}
            />
            {edit.startAt && <StartTime value={edit.startAt} onCommit={startAt => change({ startAt })} />}
          </Field>
          <Field
            label={t('options.speed')}
            note={reach('speedLimit', speed, t('queue.bulkEdit.speedWhy'))}
          >
            <PickMenu
              label={t('options.speed')}
              value={modeOf(speed)}
              options={[leave, { id: SET, label: t('queue.bulkEdit.setLimit') }, { id: CLEAR, label: t('queue.bulkEdit.noLimit') }]}
              onPick={id => setSpeed(id === LEAVE ? undefined : id === CLEAR ? null : bandwidthLimit || 5)}
            />
            {speed && (
              <>
                <NumberField aria-label={t('options.speedLabel')} value={speed} onCommit={mbps => setSpeed(mbps || null)} min={0} max={10000} step={0.5} />
                <span className="text-sm">{t('settings.speed.mbps')}</span>
              </>
            )}
          </Field>
        </Fields>
      </DialogBody>
      <DialogFooter>
        <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
        <DisabledReason reason={plan.changed === 0 ? t('queue.bulkEdit.nothing') : null}>
          <Button variant="primary" disabled={plan.changed === 0} onClick={() => { onApply(plan.changes, plan.changed); onOpenChange(false); }}>
            {t('queue.bulkEdit.apply')}
          </Button>
        </DisabledReason>
      </DialogFooter>
    </>
  );
}
