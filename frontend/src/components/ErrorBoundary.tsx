import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
  sectionLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Demo-Day safety net against React render crashes (zero white screen of death).
 * Styled strictly with existing theme tokens so Light and Dark modes stay consistent.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally silent on operator values (EC-02 privacy boundary).
  }

  handleReset = (): void => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          data-testid="error-boundary-fallback"
          className="ns-card flex flex-col items-start gap-3 p-5 text-xs"
          style={{
            borderColor: 'var(--accent-loss-border)',
            backgroundColor: 'var(--surface-primary)',
            color: 'var(--text-primary)',
          }}
        >
          <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--accent-loss)' }}>
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Ocurrió un error inesperado al mostrar{' '}
              {this.props.sectionLabel ? `«${this.props.sectionLabel}»` : 'esta vista'}.
            </span>
          </div>
          <p style={{ color: 'var(--text-secondary)' }}>
            Los cálculos del servidor siguen disponibles. Podés restablecer el escenario base sin
            recargar la página.
          </p>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              borderColor: 'var(--accent-recovery-border)',
              backgroundColor: 'var(--accent-recovery-soft)',
              color: 'var(--badge-recovery-text)',
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Restablecer caso base
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
