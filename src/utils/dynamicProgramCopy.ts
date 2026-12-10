import { LoyaltyTier, ProgramSettings, RoundingMode } from '../types/loyalty';
import {
  formatInternationalWhatsappDisplay,
  getActiveSocialChannels,
  isPlaceholderWhatsappNumber,
  resolvePublicBusinessHours,
} from './businessProfile';
import {
  calculateEarnedPoints,
  calculatePointsCopValue,
  formatCop,
  formatPointsWord,
  getEffectiveTiers,
  isCampaignCurrentlyActive,
  normalizeProgramSettings,
} from './loyaltyRules';

export interface DynamicFaqItem {
  q: string;
  a: string;
}

export interface DynamicTermsSection {
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

export function formatPercentEs(value: number): string {
  const clean = Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
  return `${clean.toLocaleString('es-CO', { maximumFractionDigits: 2 })}%`;
}

export function getRoundingModeLabel(mode: RoundingMode = 'floor'): string {
  switch (mode) {
    case 'ceil':
      return 'redondeo hacia arriba';
    case 'round':
      return 'redondeo al entero más cercano';
    default:
      return 'redondeo hacia abajo';
  }
}

export function getEarnRateSummary(rawSettings: ProgramSettings): {
  pointsPerUnit: number;
  copPerPoint: number;
  globalMultiplier: number;
  cashbackPercent: number;
  label: string;
} {
  const s = normalizeProgramSettings(rawSettings);
  const pointsPerUnit = Math.max(1, s.pointsPerEarnUnit ?? 1);
  const copPerPoint = Math.max(1, s.copPerPoint);
  const globalMultiplier = Math.max(0.1, s.pointsGlobalMultiplier ?? 1);
  const effectivePointsPerUnit = Number((pointsPerUnit * globalMultiplier).toFixed(2));
  const cashbackPercent = ((effectivePointsPerUnit * s.copValuePerPoint) / copPerPoint) * 100;
  const pointText =
    effectivePointsPerUnit === 1
      ? '1 DulziPoint'
      : `${effectivePointsPerUnit.toLocaleString('es-CO')} DulziPoints`;
  return {
    pointsPerUnit,
    copPerPoint,
    globalMultiplier,
    cashbackPercent,
    label: `${pointText} por cada ${formatCop(copPerPoint, true)}`,
  };
}

export function getBestiesRateSummary(rawSettings: ProgramSettings): {
  pointsPerUnit: number;
  copPerUnit: number;
  cashbackPercent: number;
  label: string;
  maxConnectionsLabel: string;
  monthlyCapLabel: string;
  proportionalCapLabel: string;
  bonusTiersLabel: string | null;
} {
  const s = normalizeProgramSettings(rawSettings);
  const pointsPerUnit = Math.max(1, s.bestiesPointsPerUnit ?? 1);
  const copPerUnit = Math.max(100, s.bestiesCopPerPoint ?? 2000);
  const cashbackPercent = ((pointsPerUnit * s.copValuePerPoint) / copPerUnit) * 100;
  const maxConnections = Math.max(0, s.bestiesMaxActiveConnections ?? 0);
  const perConnCap = Math.max(0, s.bestiesMonthlyPointsCapPerConnection ?? 0);
  const perMemberCap = Math.max(0, s.bestiesMonthlyPointsCapPerMember ?? 0);
  const maxOrderPct = Math.max(0, s.bestiesMaxOrderRewardPercent ?? 0);
  const maxOrderCop = Math.max(0, s.bestiesMaxOrderRewardCop ?? 0);

  const maxConnectionsLabel =
    maxConnections === 0
      ? 'Besties ilimitadas'
      : `hasta ${maxConnections} ${maxConnections === 1 ? 'Bestie activa' : 'Besties activas'}`;

  let monthlyCapLabel = 'Sin tope mensual fijo por acumulación de Besties';
  if (perConnCap > 0 && perMemberCap > 0) {
    monthlyCapLabel = `Tope de ${perConnCap} ${formatPointsWord(perConnCap)}/mes por cada Bestie y ${perMemberCap} ${formatPointsWord(perMemberCap)}/mes en total`;
  } else if (perConnCap > 0) {
    monthlyCapLabel = `Hasta ${perConnCap} ${formatPointsWord(perConnCap)} al mes por cada Bestie vinculada`;
  } else if (perMemberCap > 0) {
    monthlyCapLabel = `Hasta ${perMemberCap} ${formatPointsWord(perMemberCap)} al mes en total por todas tus Besties`;
  }

  let proportionalCapLabel =
    'Cada Bestie vinculada recibe su recompensa completa por compra elegible.';
  if (maxOrderPct > 0 && maxOrderCop > 0) {
    proportionalCapLabel = `Para cuidar la sostenibilidad del club, una misma compra destina hasta el ${formatPercentEs(maxOrderPct)} de su valor elegible o ${formatCop(maxOrderCop, true)} a recompensas Bestie; si la compradora tiene varias Besties activas, ese presupuesto se distribuye de forma equitativa y proporcional entre todas ellas.`;
  } else if (maxOrderPct > 0) {
    proportionalCapLabel = `Para cuidar la sostenibilidad del club, una misma compra destina hasta el ${formatPercentEs(maxOrderPct)} de su valor elegible a recompensas Bestie; si la compradora tiene varias Besties activas y la suma supera ese tope, el presupuesto se distribuye proporcionalmente entre todas sus Besties elegibles.`;
  } else if (maxOrderCop > 0) {
    proportionalCapLabel = `Cada compra destina hasta ${formatCop(maxOrderCop, true)} en recompensas Bestie; si la compradora tiene varias Besties activas, el presupuesto se reparte de manera proporcional entre todas ellas.`;
  }

  let bonusTiersLabel: string | null = null;
  if (s.bestiesTierBonusesEnabled && s.bestiesTierBonuses && s.bestiesTierBonuses.length > 0) {
    const parts = s.bestiesTierBonuses.map((t) => {
      const bonusPts = Math.max(0, Math.trunc(t.bonusPoints ?? 0));
      const bonusPart = bonusPts > 0 ? ` +${bonusPts} pts` : '';
      return `desde ${t.minBesties} Besties (${t.multiplier}x${bonusPart})`;
    });
    bonusTiersLabel = `Escala de bonificaciones activa por cantidad de Besties: ${parts.join(', ')}.`;
  }

  return {
    pointsPerUnit,
    copPerUnit,
    cashbackPercent,
    label: `${pointsPerUnit} ${formatPointsWord(pointsPerUnit)} por cada ${formatCop(copPerUnit, true)}`,
    maxConnectionsLabel,
    monthlyCapLabel,
    proportionalCapLabel,
    bonusTiersLabel,
  };
}

export function buildDynamicBestieExample(
  rawSettings: ProgramSettings,
  sampleOrderCop = 80000
): {
  sampleOrderCop: number;
  buyerPoints: number;
  buyerCopValue: number;
  bestiePoints: number;
  bestieCopValue: number;
  summaryLine: string;
} {
  const s = normalizeProgramSettings(rawSettings);
  const buyerPoints = calculateEarnedPoints(sampleOrderCop, s.copPerPoint, {
    pointsPerUnit: s.pointsPerEarnUnit,
    roundingMode: s.pointsRoundingMode,
    multiplier: s.pointsGlobalMultiplier,
    minOrderCop: s.minEarnOrderCop,
  });
  const bestiePoints = calculateEarnedPoints(
    sampleOrderCop,
    Math.max(100, s.bestiesCopPerPoint ?? 2000),
    {
      pointsPerUnit: s.bestiesPointsPerUnit,
      roundingMode: s.pointsRoundingMode,
      minOrderCop: s.bestiesMinOrderCop,
    }
  );
  const buyerCopValue = calculatePointsCopValue(buyerPoints, s.copValuePerPoint);
  const bestieCopValue = calculatePointsCopValue(bestiePoints, s.copValuePerPoint);

  return {
    sampleOrderCop,
    buyerPoints,
    buyerCopValue,
    bestiePoints,
    bestieCopValue,
    summaryLine: `En una compra elegible de ${formatCop(sampleOrderCop, true)}, la compradora suma ${buyerPoints} DulziPoints (${formatCop(buyerCopValue)}) y cada Bestie vinculada suma hasta ${bestiePoints} DulziPoints (${formatCop(bestieCopValue)}).`,
  };
}

export function buildDynamicTierDisplayBenefits(
  tier: LoyaltyTier,
  rawSettings: ProgramSettings
): string[] {
  const s = normalizeProgramSettings(rawSettings);
  const earn = getEarnRateSummary(s);
  const tierMult = tier.pointsMultiplier && tier.pointsMultiplier !== 1 ? tier.pointsMultiplier : 1;

  const base = tier.benefits.length > 0 ? [...tier.benefits] : [];
  if (tierMult > 1) {
    const multLabel = `Multiplicador de nivel ${tierMult}x sobre la tasa base (${earn.label})`;
    if (!base.some((b) => b.toLowerCase().includes('multiplicador'))) {
      base.unshift(multLabel);
    }
  }
  return base;
}

export function buildDynamicFaqItems(rawSettings: ProgramSettings): DynamicFaqItem[] {
  const s = normalizeProgramSettings(rawSettings);
  const earn = getEarnRateSummary(s);
  const besties = getBestiesRateSummary(s);
  const minRedeemCop = calculatePointsCopValue(s.minRedeemPoints, s.copValuePerPoint);
  const referrerCop = calculatePointsCopValue(s.referralReferrerPoints, s.copValuePerPoint);
  const expiryHours = s.redemptionExpiryHours ?? 48;
  const activeCampaign = isCampaignCurrentlyActive(s);

  const items: DynamicFaqItem[] = [
    {
      q: '¿Cómo gano DulziPoints en mis compras?',
      a: `Por cada ${formatCop(s.copPerPoint, true)} pagados en productos elegibles ganas ${earn.pointsPerUnit} ${formatPointsWord(earn.pointsPerUnit)} (con ${getRoundingModeLabel(s.pointsRoundingMode)}${s.minEarnOrderCop && s.minEarnOrderCop > 0 ? `, compra mínima elegible de ${formatCop(s.minEarnOrderCop, true)}` : ''}). Cada punto equivale a ${formatCop(s.copValuePerPoint, true)} en descuento (${formatPercentEs(earn.cashbackPercent)}). No incluye domicilios ni montos cubiertos con puntos.${s.welcomeBonusPoints > 0 ? ` Además, al validar tu primera compra recibes un bono de bienvenida de ${s.welcomeBonusPoints} ${formatPointsWord(s.welcomeBonusPoints)}.` : ''}`,
    },
    {
      q: '¿Cómo canjeo mis puntos en WhatsApp?',
      a: `Desde ${s.minRedeemPoints} DulziPoints disponibles (${formatCop(minRedeemCop, true)}) puedes generar tu código único de canje en Mi Dulzara y enviarlo en tu pedido por WhatsApp. Aplica en compras desde ${formatCop(s.minRedeemOrderCop, true)}, hasta el ${s.maxRedeemDiscountPercent}% del subtotal elegible, con una vigencia de reserva de ${expiryHours} ${expiryHours === 1 ? 'hora' : 'horas'}${s.maxRedemptionsPerMonth && s.maxRedemptionsPerMonth > 0 ? ` y un máximo de ${s.maxRedemptionsPerMonth} ${s.maxRedemptionsPerMonth === 1 ? 'canje' : 'canjes'} por mes` : ''}.`,
    },
    {
      q: '¿Cómo funciona Dulzara Besties con varias amigas?',
      a: s.bestiesRecurringEnabled !== false
        ? `Puedes conectar recíprocamente con ${besties.maxConnectionsLabel} desde tu cuenta en cualquier momento (sin tener que volver a registrarte). Por cada compra elegible de tus Besties recibes ${besties.label} (equivalente hasta ${formatPercentEs(besties.cashbackPercent)} a ${formatCop(s.copValuePerPoint)} por punto). ${besties.bonusTiersLabel ? `${besties.bonusTiersLabel} ` : ''}${besties.proportionalCapLabel}`
        : 'La vinculación recurrente de Dulzara Besties está temporalmente pausada, pero puedes seguir compartiendo tu código de invitaciones cuando se reactive.',
    },
    {
      q: '¿Cuál es la diferencia entre Invita a una amiga y Conecta con tu Bestie?',
      a: `Invita a una amiga aplica solo para clientas nuevas en su primera compra elegible desde ${formatCop(s.referralMinOrderCop, true)}: tu amiga recibe ${formatCop(s.referralNewCustomerDiscountCop, true)} de beneficio y tú ganas ${s.referralReferrerPoints} DulziPoints (${formatCop(referrerCop, true)}), hasta ${s.referralMonthlyCap} referidos válidos por mes. Conecta con tu Bestie te permite agregar amigas ya registradas en cualquier momento para ganar recompensas recurrentes por sus compras futuras, sin beneficios retroactivos.`,
    },
    {
      q: '¿Los DulziPoints tienen vigencia?',
      a: `Tus puntos tienen una vigencia de ${s.pointsExpirationDays} días desde que quedan disponibles. Antes de vencer te avisaremos en tu panel Mi Dulzara para que puedas aprovecharlos.${activeCampaign && s.campaignName ? ` Campaña activa actual: ${s.campaignName}.` : ''}`,
    },
  ];

  const contactChannels: string[] = [];
  if (
    s.whatsappEnabled !== false &&
    s.whatsappNumber &&
    !isPlaceholderWhatsappNumber(s.whatsappNumber)
  ) {
    contactChannels.push(`WhatsApp oficial ${formatInternationalWhatsappDisplay(s.whatsappNumber)}`);
  }
  if (s.supportEmailEnabled !== false && s.supportEmail) {
    contactChannels.push(`correo de atención ${s.supportEmail}`);
  }
  const activeSocials = getActiveSocialChannels(s);
  if (activeSocials.length > 0) {
    contactChannels.push(
      `redes oficiales (${activeSocials.map((ch) => ch.label).join(', ')})`
    );
  }
  const hoursDisplay = resolvePublicBusinessHours(s);
  if (
    contactChannels.length > 0 ||
    hoursDisplay.visible ||
    hoursDisplay.availabilityMessage ||
    hoursDisplay.platformAlwaysAvailableMessage ||
    s.supportInfoText
  ) {
    const parts: string[] = [];
    if (contactChannels.length > 0) {
      parts.push(`Puedes escribirnos a través de ${contactChannels.join(', ')}.`);
    }
    if (hoursDisplay.visible && hoursDisplay.summaryText) {
      parts.push(
        hoursDisplay.is24h
          ? `${hoursDisplay.summaryText}.`
          : `Horario de atención: ${hoursDisplay.summaryText}.`
      );
    }
    if (hoursDisplay.availabilityMessage) {
      parts.push(hoursDisplay.availabilityMessage);
    }
    if (s.supportInfoText) {
      parts.push(s.supportInfoText);
    }
    parts.push(
      hoursDisplay.platformAlwaysAvailableMessage ||
        `La plataforma ${s.brandName} está disponible las 24 horas del día, independientemente del horario de atención por WhatsApp.`
    );
    items.push({
      q: hoursDisplay.visible
        ? `¿Cómo contacto a soporte de ${s.brandName} y cuál es el horario de atención?`
        : `¿Cómo contacto a soporte de ${s.brandName}?`,
      a: parts.join(' '),
    });
  }

  return items;
}

export function buildDynamicTermsSections(rawSettings: ProgramSettings): DynamicTermsSection[] {
  const s = normalizeProgramSettings(rawSettings);
  const earn = getEarnRateSummary(s);
  const besties = getBestiesRateSummary(s);
  const tiers = getEffectiveTiers(s);
  const minRedeemCop = calculatePointsCopValue(s.minRedeemPoints, s.copValuePerPoint);
  const referrerCop = calculatePointsCopValue(s.referralReferrerPoints, s.copValuePerPoint);
  const expiryHours = s.redemptionExpiryHours ?? 48;
  const evalMonths = s.tierEvaluationMonths ?? 12;
  const legalEntity = s.legalEntityName || 'Dulzara';
  const storeName = s.storeName || 'Dulzara Store';
  const cityText = s.businessCity ? ` (${s.businessCity})` : '';

  const sections: DynamicTermsSection[] = [
    {
      id: 'objeto',
      title: '1. Objeto e independencia operativa',
      paragraphs: [
        `${s.brandName} es un programa voluntario y gratuito de fidelización operado por ${legalEntity}${cityText}. La tienda ${storeName} funciona de manera independiente y los pedidos se gestionan a través de nuestros canales oficiales; ${s.brandName} administra las cuentas de clientas, el cálculo y acreditación de DulziPoints, los canjes, los referidos y las vinculaciones Dulzara Besties.`,
      ],
    },
    {
      id: 'dulzipoints',
      title: '2. Acumulación y equivalencia de DulziPoints',
      paragraphs: [
        `Cada compra elegible pagada y validada acumula ${earn.label} aplicando ${getRoundingModeLabel(s.pointsRoundingMode)}. Cada DulziPoint equivale actualmente a ${formatCop(s.copValuePerPoint, true)} de descuento en futuras compras elegibles (${formatPercentEs(earn.cashbackPercent)} de retorno nominal).`,
      ],
      bullets: [
        `Compra elegible mínima para acumular: ${formatCop(s.minEarnOrderCop ?? s.copPerPoint, true)}.`,
        s.welcomeBonusPoints > 0
          ? `Bono de bienvenida: ${s.welcomeBonusPoints} ${formatPointsWord(s.welcomeBonusPoints)} acreditados con la primera compra elegible validada.`
          : 'Actualmente no hay bono de bienvenida automático configurado.',
        `Vigencia de los puntos: ${s.pointsExpirationDays} días calendario contados desde su acreditación.`,
        'Los costos de domicilio, impuestos no elegibles y montos pagados mediante canje de puntos o descuentos promocionales no generan DulziPoints.',
        'Los DulziPoints no son dinero en efectivo, no son transferibles entre cuentas y no se canjean por efectivo.',
      ],
    },
    {
      id: 'canjes',
      title: '3. Reglas de canje de recompensas',
      paragraphs: [
        `Las clientas pueden reservar sus puntos disponibles generando un código único de canje para presentarlo en su pedido por WhatsApp.`,
      ],
      bullets: [
        `Mínimo para canjear: ${s.minRedeemPoints} DulziPoints (${formatCop(minRedeemCop, true)}).`,
        `Pedido mínimo elegible para aplicar canje: ${formatCop(s.minRedeemOrderCop, true)}.`,
        `Tope máximo de descuento por pedido: ${s.maxRedeemDiscountPercent}% del subtotal elegible.`,
        `Vigencia de cada reserva de canje: ${expiryHours} ${expiryHours === 1 ? 'hora' : 'horas'}. Si no se utiliza, los puntos regresan íntegramente al saldo disponible.`,
        s.redemptionCompatibleWithPromos !== false
          ? 'Compatibilidad con promociones: actualmente permitida salvo indicación expresa en campañas específicas.'
          : 'Compatibilidad con promociones: los canjes no son acumulables con pedidos promocionales.',
        s.maxRedemptionsPerMonth && s.maxRedemptionsPerMonth > 0
          ? `Límite mensual: máximo ${s.maxRedemptionsPerMonth} ${s.maxRedemptionsPerMonth === 1 ? 'canje' : 'canjes'} por mes calendario.`
          : 'Límite mensual de canjes: sin restricción de cantidad mensual.',
      ],
    },
    {
      id: 'besties',
      title: '4. Programa Dulzara Besties (vinculaciones recurrentes)',
      paragraphs: [
        `Dulzara Besties permite conectar de forma recíproca con amigas registradas (${besties.maxConnectionsLabel}). Ambas personas deben aceptar voluntariamente la vinculación desde su cuenta.`,
        besties.proportionalCapLabel,
      ],
      bullets: [
        `Tasa recurrente actual: ${besties.label} (${formatPercentEs(besties.cashbackPercent)} por Bestie a ${formatCop(s.copValuePerPoint)} por punto).`,
        ...(besties.bonusTiersLabel ? [besties.bonusTiersLabel] : []),
        `Límites mensuales configurados: ${besties.monthlyCapLabel}.`,
        `Compra elegible mínima para generar recompensa Bestie: ${s.bestiesMinOrderCop && s.bestiesMinOrderCop > 0 ? formatCop(s.bestiesMinOrderCop, true) : 'Sin monto mínimo adicional (desde el valor necesario para 1 punto)'}.`,
        `Tiempo de espera tras desvincular una conexión: ${s.bestiesChangeCooldownDays ?? 30} días calendario.`,
        'La vinculación es directa (1 a 1 por cada amiga conectada): no existen recompensas indirectas, en cadena ni multinivel.',
        'Agregar un código de Bestie después del registro nunca otorga beneficios retroactivos sobre compras anteriores ni reemplaza las condiciones del bono por referido de primera compra.',
        'En caso de cancelación o devolución total o parcial de una compra, los DulziPoints propios y las recompensas Bestie generadas por esa factura se revertirán proporcionalmente en todas las cuentas beneficiadas, sin generar saldos negativos ni cobros.',
      ],
    },
    {
      id: 'referidos',
      title: '5. Programa Invita a una amiga (referidos)',
      paragraphs: [
        `Las clientas pueden invitar amigas nuevas mediante su código personal. El beneficio aplica ${s.referralFirstPurchaseOnly !== false ? 'exclusivamente en la primera compra elegible de una clienta nueva' : 'según la elegibilidad vigente del programa'}.`,
      ],
      bullets: [
        `Recompensa para quien invita: ${s.referralReferrerPoints} DulziPoints (${formatCop(referrerCop, true)}).`,
        `Beneficio para la nueva clienta: ${formatCop(s.referralNewCustomerDiscountCop, true)} (${s.referralNewCustomerBenefitMode === 'next_purchase_reward' ? 'acreditados en puntos para su siguiente compra' : 'aplicados como descuento antes del pago en su primera compra elegible'}).`,
        `Compra mínima elegible: ${formatCop(s.referralMinOrderCop, true)}.`,
        `Tope mensual de referidos premiados: ${s.referralMonthlyCap} por mes.`,
        `Vigencia del beneficio para nueva clienta: ${s.referralBenefitExpiryDays ?? 90} días.`,
        'Se prohíben estrictamente los autorreferidos y las cuentas duplicadas.',
      ],
    },
    {
      id: 'niveles',
      title: '6. Niveles de fidelización',
      paragraphs: [
        s.tiersEnabled
          ? `El club evalúa las compras elegibles acumuladas en un periodo móvil de ${evalMonths} ${evalMonths === 1 ? 'mes' : 'meses'} para asignar el nivel de cada clienta:`
          : 'Los niveles de fidelización se encuentran temporalmente pausados.',
      ],
      bullets: s.tiersEnabled
        ? tiers.map(
            (t) =>
              `${t.name}: desde ${formatCop(t.minSpend12mCop, true)} acumulados${t.pointsMultiplier && t.pointsMultiplier !== 1 ? ` (multiplicador ${t.pointsMultiplier}x)` : ''}. ${t.maintenanceNote || ''}`.trim()
          )
        : undefined,
    },
    {
      id: 'modificaciones',
      title: '7. Modificaciones dinámicas y no retroactividad',
      paragraphs: [
        `${legalEntity} podrá ajustar las tasas de acumulación, equivalencias en COP, topes, vigencia de puntos y condiciones comerciales del programa con efecto exclusivo hacia compras y operaciones futuras (versión vigente: ${s.termsVersion || '2026.2'}).`,
        'Ningún cambio de configuración altera el valor histórico registrado en compras ya validadas ni elimina los saldos legítimamente acreditados con anterioridad.',
      ],
    },
  ];

  const hoursDisplay = resolvePublicBusinessHours(s);
  const contactBullets: string[] = [];
  if (
    s.whatsappEnabled !== false &&
    s.whatsappNumber &&
    !isPlaceholderWhatsappNumber(s.whatsappNumber)
  ) {
    contactBullets.push(
      `WhatsApp oficial: ${formatInternationalWhatsappDisplay(s.whatsappNumber)}`
    );
  }
  if (s.supportEmailEnabled !== false && s.supportEmail) {
    contactBullets.push(`Correo de atención al cliente: ${s.supportEmail}`);
  }
  if (s.storeLinkEnabled !== false && s.storeUrl) {
    contactBullets.push(`Tienda oficial (${storeName}): ${s.storeUrl}`);
  }
  if (hoursDisplay.visible && hoursDisplay.summaryText) {
    contactBullets.push(
      hoursDisplay.is24h
        ? `Disponibilidad de atención: ${hoursDisplay.summaryText}`
        : `Horarios de atención: ${hoursDisplay.summaryText}`
    );
  }
  if (hoursDisplay.availabilityMessage) {
    contactBullets.push(hoursDisplay.availabilityMessage);
  }
  contactBullets.push(
    hoursDisplay.platformAlwaysAvailableMessage ||
      `Disponibilidad de la plataforma: ${s.brandName} funciona en línea las 24 horas, independientemente del horario de atención por WhatsApp.`
  );
  if (contactBullets.length > 0 || s.supportInfoText) {
    sections.push({
      id: 'contacto',
      title: '8. Canales oficiales de atención y disponibilidad',
      paragraphs: s.supportInfoText
        ? [s.supportInfoText]
        : [
            `Para consultas sobre tus puntos, canjes, pedidos o solicitudes relacionadas con ${s.brandName}, utiliza únicamente nuestros canales oficiales:`,
          ],
      bullets: contactBullets.length > 0 ? contactBullets : undefined,
    });
  }

  if (s.termsCustomFooter && s.termsCustomFooter.trim()) {
    sections.push({
      id: 'disposiciones_adicionales',
      title: `${sections.length + 1}. Disposiciones adicionales del programa`,
      paragraphs: s.termsCustomFooter
        .trim()
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean),
    });
  }

  return sections;
}
