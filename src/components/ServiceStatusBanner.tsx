import React from 'react';
import { AlertTriangle, MessageCircle, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { buildBusinessWhatsappUrl } from '../utils/businessProfile';
import { firestoreQuotaBreaker } from '../utils/resilienceEngine';

function formatCachedTime(ms?: number): string {
  if (!ms) return '';
  try {
    return new Intl.DateTimeFormat('es-CO', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

/**
 * Global contingency & service status banner independent of live Firestore availability.
 * Displays clear, warm status for:
 * - Offline mode (with last cached timestamp when available)
 * - Daily quota exhausted / saturated circuit breaker (prevents blank screen)
 * - Maintenance mode or Emergency operational mode
 */
export function ServiceStatusBanner() {
  const {
    isOffline,
    usingOfflineData,
    offlineSnapshot,
    circuitBreaker,
    settings,
    refreshSettings,
    refreshMemberData,
  } = useAuth();

  const whatsappUrl = buildBusinessWhatsappUrl(settings, 'inquiry');

  const handleRetry = () => {
    firestoreQuotaBreaker.reset();
    void refreshSettings(true);
    void refreshMemberData();
  };

  if (circuitBreaker.status === 'open' && circuitBreaker.category === 'quota_exhausted') {
    const waitSec = Math.max(5, Math.ceil(circuitBreaker.retryAfterMs / 1000));
    return (
      <div
        role="status"
        className="bg-[#3A1B12] text-[#FFF8F4] border-b border-[#5B2F22] px-4 py-3 text-xs sm:text-sm"
      >
        <div className="max-w-[1100px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-[#F8BBD6] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-snug">
              <strong className="font-semibold">Alta demanda temporal:</strong>{' '}
              la base de datos alcanzó su límite operativo momentáneo. Tus puntos, compras y datos están seguros; no repitas operaciones hasta verificar su estado (reintento sugerido en ~{waitSec}s).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRetry}
              className="px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reintentar
            </button>
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-full bg-[#25D366] text-[#102A1B] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                WhatsApp
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (isOffline || usingOfflineData) {
    const updatedLabel = formatCachedTime(offlineSnapshot?.cachedAtMs);
    return (
      <div
        role="status"
        className="bg-[#FFF4E8] text-[#6B3312] border-b border-[#F3D4B8] px-4 py-2.5 text-xs sm:text-sm"
      >
        <div className="max-w-[1100px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <WifiOff className="w-4 h-4 text-[#C05D39] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-snug">
              <strong className="font-semibold">Modo lectura sin conexión:</strong>{' '}
              {updatedLabel
                ? `mostrando tu última información guardada (${updatedLabel}). Los datos pueden estar desactualizados y los canjes o cambios están deshabilitados hasta recuperar internet.`
                : 'verifica tu conexión a internet. Las operaciones económicas requieren conexión confirmada.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="px-3 py-1 rounded-full bg-white border border-[#E7C2A0] text-[#6B3312] text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Comprobar conexión
          </button>
        </div>
      </div>
    );
  }

  if (settings.maintenanceMode) {
    return (
      <div
        role="status"
        className="bg-[#FFF0F6] text-[#7D244C] border-b border-[#F4C8DC] px-4 py-2.5 text-xs sm:text-sm"
      >
        <div className="max-w-[1100px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-[#C8437B] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-snug">
              <strong className="font-semibold">Mantenimiento en curso:</strong>{' '}
              tus DulziPoints y compras están protegidos. Algunas operaciones se reactivarán en unos minutos.
            </p>
          </div>
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1 rounded-full bg-white border border-[#F0BDD4] text-[#7D244C] text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0"
            >
              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Soporte WhatsApp
            </a>
          )}
        </div>
      </div>
    );
  }

  if (settings.operationalMode === 'emergency') {
    return (
      <div
        role="status"
        className="bg-[#FFF8EA] text-[#7A4A0B] border-b border-[#F2D9A8] px-4 py-2 text-xs"
      >
        <div className="max-w-[1100px] mx-auto flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#B87314] shrink-0" aria-hidden="true" />
          <p>
            Dulzara Rewards opera en <strong>modo de protección por alta demanda</strong>: tus saldos, compras y canjes confirmados siguen protegidos.
          </p>
        </div>
      </div>
    );
  }

  return null;
}
