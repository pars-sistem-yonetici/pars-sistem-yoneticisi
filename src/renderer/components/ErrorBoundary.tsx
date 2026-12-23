import { Component, type ErrorInfo, type ReactNode } from 'react';
import type { Language } from '../../shared/types';
import { translate } from '../../shared/i18n';

interface ErrorBoundaryProps {
  children: ReactNode;
  lang: Language;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Sekme içeriğinde oluşan render hatalarını yakalar; uygulamanın kalanı çalışmaya devam eder. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[arayüz hatası]', error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const t = (text: string) => translate(text, this.props.lang);
    return (
      <section className="page">
        <div className="card">
          <h2>{t('Bu bölüm yüklenemedi')}</h2>
          <p className="muted">{t('Beklenmeyen bir arayüz hatası oluştu; uygulamanın kalanı çalışmaya devam eder.')}</p>
          <pre className="mono small">{error.message}</pre>
          <button className="btn" onClick={() => this.setState({ error: null })}>
            {t('Yeniden dene')}
          </button>
        </div>
      </section>
    );
  }
}
