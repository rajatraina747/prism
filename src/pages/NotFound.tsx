import { useEffect } from 'react';
import { Unlink } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { t } from '@/i18n';

export default function NotFound() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => { console.error('No page at', pathname); }, [pathname]);
  return (
    <EmptyState
      page
      icon={Unlink}
      title={t('common.notFound.title')}
      description={t('common.notFound.nothingAt', { path: pathname })}
      action={<Button onClick={() => void navigate('/')}>{t('common.notFound.home')}</Button>}
    />
  );
}
