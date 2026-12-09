import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import { formatCop, LEGAL_DOC_VERSION } from '../utils/loyaltyRules';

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
              {kicker} · Versión {LEGAL_DOC_VERSION}
            </p>
            <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold text-[#3B180A]">
              {title}
            </h1>
          </div>

          <div className="p-6 sm:p-9 bg-white">
            <div className="p-4 rounded-2xl dulzara-honey-card text-xs font-medium text-[#3B180A] leading-relaxed mb-7">
              Borrador informativo adaptado al contexto colombiano (Ley 1581 de 2012 y Estatuto del Consumidor Ley 1480 de 2011), sujeto a revisión jurídica definitiva por Dulzara antes del lanzamiento masivo.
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
  return (
    <LegalLayout title="Términos y condiciones de Dulzara Rewards" kicker="Programa de fidelización">
      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          1. Naturaleza del programa e independencia de la tienda
        </h2>
        <p>
          Dulzara Rewards es el club gratuito de fidelización de Dulzara (Barranquilla, Colombia). La inscripción es voluntaria y no constituye requisito para consultar o comprar productos en nuestra tienda principal ({settings.storeUrl}) ni en nuestros canales de WhatsApp.
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          2. Acumulación y vigencia de DulziPoints
        </h2>
        <p>
          Los DulziPoints se calculan en valores enteros sobre el subtotal efectivamente pagado en productos elegibles ({formatCop(settings.copPerPoint, true)} = 1 DulziPoint; equivalencia de {formatCop(settings.copValuePerPoint, true)} por punto). No otorgan puntos los domicilios, montos cubiertos con puntos, pedidos cancelados o devoluciones. Los puntos permanecen pendientes hasta la validación de pago y entrega, y tienen una vigencia inicial de {settings.pointsExpirationDays} días calendario.
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          3. Condiciones de canje
        </h2>
        <p>
          Los DulziPoints no son convertibles en dinero en efectivo, no son transferibles entre cuentas y no aplican para el pago de domicilios. El canje requiere un mínimo de {settings.minRedeemPoints} puntos disponibles en compras elegibles desde {formatCop(settings.minRedeemOrderCop, true)}, con un tope máximo del {settings.maxRedeemDiscountPercent}% sobre el subtotal elegible. Siempre se descontarán primero los puntos más próximos a vencer.
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          4. Programa de referidos Dulzara Besties
        </h2>
        <p>
          Las recompensas de Dulzara Besties dependen exclusivamente de compras comerciales reales, pagadas, validadas y entregadas desde {formatCop(settings.referralMinOrderCop, true)} antes del descuento de referido. No se permiten autorreferidos ni cuentas duplicadas. Los cambios futuros a las condiciones económicas del programa no afectarán retroactivamente los puntos ya disponibles legítimamente adquiridos.
        </p>
      </section>
    </LegalLayout>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout title="Política de privacidad y tratamiento de datos personales" kicker="Protección de datos · Colombia">
      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          1. Finalidad del tratamiento de datos
        </h2>
        <p>
          En cumplimiento de la Ley 1581 de 2012 y el Decreto 1377 de 2013 de la República de Colombia, Dulzara recolecta únicamente los datos estrictamente necesarios para gestionar tu cuenta en Dulzara Rewards: nombre, correo electrónico, número de WhatsApp y, opcionalmente, código de referido, preferencias de belleza y fecha de cumpleaños (esta última exclusivamente si deseas participar en detalles o beneficios de cumpleaños cuando estén habilitados).
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          2. Autorización independiente para comunicaciones comerciales
        </h2>
        <p>
          La autorización para recibir mensajes promocionales, recomendaciones o novedades por WhatsApp o correo electrónico es totalmente opcional e independiente de tu pertenencia al club. Puedes activarla o revocarla en cualquier momento desde Mi Dulzara &gt; Perfil.
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          3. Seguridad y aislamiento de la información
        </h2>
        <p>
          Tus datos personales se almacenan en una base de datos independiente dedicada exclusivamente a Dulzara Rewards con reglas de acceso restrictivas: ninguna otra clienta puede consultar tu correo, tu teléfono, tus compras ni tu saldo.
        </p>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold text-[#3B180A] mb-2">
          4. Derechos de consulta, corrección y supresión
        </h2>
        <p>
          Puedes consultar y actualizar tus datos directamente en la sección Perfil, o registrar una solicitud formal de eliminación de cuenta y supresión de datos personales. Las solicitudes quedan auditadas para atención oportuna dentro de los términos legales vigentes en Colombia.
        </p>
      </section>
    </LegalLayout>
  );
}
