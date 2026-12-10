import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './context/AuthContext';
import { LandingPage } from './pages/LandingPage';
import {
  AuthActionPage,
  CompleteProfilePage,
  LoginPage,
  RecoverPasswordPage,
  RegisterPage,
} from './pages/AuthPages';
import { PrivacyPage, TermsPage } from './pages/LegalPages';

// Lazy-load private member and admin bundles to keep public landing page fast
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
