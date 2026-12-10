import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  applyActionCode,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  verifyPasswordResetCode,
} from 'firebase/auth';
import { ArrowLeft, Check, CheckCircle2, Copy, Lock, Mail, MessageCircle } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import {
  auth,
  formatFriendlyFirebaseError,
  googleProvider,
} from '../lib/firebase';
import {
  createInitialMemberRecords,
  getMemberProfile,
} from '../services/firestoreService';
import { ProgramSettings } from '../types/loyalty';
import { renderWhatsappMessageTemplate } from '../utils/businessProfile';
import {
  normalizeReferralCode,
  validateRegistrationInput,
} from '../utils/loyaltyRules';
import { buildMemberIdShareWhatsappUrl } from '../utils/operationsEngine';
import { checkOperationAllowedByEmergencyControls } from '../utils/securityGuard';
import {
  ANTI_ENUMERATION_PASSWORD_RESET_MESSAGE,
  checkAuthThrottle,
  evaluateAntiBotCheck,
  getRemainingCooldownSeconds,
  recordAuthThrottleAttempt,
} from '../utils/authThrottle';

const PENDING_REF_KEY = 'dulzara_pending_ref';

function PostRegistrationSuccessCard({
  displayName,
  memberCode,
  settings,
  onContinue,
}: {
  displayName: string;
  memberCode: string;
  settings: ProgramSettings;
  onContinue: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const firstName = displayName.split(' ')[0] || displayName;
  const shareUrl = buildMemberIdShareWhatsappUrl({
    dulzaraWhatsapp: settings.whatsappNumber,
    displayName,
    memberCode,
    brandName: settings.brandName,
    storeName: settings.storeName,
    messageTemplate: settings.whatsappDefaultMemberIdMessage,
  });
  const showWhatsappShare =
    settings.whatsappEnabled !== false && Boolean(settings.whatsappNumber?.trim());
  const welcomeCopy = renderWhatsappMessageTemplate(
    settings.welcomeSubtitle ||
      'Tu tarjeta {{marca}} ya está activa. Comparte tu ID por WhatsApp para que acreditemos tus compras fácilmente.',
    {
      marca: settings.brandName,
      tienda: settings.storeName || 'Dulzara Store',
      nombre: displayName,
      codigo: memberCode,
    }
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(memberCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-5 text-center">
      <div className="w-12 h-12 rounded-2xl bg-[#FCE8F1] text-[#C8437B] mx-auto flex items-center justify-center">
        <CheckCircle2 className="w-6 h-6" strokeWidth={2} aria-hidden="true" />
      </div>

      <div className="space-y-1.5">
        <h2 className="font-display text-2xl font-semibold text-[#3A1B12]">
          ¡Bienvenida, <span className="italic text-[#C8437B]">{firstName}</span>!
        </h2>
        <p className="text-sm text-[#765A51] leading-relaxed">{welcomeCopy}</p>
      </div>

      <div className="dulzara-points-card rounded-2xl p-4 flex items-center justify-between gap-3 text-left">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#A43868]">
            Tu ID único de miembro
          </p>
          <p className="font-display text-xl font-semibold text-[#3A1B12] mt-0.5 tabular-nums">
            {memberCode}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="dulzara-btn-white min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />
              Copiado
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
              Copiar ID
            </>
          )}
        </button>
      </div>

      <div className="space-y-2.5 pt-1">
        {showWhatsappShare && (
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <MessageCircle className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
            Enviar mi ID por WhatsApp
          </a>
        )}
        <button
          type="button"
          onClick={onContinue}
          className="dulzara-btn-outline w-full min-h-[46px] px-5 py-2.5 rounded-full text-sm font-semibold cursor-pointer"
        >
          Ir a Mi Dulzara
        </button>
      </div>
    </div>
  );
}

