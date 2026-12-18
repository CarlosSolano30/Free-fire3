import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const msg = error instanceof Error ? error.message : String(error || 'Error inesperado');
    return { hasError: true, errorMessage: msg };
  }

  override render() {
    if (this.state.hasError) {
      let friendly = 'Ocurrió un error al sincronizar tu perfil o cargar la vista.';
      try {
        const parsed = JSON.parse(this.state.errorMessage) as { error?: string };
        if (parsed?.error) {
          friendly = `Error de sincronización de cuenta: ${parsed.error}`;
        }
      } catch {
        if (this.state.errorMessage) {
          friendly = this.state.errorMessage;
        }
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#090B10] text-slate-100 p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/[0.1] bg-[#11151E] p-6 space-y-4">
            <h1 className="font-display text-lg font-bold text-white">
              Algo salió mal en la sesión
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[42px] w-full rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 transition-colors"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
