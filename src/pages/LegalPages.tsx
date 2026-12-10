import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import { LEGAL_DOC_VERSION } from '../utils/loyaltyRules';
import {
  formatInternationalWhatsappDisplay,
  isPlaceholderWhatsappNumber,
  resolvePublicBusinessHours,
} from '../utils/businessProfile';
import { buildDynamicTermsSections } from '../utils/dynamicProgramCopy';

function LegalLayout({
  title,
  kicker,
  children,
}: {
  title: string;
  kicker: string;
  children: React.ReactNode;
}) {
  const { settings } = useAuth();
  const activeVersion = settings.termsVersion || LEGAL_DOC_VERSION;
  return (
    <div className="min-h-screen bg-[#FFF9F5] text-[#3B180A]">
      <header className="border-b border-[#F2DFD5] bg-[#FFF9F5]/95 backdrop-blur-md">
        <div className="max-w-[1100px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/">
            <BrandMark logoUrl={settings.logoUrl} brandName={settings.brandName} compact />
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 min-h-[44px] px-2 text-sm font-bold text-[#785447] hover:text-[#3B180A] transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
            Volver al inicio
          </Link>
        </div>
      </header>

      <main className="max-w-[780px] mx-auto px-5 sm:px-8 py-8 sm:py-12">
        <article className="dulzara-card rounded-[28px] overflow-hidden">
          <div className="bg-gradient-to-br from-[#FDE5F0] via-[#FFF0E4] to-[#FFF9F5] px-6 sm:px-9 py-7 border-b border-[#F2DFD5]">
            <p className="text-xs font-extrabold text-[#D44785] mb-1.5">
              {kicker} · Versión {activeVersion} (Configuración v{settings.version || 1})
            </p>
            <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold text-[#3B180A]">
              {title}
            </h1>
          </div>

          <div className="p-6 sm:p-9 bg-white">
            <div className="p-4 rounded-2xl dulzara-honey-card text-xs font-medium text-[#3B180A] leading-relaxed mb-7">
              Documento informativo adaptado al contexto colombiano (Ley 1581 de 2012 y Estatuto del Consumidor Ley 1480 de 2011). Los valores económicos se sincronizan automáticamente con las reglas vigentes de {settings.brandName}.
            </div>
            <div className="space-y-6 text-sm text-[#785447] leading-relaxed">
              {children}
            </div>
          </div>
        </article>
      </main>
    </div>
  );
}

export function TermsPage() {
  const { settings } = useAuth();
  const sections = buildDynamicTermsSections(settings);

  return (
    <LegalLayout
      title={`Términos y condiciones de ${settings.brandName}`}
      kicker="Programa de fidelización"
    >
      {sections.map((section) => (
        <section key={section.id} className="space-y-2.5">
          <h2 className="font-display text-lg font-bold text-[#3B180A]">
            {section.title}
          </h2>
          {section.paragraphs.map((paragraph, idx) => (
            <p key={idx}>{paragraph}</p>
          ))}
          {section.bullets && section.bullets.length > 0 && (
            <ul className="space-y-1.5 pl-4 list-disc text-[#5C3A2E]">
              {section.bullets.map((bullet, idx) => (
                <li key={idx} className="leading-relaxed">
                  {bullet}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </LegalLayout>
  );
}

export function PrivacyPage() {
  const { settings } = useAuth();
  const legalEntity = settings.legalEntityName || 'Dulzara';
  const cityText = settings.businessCity ? ` (${settings.businessCity})` : '';
  const hasWhatsapp =
    settings.whatsappEnabled !== false &&
    Boolean(settings.whatsappNumber) &&
    !isPlaceholderWhatsappNumber(settings.whatsappNumber);
  const hasSupportEmail = settings.supportEmailEnabled !== false && Boolean(settings.supportEmail);
  const commercialContact = settings.commercialEmail || settings.emailReplyTo || '';
  const hoursDisplay = resolvePublicBusinessHours(settings);

  return (
    <LegalLayout
      title={`Política de privacidad y tratamiento de datos personales de ${settings.brandName}`}
      kicker="Protección de datos · Colombia"
    >
      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          1. Responsable y finalidad del tratamiento de datos
        </h2>
        <p>
          En cumplimiento de la Ley 1581 de 2012 y el Decreto 1377 de 2013 de la República de Colombia, {legalEntity}
          {cityText} recolecta únicamente los datos estrictamente necesarios para gestionar tu cuenta en{' '}
          {settings.brandName}: nombre, correo electrónico, número de WhatsApp y, opcionalmente, código de referido, preferencias de belleza y fecha de cumpleaños (esta última exclusivamente si deseas participar en detalles o beneficios de cumpleaños cuando estén habilitados).
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          2. Autorización independiente para comunicaciones comerciales
        </h2>
        <p>
          La autorización para recibir mensajes promocionales, recomendaciones o novedades por WhatsApp o correo electrónico es totalmente opcional e independiente de tu pertenencia al club. Puedes activarla o revocarla en cualquier momento desde Mi Dulzara &gt; Perfil o mediante el enlace de cancelación incluido en cada correo comercial.
          {commercialContact ? ` Correo para comunicaciones comerciales: ${commercialContact}.` : ''}
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          3. Seguridad y aislamiento de la información
        </h2>
        <p>
          Tus datos personales se almacenan en una base de datos independiente dedicada exclusivamente a {settings.brandName} con reglas de acceso restrictivas: ninguna otra clienta puede consultar tu correo, tu teléfono, tus compras ni tu saldo.
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          4. Derechos de consulta, corrección, supresión y contacto
        </h2>
        <p>
          Puedes consultar y actualizar tus datos directamente en la sección Perfil, o registrar una solicitud formal de eliminación de cuenta y supresión de datos personales. Las solicitudes quedan auditadas para atención oportuna dentro de los términos legales vigentes en Colombia.
        </p>
        {(hasSupportEmail ||
          hasWhatsapp ||
          hoursDisplay.visible ||
          Boolean(hoursDisplay.availabilityMessage)) && (
          <ul className="mt-3 space-y-1.5 pl-4 list-disc text-[#5C3A2E]">
            {hasSupportEmail && (
              <li>Correo de atención y habeas data: {settings.supportEmail}</li>
            )}
            {hasWhatsapp && (
              <li>WhatsApp oficial: {formatInternationalWhatsappDisplay(settings.whatsappNumber)}</li>
            )}
            {hoursDisplay.visible && hoursDisplay.summaryText && (
              <li>
                {hoursDisplay.is24h
                  ? `Disponibilidad de atención: ${hoursDisplay.summaryText}`
                  : `Horarios de atención: ${hoursDisplay.summaryText}`}
              </li>
            )}
            {hoursDisplay.availabilityMessage && <li>{hoursDisplay.availabilityMessage}</li>}
          </ul>
        )}
      </section>

      {settings.privacyCustomPolicyNote && settings.privacyCustomPolicyNote.trim() && (
        <section>
          <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
            5. Notas adicionales de privacidad
          </h2>
          {settings.privacyCustomPolicyNote
            .trim()
            .split(/\n{2,}/)
            .map((para, idx) => (
              <p key={idx} className={idx > 0 ? 'mt-2' : undefined}>
                {para.trim()}
              </p>
            ))}
        </section>
      )}
    </LegalLayout>
  );
}
