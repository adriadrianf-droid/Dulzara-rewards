import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, MailX, ShieldCheck, ArrowLeft, LogIn } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import {
  recordMemberMarketingUnsubscribe,
  verifyUnsubscribeLinkToken,
} from '../services/communicationsService';
import { formatFriendlyFirebaseError } from '../lib/firebase';

export function UnsubscribePage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const { user, profile, settings, authReady, refreshMemberData } = useAuth();

  const [verifying, setVerifying] = useState(Boolean(token));
  const [tokenInfo, setTokenInfo] = useState<{
    valid: boolean;
    uid?: string;
    emailMasked?: string;
    reason?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    if (!token) {
      setVerifying(false);
      return;
    }
    void verifyUnsubscribeLinkToken(token)
      .then((res) => {
        if (active) setTokenInfo(res);
      })
      .catch(() => {
        if (active) {
          setTokenInfo({
            valid: false,
            reason: 'No fue posible validar el enlace en este momento.',
          });
        }
      })
      .finally(() => {
        if (active) setVerifying(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const canUnsubscribeDirectly =
    Boolean(user) &&
    (!token || !tokenInfo?.uid || tokenInfo.uid === user?.uid);

  const alreadyUnsubscribed = Boolean(profile && profile.marketingOptIn === false);

  const handleConfirmUnsubscribe = async () => {
    if (!user) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await recordMemberMarketingUnsubscribe({
        uid: user.uid,
        termsVersion: settings.termsVersion,
      });
      await refreshMemberData();
      setCompleted(true);
    } catch (err) {
      setErrorMsg(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFF9F5] text-[#2F1D19] flex flex-col">
      <header className="border-b border-[#EFE1D8] bg-white/90 backdrop-blur">
        <div className="max-w-3xl mx-auto px-5 py-4 flex items-center justify-between gap-4">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <BrandMark brandName={settings.brandName} logoUrl={settings.logoUrl} />
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#7A5448] hover:text-[#2F1D19]"
          >
            <ArrowLeft className="w-4 h-4" />
            Volver al inicio
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-5">
        <div className="w-full max-w-lg rounded-3xl bg-white border border-[#EFE1D8] shadow-[0_14px_38px_-22px_rgba(92,43,53,0.18)] p-7 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#FFF0EC] text-[#8C3D4D] flex items-center justify-center shrink-0">
              {completed || alreadyUnsubscribed ? (
                <CheckCircle2 className="w-6 h-6 text-[#1E7E4E]" />
              ) : (
                <MailX className="w-6 h-6" />
              )}
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#9A6E62]">
                Preferencias de comunicaciones · Ley 1581
              </p>
              <h1 className="text-xl font-bold text-[#2F1D19]">
                Cancelar suscripción comercial
              </h1>
            </div>
          </div>

          {verifying || !authReady ? (
            <p className="text-sm text-[#6E544C]">
              Validando tu enlace de preferencias...
            </p>
          ) : completed || alreadyUnsubscribed ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#ECFDF3] border border-[#B7ECCE] p-4 text-sm text-[#14532D] space-y-1">
                <p className="font-bold">
                  Suscripción a comunicaciones comerciales cancelada
                </p>
                <p>
                  No volverás a recibir promociones ni novedades comerciales por correo electrónico. Tu cuenta en {settings.brandName}, tus DulziPoints y tus Dulzara Besties siguen completamente activos.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/mi-dulzara"
                  className="inline-flex items-center justify-center rounded-xl bg-[#8C3D4D] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#732F3D]"
                >
                  Ir a Mi Dulzara
                </Link>
                <Link
                  to="/"
                  className="inline-flex items-center justify-center rounded-xl border border-[#E5D3C9] px-5 py-2.5 text-sm font-semibold text-[#5E423A] hover:bg-[#FFF5F0]"
                >
                  Ir al inicio
                </Link>
              </div>
            </div>
          ) : token && tokenInfo && !tokenInfo.valid ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#FFF4F2] border border-[#F5C2C0] p-4 text-sm text-[#8C2B32]">
                {tokenInfo.reason || 'Este enlace no es válido o expiró.'}
              </div>
              <p className="text-sm text-[#6E544C]">
                Siempre puedes activar o desactivar las comunicaciones comerciales en cualquier momento desde tu perfil en Mi Dulzara.
              </p>
              <Link
                to={user ? '/mi-dulzara' : '/login'}
                className="inline-flex items-center gap-2 rounded-xl bg-[#8C3D4D] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#732F3D]"
              >
                <LogIn className="w-4 h-4" />
                {user ? 'Abrir Mi Dulzara' : 'Iniciar sesión para gestionar preferencias'}
              </Link>
            </div>
          ) : canUnsubscribeDirectly ? (
            <div className="space-y-4">
              <p className="text-sm text-[#5E423A] leading-relaxed">
                Confirmarás que tu cuenta{' '}
                <strong className="text-[#2F1D19]">
                  {tokenInfo?.emailMasked || profile?.email || user?.email}
                </strong>{' '}
                deja de autorizar correos promocionales y novedades comerciales de {settings.brandName}.
              </p>
              <div className="rounded-2xl bg-[#FFF8F4] border border-[#F0E1D8] p-3.5 text-xs text-[#6E544C] flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#8C3D4D] shrink-0 mt-0.5" />
                <span>
                  Tus puntos acumulados, tu nivel y tus conexiones Dulzara Besties no se ven afectados. El cambio queda registrado de inmediato en tu historial de consentimientos.
                </span>
              </div>
              {errorMsg && (
                <p className="rounded-xl bg-[#FFF4F2] border border-[#F5C2C0] px-3.5 py-2.5 text-xs font-medium text-[#8C2B32]">
                  {errorMsg}
                </p>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmUnsubscribe()}
                className="w-full rounded-xl bg-[#8C3D4D] px-5 py-3 text-sm font-semibold text-white hover:bg-[#732F3D] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {submitting
                  ? 'Guardando tu preferencia...'
                  : 'Confirmar baja de correos comerciales'}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {tokenInfo?.emailMasked && (
                <p className="text-sm text-[#5E423A]">
                  Enlace verificado para{' '}
                  <strong className="text-[#2F1D19]">{tokenInfo.emailMasked}</strong>.
                </p>
              )}
              <p className="text-sm text-[#6E544C] leading-relaxed">
                Por seguridad y para proteger tu cuenta, inicia sesión con tu correo registrado y confirmaremos inmediatamente tu baja de comunicaciones comerciales.
              </p>
              <Link
                to={`/login?redirect=${encodeURIComponent(
                  token ? `/comunicaciones/baja?token=${encodeURIComponent(token)}` : '/comunicaciones/baja'
                )}`}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#8C3D4D] px-5 py-3 text-sm font-semibold text-white hover:bg-[#732F3D]"
              >
                <LogIn className="w-4 h-4" />
                Iniciar sesión para confirmar baja
              </Link>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
