import React from 'react';
import { diagnostics } from '@/services/diagnostics';
import { reportError } from '@/services/crash-reporting';
import { AlertCircle } from 'lucide-react';
import { EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { t } from '@/i18n';

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    diagnostics.log('error', `Unhandled React error: ${error.message}`, {
      stack: error.stack,
      componentStack: info.componentStack,
    });
    reportError(error);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <EmptyState
          page
          icon={AlertCircle}
          title={t('common.errorBoundary.title')}
          description={this.state.error?.message || t('common.errorBoundary.fallback')}
          action={<Button variant="primary" onClick={this.handleReset}>{t('common.tryAgain')}</Button>}
        />
      );
    }

    return this.props.children;
  }
}
