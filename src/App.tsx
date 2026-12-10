import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ServiceStatusBanner } from './components/ServiceStatusBanner';
import { AuthProvider } from './context/AuthContext';
import { LandingPage } from './pages/LandingPage';

// Lazy-load secondary routes to keep initial landing page JS bundle lightweight
const LoginPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.RegisterPage }))
);
const CompleteProfilePage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.CompleteProfilePage }))
);
const RecoverPasswordPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.RecoverPasswordPage }))
);
const AuthActionPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.AuthActionPage }))
);
const TermsPage = lazy(() =>
  import('./pages/LegalPages').then((m) => ({ default: m.TermsPage }))
);
const PrivacyPage = lazy(() =>
  import('./pages/LegalPages').then((m) => ({ default: m.PrivacyPage }))
);
const MemberDashboard = lazy(() =>
  import('./pages/MemberDashboard').then((m) => ({ default: m.MemberDashboard }))
);
const AdminPanel = lazy(() =>
  import('./pages/AdminPanel').then((m) => ({ default: m.AdminPanel }))
);
const UnsubscribePage = lazy(() =>
  import('./pages/UnsubscribePage').then((m) => ({ default: m.UnsubscribePage }))
);

function PageLoader() {
  return (
    <div className="min-h-screen bg-[#FFF9F5] flex flex-col items-center justify-center p-6 text-center gap-3">
      <img
        src="/assets/aistudio/Logotipo_Dulzara_con_estrella_rosa_3ca1dead.png"
        alt="Dulzara Rewards"
        referrerPolicy="no-referrer"
        className="h-16 w-auto object-contain"
      />
      <p className="text-sm font-medium text-[#785447]">Cargando tu club de puntos...</p>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <ServiceStatusBanner />
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/registro" element={<RegisterPage />} />
              <Route path="/completar-registro" element={<CompleteProfilePage />} />
              <Route path="/recuperar" element={<RecoverPasswordPage />} />
              <Route path="/auth/action" element={<AuthActionPage />} />
              <Route path="/comunicaciones/baja" element={<UnsubscribePage />} />
              <Route path="/terminos" element={<TermsPage />} />
              <Route path="/privacidad" element={<PrivacyPage />} />
              <Route path="/mi-dulzara/*" element={<MemberDashboard />} />
              <Route path="/admin/*" element={<AdminPanel />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
