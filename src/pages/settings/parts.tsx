import React from 'react';
import { ChevronDown } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { Field, fieldIds, Fields, NumberField, TextField, type FieldProps } from '@/components/common/form';
import { bringIntoView } from '@/components/common/motion';
import { PickMenu, Segments } from '@/components/common/page';
import { Switch } from '@/components/common/Switch';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Heading, Looking, matchesQuery } from './query';
import { t } from '@/i18n';

// What Settings is made of: groups of settings, with a name for each down the
// left. While something is looked for, whatever doesn't match is left out.

/** Settings that belong together. `?section=<tab>/<id>` lands here. */
export function Group({ id, title, note, toggle, children }: {
  id: string;
  title: string;
  /** What goes for all of them. */
  note?: string;
  /** One switch turns the whole group on, and carries its name. */
  toggle?: Pick<SwitchProps, 'checked' | 'onChange' | 'words'>;
  children?: React.ReactNode;
}) {
  const { tab } = React.useContext(Looking);
  const about = [tab, note].filter(Boolean).join(t('common.separator'));
  return (
    <section id={id} aria-label={title} tabIndex={-1} className="scroll-mt-6 rounded-md has-[>[data-fields]:empty]:hidden">
      {!toggle && (
        <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {about && <p className="text-xs text-muted-foreground">{about}</p>}
        </div>
      )}
      <Heading value={`${title} ${note ?? ''}`}>
        <Fields data-fields className="grid-cols-[15rem_minmax(0,1fr)] gap-y-3 text-foreground">
          {toggle && <SwitchSetting heading label={title} note={about} {...toggle} />}
          {children}
        </Fields>
      </Heading>
    </section>
  );
}

/** Words that explain a term, by what they're about. */
type HelpTopic = 'cookies' | 'container' | 'sponsorblock' | 'ratio' | 'trackers' | 'dht' | 'lsd' | 'utp' | 'upnp' | 'blocklist' | 'proxy' | 'ipv4';

type SettingProps = Omit<FieldProps, 'label' | 'help'> & {
  label: string;
  help?: HelpTopic;
  /** More to find it by: what can be chosen, or what turning it on brings. */
  words?: string[];
};

export function Setting({ help: topic, words = [], ...field }: SettingProps) {
  const { query } = React.useContext(Looking);
  const heading = React.useContext(Heading);
  const help = topic && { term: t(`settings.help.${topic}.term`), text: t(`settings.help.${topic}.text`) };
  const note = typeof field.note === 'string' ? field.note : undefined;
  if (!matchesQuery(query, heading, field.label, note, help?.term, help?.text, ...words)) return null;
  return <Field {...field} help={help} />;
}

type Named = Pick<SettingProps, 'label' | 'help' | 'words'> & { note?: string };

type SwitchProps = Named & { heading?: boolean; checked: boolean; onChange: (on: boolean) => void };

export function SwitchSetting({ checked, onChange, ...named }: SwitchProps) {
  const id = React.useId();
  const ids = fieldIds(id);
  return (
    <Setting {...named} id={id} beside>
      <Switch id={id} checked={checked} onChange={onChange} aria-labelledby={ids.name} aria-describedby={named.note && ids.note} />
    </Setting>
  );
}

/** One of a few, side by side, or in a `menu` when there are more. */
export function ChoiceSetting<T extends string>({ options, value, onPick, menu, words = [], ...named }: Named & {
  options: { id: T; label: string }[];
  value: T;
  onPick: (id: T) => void;
  menu?: boolean;
}) {
  const noteId = React.useId();
  const choice = { label: named.label, options, value, onPick, 'aria-describedby': named.note && noteId };
  return (
    <Setting {...named} noteId={noteId} words={[...words, ...options.map(o => o.label)]}>
      {menu ? <PickMenu {...choice} /> : <Segments {...choice} />}
    </Setting>
  );
}

export function NumberSetting({ label, help, note, words, unit, ...box }: Named & { unit?: string } & React.ComponentProps<typeof NumberField>) {
  const id = React.useId();
  return (
    <Setting label={label} help={help} note={note} words={words} id={id}>
      <NumberField id={id} aria-describedby={note && fieldIds(id).note} {...box} />
      {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
    </Setting>
  );
}

export function TextSetting({ label, help, note, words, className, ...box }: Named & React.ComponentProps<typeof TextField>) {
  const id = React.useId();
  return (
    <Setting label={label} help={help} note={note} words={words} id={id}>
      <TextField id={id} aria-describedby={note && fieldIds(id).note} className={cn('font-mono', className)} {...box} />
    </Setting>
  );
}

/** Settings most people never need. Search looks at them all the same, and a
 * link to the group they're in (`holds`) opens them. */
export function Advanced({ holds, children }: { holds: string; children: React.ReactNode }) {
  const { key, search } = useLocation();
  const asked = new URLSearchParams(search).get('section')?.split('/')[1] === holds;
  // What opened them. The page itself goes to what a link asked for.
  const [open, setOpen] = React.useState<'link' | 'button' | null>(asked ? 'link' : null);
  const [arrived, setArrived] = React.useState(key);
  if (arrived !== key) {
    setArrived(key);
    if (asked) setOpen(open ?? 'link');
  }
  const { query } = React.useContext(Looking);
  const id = React.useId();
  if (query.trim()) return children;
  return (
    <>
      <div>
        <Button aria-expanded={!!open} aria-controls={open ? id : undefined} onClick={() => setOpen(open ? null : 'button')}>
          {t(open ? 'settings.advanced.hide' : 'settings.advanced.show')} <ChevronDown className={cn('transition-transform', open && 'rotate-180')} />
        </Button>
      </div>
      {open && <div id={id} ref={open === 'button' ? bringIntoView : undefined} className="scroll-mt-14 scroll-mb-8">{children}</div>}
    </>
  );
}
