import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, Home, MessageCircle, RefreshCw } from 'lucide-react';
import { readCachedPublicSettings } from '../utils/resilienceEngine';
import { buildWhatsappContactUrl, DEFAULT_PROGRAM_SETTINGS } from '../utils/loyaltyRules';

function getFallbackWhatsappUrl(): string {
  const cached = readCachedPublicSettings()?.settings;
  const phone = cached?.whatsappNumber || DEFAULT_PROGRAM_SETTINGS.whatsappNumber;
  const brand = cached?.brandName || DEFAULT_PROGRAM_SETTINGS.brandName;
  return buildWhatsappContactUrl(
    phone,
    `Hola ${brand}, tuve una dificultad técnica en la app y necesito ayuda.`
  );
}

interface RootProps {
  children: ReactNode;
}

interface RootState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<RootProps, RootState> {
  public state: RootState = { hasError: false };

  public static getDerivedStateFromError(): RootState {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, info);
  }

  public render() {
    if (this.state.hasError) {
      const whatsappUrl = getFallbackWhatsappUrl();
      return (
        <div className="min-h-screen bg-[#FFFBF8] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#F1E3DC] shadow-[0_12px_32px_rgba(58,27,18,0.06)] rounded-[28px] p-7 sm:p-8 text-center space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-[#FCE8F1] text-[#C8437B] mx-auto flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" strokeWidth={1.9} aria-hidden="true" />
            </div>

            <div className="space-y-2">
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#3A1B12]">
                Pequeña dificultad técnica
              </h1>
              <p className="text-sm text-[#765A51] leading-relaxed">
                Estamos teniendo una pequeña dificultad técnica. Si ya realizaste una operación, no la repitas hasta comprobar su estado. Puedes contactar con nosotras por WhatsApp.
              </p>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="dulzara-btn-berry w-full min-h-[46px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                Reintentar
              </button>

              <a
                href="/"
                className="dulzara-btn-outline w-full min-h-[44px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <Home className="w-4 h-4" aria-hidden="true" />
                Volver al inicio
              </a>

              {whatsappUrl && (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] px-5 py-2.5 rounded-full text-sm font-semibold bg-[#E8F8F0] text-[#176841] hover:bg-[#D5F1E3] transition-colors inline-flex items-center justify-center gap-2"
                >
                  <MessageCircle className="w-4 h-4" aria-hidden="true" />
                  Contactar por WhatsApp
                </a>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

interface ModuleProps {
  moduleName: string;
  children: ReactNode;
}

interface ModuleState {
  hasError: boolean;
}

/**
 * Isolated error boundary for individual tabs/modules (e.g. Besties, Purchases,
 * Admin sub-views) so a secondary failure never crashes the rest of the app.
 */
export class ModuleErrorBoundary extends Component<ModuleProps, ModuleState> {
  public state: ModuleState = { hasError: false };

  public static getDerivedStateFromError(): ModuleState {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`ModuleErrorBoundary (${this.props.moduleName}):`, error, info);
  }

  private handleReset = () => {
    this.setState({ hasError: false });
  };

  public render() {
    if (this.state.hasError) {
      const whatsappUrl = getFallbackWhatsappUrl();
      return (
        <div className="dulzara-card rounded-[24px] p-6 sm:p-7 text-center space-y-4">
          <div className="w-11 h-11 rounded-2xl bg-[#FFF0E4] text-[#C05D39] mx-auto flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-bold text-[#3A1B12]">
              No pudimos cargar {this.props.moduleName}
            </h2>
            <p className="text-xs sm:text-sm text-[#765A51] max-w-md mx-auto leading-relaxed">
              Las demás secciones de Dulzara Rewards siguen funcionando con normalidad. Si ya enviaste una operación, no la repitas hasta verificar su estado.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="dulzara-btn-cocoa min-h-[42px] px-5 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reintentar sección
            </button>
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="dulzara-btn-outline min-h-[42px] px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#1B7448]" aria-hidden="true" />
                Ayuda por WhatsApp
              </a>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