function AuthShell({
  title,
  subtitle,
  wide = false,
  children,
}: {
  title: string;
  subtitle: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const { settings } = useAuth();
  return (
    <div className="min-h-screen bg-[#FFFBF8] text-[#3A1B12] flex flex-col">
      <header className="border-b border-[#F1E3DC] bg-[#FFFBF8]/92 backdrop-blur-sm">
        <div className="max-w-[1100px] mx-auto px-5 sm:px-8 h-15 sm:h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="Dulzara Rewards Inicio">
            <BrandMark logoUrl={settings.logoUrl} brandName={settings.brandName} compact />
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 min-h-[44px] px-2 text-sm font-semibold text-[#765A51] hover:text-[#3A1B12] transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.9} aria-hidden="true" />
            Inicio
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-5 py-8 sm:py-12">
        <div
          className={`w-full ${
            wide ? 'max-w-lg' : 'max-w-md'
          } dulzara-card rounded-[28px] overflow-hidden`}
        >
          <div className="px-6 sm:px-8 pt-7 pb-6 border-b border-[#F1E3DC] bg-gradient-to-br from-[#FCE8F1] via-[#FFF4EC] to-[#FFFBF8]">
            <h1 className="font-display text-[1.6rem] sm:text-[1.85rem] font-semibold text-[#3A1B12] leading-snug">
              {title}
            </h1>
            <p className="text-sm text-[#765A51] leading-relaxed mt-1.5">
              {subtitle}
            </p>
          </div>

          <div className="p-6 sm:p-8 bg-white">{children}</div>
        </div>
      </main>
    </div>
  );
}

function GoogleButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="dulzara-btn-outline w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-full text-sm font-semibold disabled:opacity-60 cursor-pointer"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.88-3c-1.07.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.11-6.7-4.95H1.29v3.1A12 12 0 0 0 12 24Z"
        />
        <path
          fill="#FBBC05"
          d="M5.3 14.29A7.2 7.2 0 0 1 4.92 12c0-.79.14-1.56.38-2.29v-3.1H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4.01-3.1Z"
        />
        <path
          fill="#EA4335"
          d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4.01 3.1c.94-2.84 3.58-4.95 6.7-4.95Z"
        />
      </svg>
      <span>{label}</span>
    </button>
  );
}

