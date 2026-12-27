import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { TextLink } from '@/components/common';
import { PageHeader } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { t } from '@/i18n';

// What the pages behind Settings' "About & legal" are made of. They're in
// English only: a translated policy is a legal text of its own (ROADMAP).

export function LegalPage({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  // The button that opened it is gone. From here, Page Down and the arrows
  // scroll it, and Tab goes on to what's in it.
  const page = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { page.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={page} tabIndex={-1} className="page-container mx-auto max-w-4xl outline-none">
      <PageHeader
        title={title}
        note={note}
        back={
          <Button onClick={() => void navigate('/settings?section=privacy/legal')} aria-label={t('about.backToSettings')} className="pl-2">
            <ChevronLeft /> {t('shell.nav.settings')}
          </Button>
        }
      />
      <div className="mt-6 flex flex-col gap-7">{children}</div>
    </div>
  );
}

/** What it's about down the left, as in Settings, and what's said beside it. */
export function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-[15rem_minmax(0,1fr)] gap-x-4 text-sm leading-relaxed">
      <h2 className="font-semibold text-foreground">{title}</h2>
      <div className="max-w-prose space-y-2.5 text-pretty text-secondary-foreground">{children}</div>
    </section>
  );
}

export function List({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc space-y-1.5 pl-4 marker:text-muted-foreground">{children}</ul>;
}

/** One of several things, by its name. */
export function Named({ name, children }: { name: string; children: React.ReactNode }) {
  return <li><strong className="font-medium text-foreground">{name}:</strong> {children}</li>;
}

export function Path({ children }: { children: string }) {
  return <span className="font-mono text-xs wrap-anywhere">{children}</span>;
}

/** A setting, by the way to it. It lands on the group it's in. */
export function SettingLink({ to, children }: { to: string; children: string }) {
  return <TextLink to={`/settings?section=${to}`}>{children}</TextLink>;
}
