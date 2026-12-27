import { OutboundLink } from '@/components/common';
import { Button } from '@/components/ui/button';
import { SOURCE_URL } from '@/lib/links';
import { t } from '@/i18n';

/** What there is to read and to write about Prism on GitHub. */
export function ProjectLinks({ version }: { version: string }) {
  return (
    <>
      <Button asChild><OutboundLink href={`${SOURCE_URL}/releases`}>{t('about.releaseNotes')}</OutboundLink></Button>
      <Button asChild>
        <OutboundLink href={`${SOURCE_URL}/issues/new?template=bug_report.yml&version=${encodeURIComponent(version)}`}>{t('about.reportBug')}</OutboundLink>
      </Button>
    </>
  );
}