const INPUT_CLASS =
  'w-full min-h-[46px] px-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-medium text-[#3A1B12] placeholder:text-[#A88D84] focus:outline-none focus:border-[#C8437B] focus:bg-white transition-colors';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isAdmin, memberLoading, needsOnboarding, settings, refreshMemberData } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const from =
    (location.state as { from?: string } | null)?.from || '/mi-dulzara';

  useEffect(() => {
    if (!user || memberLoading) return;
    if (isAdmin && (from === '/admin' || needsOnboarding)) {
      navigate('/admin', { replace: true });
    } else if (!needsOnboarding) {
      navigate(from, { replace: true });
    } else {
      navigate('/completar-registro', { replace: true });
    }
  }, [user, isAdmin, memberLoading, needsOnboarding, navigate, from]);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Ingresa tu correo electrónico y contraseña.');
      return;
    }
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      await refreshMemberData();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError('');
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
      await refreshMemberData();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={settings.welcomeTitle?.trim() || '¡Holiii de nuevo!'}
      subtitle={`Ingresa a ${settings.brandName} para ver tus DulziPoints y beneficios.`}
    >
      <GoogleButton
        label="Continuar con Google"
        disabled={submitting}
        onClick={handleGoogleLogin}
      />

      <div className="my-5 flex items-center gap-3 text-xs font-semibold text-[#9E7C70]">
        <span className="h-px flex-1 bg-[#F2DFD5]" />
        <span>o con tu correo</span>
        <span className="h-px flex-1 bg-[#F2DFD5]" />
      </div>

      <form onSubmit={handleEmailLogin} className="space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="block text-sm font-bold text-[#3B180A] mb-1.5">
            Correo electrónico
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="tu@correo.com"
            className={INPUT_CLASS}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="login-password" className="block text-sm font-bold text-[#3B180A]">
              Contraseña
            </label>
            <Link
              to="/recuperar"
              className="text-xs font-bold text-[#D44785] hover:underline"
            >
              ¿La olvidaste?
            </Link>
          </div>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className={INPUT_CLASS}
          />
        </div>

        {error && (
          <p role="alert" className="text-xs font-bold text-[#3B180A] bg-[#FFF0E4] border border-[#F8D3BA] rounded-2xl px-4 py-3">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="dulzara-btn-cocoa dulzara-cta-shine w-full min-h-[48px] py-2.5 px-5 rounded-full text-sm font-semibold disabled:opacity-60 cursor-pointer"
        >
          {submitting ? 'Ingresando...' : 'Entrar a Mi Dulzara'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-[#765A51]">
        ¿Primera vez aquí?{' '}
        <Link to="/registro" className="font-semibold text-[#C8437B] hover:underline">
          Crea tu tarjeta gratis
        </Link>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, needsOnboarding, settings, refreshMemberData } = useAuth();

  const initialRef = normalizeReferralCode(
    searchParams.get('ref') || sessionStorage.getItem(PENDING_REF_KEY) || ''
  );

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [password, setPassword] = useState('');
  const [referredByCode, setReferredByCode] = useState(initialRef);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [formMountedAtMs] = useState<number>(() => Date.now());
  const [registeredMember, setRegisteredMember] = useState<{
    displayName: string;
    memberCode: string;
  } | null>(null);

  useEffect(() => {
    const queryRef = normalizeReferralCode(searchParams.get('ref') || '');
    if (queryRef) {
      sessionStorage.setItem(PENDING_REF_KEY, queryRef);
      setReferredByCode(queryRef);
    }
  }, [searchParams]);

  useEffect(() => {
    if (registeredMember) return;
    if (user && !needsOnboarding) {
      navigate('/mi-dulzara', { replace: true });
    } else if (user && needsOnboarding) {
      navigate('/completar-registro', { replace: true });
    }
  }, [user, needsOnboarding, navigate, registeredMember]);

  const registrationGuard = checkOperationAllowedByEmergencyControls(settings, 'registration');

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError('');

    const botCheck = evaluateAntiBotCheck({
      honeypotValue: honeypot,
      formMountedAtMs,
      submittedAtMs: Date.now(),
    });
    if (!botCheck.allowed) {
      setSubmitError(botCheck.reason || 'Espera un momento e intenta nuevamente.');
      return;
    }

    const submitThrottle = checkAuthThrottle('register_submit', 'register');
    if (!submitThrottle.allowed) {
      setSubmitError(submitThrottle.message || 'Espera unos segundos antes de intentar nuevamente.');
      return;
    }

    if (!registrationGuard.allowed) {
      setSubmitError(
        registrationGuard.reason || 'Los nuevos registros están pausados temporalmente.'
      );
      return;
    }

    const validation = validateRegistrationInput({
      displayName,
      email,
      whatsapp,
      password,
      requirePassword: true,
      referredByCode,
      acceptedTerms,
    });

    setFieldErrors(validation.errors);
    if (!validation.valid) return;

    recordAuthThrottleAttempt('register_submit', 'register');
    setSubmitting(true);
    let authUserCreated = false;
    try {
      const cred = await createUserWithEmailAndPassword(
        auth,
        email.trim().toLowerCase(),
        password
      );
      authUserCreated = true;
      await updateProfile(cred.user, { displayName: displayName.trim() }).catch(() => undefined);
      const created = await createInitialMemberRecords({
        uid: cred.user.uid,
        displayName: displayName.trim(),
        email: email.trim().toLowerCase(),
        whatsapp: validation.normalizedWhatsapp,
        marketingOptIn,
        referredByCode: validation.normalizedReferralCode || undefined,
        termsVersion: settings.termsVersion,
      });
      // Send initial verification email once and start 60s resend cooldown to protect Spark daily quota
      recordAuthThrottleAttempt('verify_email', cred.user.uid);
      await sendEmailVerification(cred.user).catch(() => undefined);
      sessionStorage.removeItem(PENDING_REF_KEY);
      setRegisteredMember({
        displayName: created.profile.displayName,
        memberCode: created.profile.memberCode,
      });
      await refreshMemberData();
    } catch (err) {
      if (authUserCreated) {
        // Resilient recovery: Auth account exists; let member complete Firestore profile on /completar-registro without deleting account
        setSubmitError(
          'Tu cuenta de acceso ya fue creada, pero hubo una interrupción al guardar tu perfil. Te llevaremos a completar tu registro con esta misma cuenta.'
        );
        window.setTimeout(() => {
          navigate('/completar-registro', { replace: true });
        }, 1200);
      } else {
        setSubmitError(formatFriendlyFirebaseError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleRegister = async () => {
    setSubmitError('');
    if (referredByCode.trim()) {
      sessionStorage.setItem(PENDING_REF_KEY, normalizeReferralCode(referredByCode));
    }
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const existing = await getMemberProfile(cred.user.uid).catch(() => null);
      await refreshMemberData();
      if (!existing) {
        navigate('/completar-registro', { replace: true });
      } else {
        navigate('/mi-dulzara', { replace: true });
      }
    } catch (err) {
      setSubmitError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (registeredMember) {
    return (
      <AuthShell
        title="¡Tu tarjeta está lista!"
        subtitle="Comparte tu ID por WhatsApp con Dulzara para sumar tus puntos."
      >
        <PostRegistrationSuccessCard
          displayName={registeredMember.displayName}
          memberCode={registeredMember.memberCode}
          settings={settings}
          onContinue={() => navigate('/mi-dulzara', { replace: true })}
        />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      wide
      title="Crea tu tarjeta Dulzara"
      subtitle="Es gratis y toma menos de un minuto empezar a sumar puntos."
    >
      {!registrationGuard.allowed && (
        <div
          role="alert"
          className="mb-5 p-4 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]"
        >
          {registrationGuard.reason}
        </div>
      )}

      <GoogleButton
        label="Registrarse con Google"
        disabled={submitting || !registrationGuard.allowed}
        onClick={handleGoogleRegister}
      />

      <div className="my-5 flex items-center gap-3 text-xs font-semibold text-[#9E7C70]">
        <span className="h-px flex-1 bg-[#F2DFD5]" />
        <span>o con tu correo</span>
        <span className="h-px flex-1 bg-[#F2DFD5]" />
      </div>

      <form onSubmit={handleRegister} className="space-y-4" noValidate>
        {/* Invisible anti-bot honeypot field (zero friction for real customers) */}
        <div className="sr-only" aria-hidden="true">
          <label htmlFor="reg-company-website">Sitio web</label>
          <input
            id="reg-company-website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="reg-name" className="block text-sm font-bold text-[#3B180A] mb-1.5">
            Nombre completo
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Ej. Sofía Martínez"
            className={INPUT_CLASS}
          />
          {fieldErrors.displayName && (
            <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.displayName}</p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="reg-email" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              Correo electrónico
            </label>
            <input
              id="reg-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="tu@correo.com"
              className={INPUT_CLASS}
            />
            {fieldErrors.email && (
              <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.email}</p>
            )}
          </div>

          <div>
            <label htmlFor="reg-whatsapp" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              WhatsApp (Colombia)
            </label>
            <input
              id="reg-whatsapp"
              type="tel"
              autoComplete="tel"
              required
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="3001234567"
              className={INPUT_CLASS}
            />
            {fieldErrors.whatsapp && (
              <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.whatsapp}</p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="reg-password" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              Contraseña (mín. 8)
            </label>
            <input
              id="reg-password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Crea una contraseña"
              className={INPUT_CLASS}
            />
            {fieldErrors.password && (
              <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.password}</p>
            )}
          </div>

          <div>
            <label htmlFor="reg-ref" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              Código Besties (opcional)
            </label>
            <input
              id="reg-ref"
              type="text"
              value={referredByCode}
              onChange={(e) => setReferredByCode(e.target.value.toUpperCase())}
              placeholder="BESTIE-X7K92"
              className={INPUT_CLASS}
            />
            <p className="mt-1 text-[11px] text-[#765A51] leading-snug">
              Para beneficio de 1ª compra. Después puedes agregar todas tus Besties desde Mi Dulzara.
            </p>
            {fieldErrors.referredByCode && (
              <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.referredByCode}</p>
            )}
          </div>
        </div>

        {/* Required Terms & Privacy */}
        <div className="pt-3 space-y-3 border-t border-[#F2DFD5]">
          <label className="flex items-start gap-3 text-xs text-[#3B180A] cursor-pointer">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded accent-[#D44785]"
            />
            <span className="leading-relaxed">
              Acepto los{' '}
              <Link to="/terminos" className="underline font-bold text-[#D44785]">
                Términos del programa
              </Link>{' '}
              y la{' '}
              <Link to="/privacidad" className="underline font-bold text-[#D44785]">
                Política de privacidad
              </Link>
              .
            </span>
          </label>
          {fieldErrors.acceptedTerms && (
            <p className="text-xs font-bold text-[#C75930]">{fieldErrors.acceptedTerms}</p>
          )}

          <label className="flex items-start gap-3 text-xs text-[#785447] cursor-pointer">
            <input
              type="checkbox"
              checked={marketingOptIn}
              onChange={(e) => setMarketingOptIn(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded accent-[#D44785]"
            />
            <span className="leading-relaxed">
              <strong className="font-bold text-[#3B180A]">Opcional:</strong>{' '}
              Deseo recibir promociones y novedades por WhatsApp o correo.
            </span>
          </label>
        </div>

        {submitError && (
          <p role="alert" className="text-xs font-bold text-[#3B180A] bg-[#FFF0E4] border border-[#F8D3BA] rounded-2xl px-4 py-3">
            {submitError}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || !registrationGuard.allowed}
          className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] py-2.5 px-5 rounded-full text-sm font-semibold disabled:opacity-60 cursor-pointer"
        >
          {submitting ? 'Creando tu tarjeta...' : 'Crear mi tarjeta gratis'}
        </button>
      </form>

      <p className="mt-5 text-center text-sm text-[#765A51]">
        ¿Ya tienes cuenta?{' '}
        <Link to="/login" className="font-semibold text-[#C8437B] hover:underline">
          Inicia sesión aquí
        </Link>
      </p>
    </AuthShell>
  );
}

export function CompleteProfilePage() {
  const navigate = useNavigate();
  const { user, profile, authReady, settings, refreshMemberData, signOutUser } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [whatsapp, setWhatsapp] = useState('');
  const [referredByCode, setReferredByCode] = useState(
    normalizeReferralCode(sessionStorage.getItem(PENDING_REF_KEY) || '')
  );
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [completedMember, setCompletedMember] = useState<{
    displayName: string;
    memberCode: string;
  } | null>(null);

  useEffect(() => {
    if (user?.displayName && !displayName) {
      setDisplayName(user.displayName);
    }
  }, [user, displayName]);

  useEffect(() => {
    if (completedMember) return;
    if (authReady && !user) {
      navigate('/login', { replace: true });
    } else if (authReady && profile) {
      navigate('/mi-dulzara', { replace: true });
    }
  }, [authReady, user, profile, navigate, completedMember]);

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.email) return;
    setSubmitError('');

    const validation = validateRegistrationInput({
      displayName,
      email: user.email,
      whatsapp,
      requirePassword: false,
      referredByCode,
      acceptedTerms,
    });
    setFieldErrors(validation.errors);
    if (!validation.valid) return;

    setSubmitting(true);
    try {
      const created = await createInitialMemberRecords({
        uid: user.uid,
        displayName: displayName.trim(),
        email: user.email.toLowerCase(),
        whatsapp: validation.normalizedWhatsapp,
        marketingOptIn,
        referredByCode: validation.normalizedReferralCode || undefined,
        termsVersion: settings.termsVersion,
      });
      sessionStorage.removeItem(PENDING_REF_KEY);
      setCompletedMember({
        displayName: created.profile.displayName,
        memberCode: created.profile.memberCode,
      });
      await refreshMemberData();
    } catch (err) {
      setSubmitError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (completedMember) {
    return (
      <AuthShell
        title="¡Tu tarjeta está lista!"
        subtitle="Comparte tu ID por WhatsApp con Dulzara para sumar tus puntos."
      >
        <PostRegistrationSuccessCard
          displayName={completedMember.displayName}
          memberCode={completedMember.memberCode}
          settings={settings}
          onContinue={() => navigate('/mi-dulzara', { replace: true })}
        />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Completa tu perfil"
      subtitle="Solo falta tu WhatsApp para activar tu tarjeta Dulzara."
    >
      <form onSubmit={handleComplete} className="space-y-4" noValidate>
        <div>
          <label htmlFor="comp-name" className="block text-sm font-bold text-[#3B180A] mb-1.5">
            Nombre completo
          </label>
          <input
            id="comp-name"
            type="text"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className={INPUT_CLASS}
          />
          {fieldErrors.displayName && (
            <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.displayName}</p>
          )}
        </div>

        <div>
          <label htmlFor="comp-whatsapp" className="block text-sm font-bold text-[#3B180A] mb-1.5">
            Número de WhatsApp
          </label>
          <input
            id="comp-whatsapp"
            type="tel"
            required
            value={whatsapp}
            onChange={(e) => setWhatsapp(e.target.value)}
            placeholder="3001234567"
            className={INPUT_CLASS}
          />
          {fieldErrors.whatsapp && (
            <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.whatsapp}</p>
          )}
        </div>

        <div>
          <label htmlFor="comp-ref" className="block text-sm font-bold text-[#3B180A] mb-1.5">
            Código Besties (opcional)
          </label>
          <input
            id="comp-ref"
            type="text"
            value={referredByCode}
            onChange={(e) => setReferredByCode(e.target.value.toUpperCase())}
            placeholder="BESTIE-X7K92"
            className={INPUT_CLASS}
          />
          <p className="mt-1 text-[11px] text-[#765A51] leading-snug">
            Para beneficio de 1ª compra. Después podrás conectar con todas tus Besties en Mi Dulzara.
          </p>
          {fieldErrors.referredByCode && (
            <p className="mt-1 text-xs font-bold text-[#C75930]">{fieldErrors.referredByCode}</p>
          )}
        </div>

        <div className="pt-3 space-y-3 border-t border-[#F2DFD5]">
          <label className="flex items-start gap-3 text-xs text-[#3B180A] cursor-pointer">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded accent-[#D44785]"
            />
            <span>
              Acepto los{' '}
              <Link to="/terminos" className="underline font-bold text-[#D44785]">
                Términos del programa
              </Link>{' '}
              y la{' '}
              <Link to="/privacidad" className="underline font-bold text-[#D44785]">
                Política de privacidad
              </Link>
              .
            </span>
          </label>
          {fieldErrors.acceptedTerms && (
            <p className="text-xs font-bold text-[#C75930]">{fieldErrors.acceptedTerms}</p>
          )}

          <label className="flex items-start gap-3 text-xs text-[#785447] cursor-pointer">
            <input
              type="checkbox"
              checked={marketingOptIn}
              onChange={(e) => setMarketingOptIn(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded accent-[#D44785]"
            />
            <span>
              <strong className="font-bold text-[#3B180A]">Opcional:</strong>{' '}
              Deseo recibir novedades y promociones de Dulzara.
            </span>
          </label>
        </div>

        {submitError && (
          <p role="alert" className="text-xs font-bold text-[#3B180A] bg-[#FFF0E4] border border-[#F8D3BA] rounded-2xl px-4 py-3">
            {submitError}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="dulzara-btn-berry w-full min-h-[48px] py-2.5 px-4 rounded-2xl text-sm font-bold disabled:opacity-60 cursor-pointer"
        >
          {submitting ? 'Guardando...' : 'Activar Mi Dulzara'}
        </button>

        <button
          type="button"
          onClick={() => void signOutUser()}
          className="w-full min-h-[40px] py-2 text-xs font-semibold text-[#785447] hover:text-[#3B180A] transition-colors cursor-pointer"
        >
          Cerrar sesión y usar otra cuenta
        </button>
      </form>
    </AuthShell>
  );
}

export function RecoverPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(() =>
    getRemainingCooldownSeconds('password_reset', 'global')
  );

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds(getRemainingCooldownSeconds('password_reset', 'global'));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    const throttle = checkAuthThrottle('password_reset', 'global');
    if (!throttle.allowed) {
      setCooldownSeconds(throttle.remainingSeconds);
      setError(throttle.message || 'Espera antes de solicitar otro correo.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }

    setSubmitting(true);
    try {
      auth.languageCode = 'es';
      try {
        await sendPasswordResetEmail(auth, cleanEmail, {
          url: `${window.location.origin}/login`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('unauthorized-continue-uri') ||
          msg.includes('invalid-continue-uri')
        ) {
          await sendPasswordResetEmail(auth, cleanEmail);
        } else if (msg.includes('auth/user-not-found')) {
          // Strict anti-enumeration: show identical confirmation without revealing registered emails
        } else {
          throw err;
        }
      }
      recordAuthThrottleAttempt('password_reset', 'global');
      setCooldownSeconds(getRemainingCooldownSeconds('password_reset', 'global'));
      setSent(true);
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Recuperar acceso"
      subtitle="Te enviaremos un enlace seguro a tu correo para crear una nueva contraseña en Dulzara."
    >
      {sent ? (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl dulzara-mint-card text-sm text-[#3B180A] flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#1B7448] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold mb-1">Solicitud procesada</p>
              <p className="text-xs text-[#785447] leading-relaxed">
                {ANTI_ENUMERATION_PASSWORD_RESET_MESSAGE}
              </p>
            </div>
          </div>
          {cooldownSeconds > 0 ? (
            <p className="text-center text-xs text-[#765A51] tabular-nums">
              Podrás solicitar otro enlace en {cooldownSeconds}s.
            </p>
          ) : (
            <button
              type="button"
              onClick={() => setSent(false)}
              className="dulzara-btn-outline w-full min-h-[44px] py-2.5 px-4 rounded-2xl text-xs font-bold cursor-pointer"
            >
              Enviar otro correo de recuperación
            </button>
          )}
          <Link
            to="/login"
            className="dulzara-btn-cocoa block w-full text-center min-h-[48px] py-3 px-4 rounded-2xl text-sm font-bold"
          >
            Volver a iniciar sesión
          </Link>
        </div>
      ) : (
        <form onSubmit={handleReset} className="space-y-4" noValidate>
          <div>
            <label htmlFor="recover-email" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              Correo electrónico registrado
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#D44785] absolute left-4 top-3.5" aria-hidden="true" />
              <input
                id="recover-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tu@correo.com"
                className={`${INPUT_CLASS} pl-11`}
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs font-bold text-[#3B180A] bg-[#FFF0E4] border border-[#F8D3BA] rounded-2xl px-4 py-3">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || cooldownSeconds > 0}
            className="dulzara-btn-cocoa w-full min-h-[48px] py-2.5 px-4 rounded-2xl text-sm font-bold disabled:opacity-60 cursor-pointer tabular-nums"
          >
            {submitting
              ? 'Enviando...'
              : cooldownSeconds > 0
                ? `Espera ${cooldownSeconds}s para solicitar otro enlace`
                : 'Enviar enlace seguro'}
          </button>

          <p className="text-center text-sm text-[#785447]">
            <Link to="/login" className="font-bold text-[#D44785] hover:underline">
              Volver a iniciar sesión
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}

/**
 * Branded Dulzara handler for Firebase Auth email links (/auth/action).
 * Supports password reset and email verification showing ONLY the user's own email.
 */
export function AuthActionPage() {
  const [searchParams] = useSearchParams();
  const mode = searchParams.get('mode') || '';
  const oobCode = searchParams.get('oobCode') || '';

  const [status, setStatus] = useState<'loading' | 'ready' | 'done' | 'error'>('loading');
  const [targetEmail, setTargetEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const initAction = async () => {
      if (!oobCode || (mode !== 'resetPassword' && mode !== 'verifyEmail')) {
        if (active) {
          setError('Este enlace de seguridad no es válido o está incompleto.');
          setStatus('error');
        }
        return;
      }

      try {
        if (mode === 'resetPassword') {
          const email = await verifyPasswordResetCode(auth, oobCode);
          if (active) {
            setTargetEmail(email);
            setStatus('ready');
          }
        } else if (mode === 'verifyEmail') {
          await applyActionCode(auth, oobCode);
          if (active) {
            setStatus('done');
          }
        }
      } catch {
        if (active) {
          setError('Este enlace expiró o ya fue utilizado. Solicita uno nuevo desde Dulzara.');
          setStatus('error');
        }
      }
    };

    void initAction();
    return () => {
      active = false;
    };
  }, [mode, oobCode]);

  const handleConfirmPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword.length < 8) {
      setError('Tu nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden. Verifícalas e intenta de nuevo.');
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      setStatus('done');
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    mode === 'verifyEmail' ? 'Verificación de correo' : 'Nueva contraseña Dulzara';
  const subtitle =
    mode === 'verifyEmail'
      ? 'Confirmando tu correo electrónico en Dulzara Rewards.'
      : 'Crea una nueva contraseña segura para volver a entrar a tu cuenta.';

  return (
    <AuthShell title={title} subtitle={subtitle}>
      {status === 'loading' && (
        <p className="text-sm text-[#765A51] text-center py-6">
          Verificando tu enlace seguro...
        </p>
      )}

      {status === 'error' && (
        <div className="space-y-4">
          <p
            role="alert"
            className="text-xs font-bold text-[#3B180A] bg-[#FFF0E4] border border-[#F8D3BA] rounded-2xl px-4 py-3"
          >
            {error}
          </p>
          <Link
            to="/recuperar"
            className="dulzara-btn-cocoa block w-full text-center min-h-[48px] py-3 px-4 rounded-2xl text-sm font-bold"
          >
            Solicitar un nuevo enlace
          </Link>
        </div>
      )}

      {status === 'done' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl dulzara-mint-card text-sm text-[#3B180A] flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#1B7448] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold mb-1">
                {mode === 'verifyEmail'
                  ? '¡Correo verificado!'
                  : '¡Contraseña actualizada!'}
              </p>
              <p className="text-xs text-[#785447] leading-relaxed">
                {mode === 'verifyEmail'
                  ? 'Tu correo ya quedó confirmado en Dulzara Rewards.'
                  : 'Ya puedes ingresar a tu cuenta Dulzara con tu nueva contraseña.'}
              </p>
            </div>
          </div>
          <Link
            to="/login"
            className="dulzara-btn-berry block w-full text-center min-h-[48px] py-3 px-4 rounded-full text-sm font-semibold"
          >
            Iniciar sesión en Dulzara
          </Link>
        </div>
      )}

      {status === 'ready' && mode === 'resetPassword' && (
        <form onSubmit={handleConfirmPassword} className="space-y-4" noValidate>
          <div className="p-3.5 rounded-2xl bg-[#FFF7F3] border border-[#F1E3DC] text-xs text-[#765A51]">
            Cuenta:{' '}
            <strong className="font-bold text-[#3A1B12]">{targetEmail}</strong>
          </div>

          <div>
            <label htmlFor="new-pwd" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              Nueva contraseña (mín. 8 caracteres)
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#D44785] absolute left-4 top-3.5" aria-hidden="true" />
              <input
                id="new-pwd"
                type="password"
                autoComplete="new-password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Crea tu nueva contraseña"
                className={`${INPUT_CLASS} pl-11`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="confirm-pwd" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              Confirmar contraseña
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#D44785] absolute left-4 top-3.5" aria-hidden="true" />
              <input
                id="confirm-pwd"
                type="password"
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repite tu nueva contraseña"
                className={`${INPUT_CLASS} pl-11`}
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs font-bold text-[#3B180A] bg-[#FFF0E4] border border-[#F8D3BA] rounded-2xl px-4 py-3">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] py-2.5 px-5 rounded-full text-sm font-semibold disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Guardando...' : 'Guardar nueva contraseña'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
