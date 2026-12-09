import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = { hasError: false };

  public static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, info);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FDF6F9] flex items-center justify-center p-6">
          <div className="max-w-md w-full rose-white-card rounded-[24px] p-8 text-center">
            <h1 className="text-xl font-semibold text-[#8C3B63] mb-2">
              Algo no salió como esperábamos
            </h1>
            <p className="text-xs text-[#9E6582] mb-6 leading-relaxed">
              Ocurrió un inconveniente temporal al cargar Dulzara Rewards. Tus datos y DulziPoints siguen seguros.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rose-btn-primary min-h-[44px] px-6 py-2.5 rounded-2xl text-xs font-medium cursor-pointer"
            >
              Recargar página
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
