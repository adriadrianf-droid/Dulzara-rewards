import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBusinessWhatsappUrl,
  DEFAULT_24H_SUPPORT_LABEL,
  formatDailyScheduleSummary,
  formatInternationalWhatsappDisplay,
  formatTime12hEs,
  getActiveSocialChannels,
  isSafeHttpOrAssetUrl,
  renderWhatsappMessageTemplate,
  resolvePublicBusinessHours,
  validateInternationalWhatsapp,
} from './businessProfile';
import {
  buildDynamicFaqItems,
  buildDynamicTermsSections,
} from './dynamicProgramCopy';
import {
  buildProgramSettingsWritePayload,
  buildWhatsappContactUrl,
  DEFAULT_PROGRAM_SETTINGS,
  normalizeProgramSettings,
} from './loyaltyRules';
import {
  buildMemberIdShareWhatsappUrl,
  buildRedemptionShareWhatsappUrl,
  computeSettingsDiff,
} from './operationsEngine';
import { validateProgramSettingsPayload } from './securityGuard';

test('validateInternationalWhatsapp enforces E.164 international prefix and strips spaces/hyphens', () => {
  const validCo = validateInternationalWhatsapp('+57 315-888-9900');
  assert.equal(validCo.valid, true);
  assert.equal(validCo.normalized, '+573158889900');
  assert.equal(validCo.digitsOnly, '573158889900');

  const missingPlus = validateInternationalWhatsapp('573158889900');
  assert.equal(missingPlus.valid, false);
  assert.match(missingPlus.error || '', /indicativo internacional/i);

  const leadingZero = validateInternationalWhatsapp('+0573158889900');
  assert.equal(leadingZero.valid, false);

  const tooShort = validateInternationalWhatsapp('+57300');
  assert.equal(tooShort.valid, false);

  const invalidChars = validateInternationalWhatsapp('+57300<script>');
  assert.equal(invalidChars.valid, false);
});

test('isSafeHttpOrAssetUrl allows https and local asset paths while blocking javascript/data URIs', () => {
  assert.equal(isSafeHttpOrAssetUrl('https://cdn.dulzara.co/logo.png'), true);
  assert.equal(isSafeHttpOrAssetUrl('/assets/aistudio/logo.png'), true);
  assert.equal(isSafeHttpOrAssetUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpOrAssetUrl('data:image/svg+xml,<svg/>'), false);
  assert.equal(isSafeHttpOrAssetUrl('//evil.example/x.png'), false);
});

test('changing whatsappNumber propagates immediately to all WhatsApp flows with zero stale number', () => {
  const updatedSettings = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    brandName: 'Dulzara Beauty Club',
    storeName: 'Dulzara Boutique',
    whatsappNumber: '+573229991122',
    whatsappDefaultInquiryMessage: 'Hola {{marca}}, quiero info de {{tienda}}.',
    whatsappDefaultMemberHelpMessage: 'Hola {{marca}}, soy {{nombre}} ({{codigo}}).',
    whatsappDefaultMemberIdMessage: 'ID {{codigo}} de {{nombre}} para {{marca}}.',
    whatsappDefaultRedemptionMessage:
      'Canje {{codigo_canje}} de {{nombre}} ({{codigo}}) por {{puntos}} pts ({{descuento}}).',
  });

  const inquiry = buildBusinessWhatsappUrl(updatedSettings, 'inquiry');
  const help = buildBusinessWhatsappUrl(updatedSettings, 'member_help', {
    displayName: 'Valentina Gómez',
    memberCode: 'DUL-991122',
  });
  const memberId = buildMemberIdShareWhatsappUrl({
    dulzaraWhatsapp: updatedSettings.whatsappNumber,
    displayName: 'Valentina Gómez',
    memberCode: 'DUL-991122',
    brandName: updatedSettings.brandName,
    storeName: updatedSettings.storeName,
    messageTemplate: updatedSettings.whatsappDefaultMemberIdMessage,
  });
  const redemption = buildRedemptionShareWhatsappUrl({
    dulzaraWhatsapp: updatedSettings.whatsappNumber,
    displayName: 'Valentina Gómez',
    memberCode: 'DUL-991122',
    redemptionCode: 'CANJ-7788',
    pointsReserved: 100,
    copValue: 3000,
    brandName: updatedSettings.brandName,
    storeName: updatedSettings.storeName,
    messageTemplate: updatedSettings.whatsappDefaultRedemptionMessage,
  });

  for (const url of [inquiry, help, memberId, redemption]) {
    assert.ok(url.startsWith('https://wa.me/573229991122?text='), `Unexpected URL: ${url}`);
    assert.equal(url.includes('573000000000'), false);
  }
  assert.ok(decodeURIComponent(inquiry).includes('Dulzara Beauty Club'));
  assert.ok(decodeURIComponent(inquiry).includes('Dulzara Boutique'));
  assert.ok(decodeURIComponent(help).includes('Valentina Gómez'));
  assert.ok(decodeURIComponent(redemption).includes('CANJ-7788'));
});

test('buildWhatsappContactUrl never silently routes to a hardcoded number when empty', () => {
  assert.equal(buildWhatsappContactUrl('', 'Hola'), '');
  assert.equal(formatInternationalWhatsappDisplay('+573229991122'), '+57 322 999 1122');
});

test('getActiveSocialChannels returns only enabled channels with valid http(s) URLs', () => {
  const settings = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    instagramUrl: 'https://instagram.com/dulzarabeauty',
    instagramEnabled: true,
    tiktokUrl: 'https://tiktok.com/@dulzarabeauty',
    tiktokEnabled: false,
    facebookUrl: 'javascript:alert(1)',
    facebookEnabled: true,
  });

  const active = getActiveSocialChannels(settings);
  assert.equal(active.length, 1);
  assert.equal(active[0].id, 'instagram');
  assert.equal(active[0].url, 'https://instagram.com/dulzarabeauty');
});

test('validateProgramSettingsPayload validates new business fields and rejects unsafe inputs', () => {
  const validPayload = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    whatsappNumber: '+573105556677',
    supportEmail: 'soporte@dulzara.co',
    commercialEmail: 'club@dulzara.co',
    instagramUrl: 'https://instagram.com/dulzara',
    instagramEnabled: true,
  });
  const ok = validateProgramSettingsPayload(validPayload);
  assert.equal(ok.valid, true, `Expected valid payload, got: ${ok.errors.join(', ')}`);

  const badWhatsapp = validateProgramSettingsPayload({
    ...validPayload,
    whatsappNumber: '3105556677',
  });
  assert.equal(badWhatsapp.valid, false);

  const badSocial = validateProgramSettingsPayload({
    ...validPayload,
    instagramUrl: 'javascript:alert(1)',
  });
  assert.equal(badSocial.valid, false);

  const badEmail = validateProgramSettingsPayload({
    ...validPayload,
    supportEmail: 'correo-invalido',
  });
  assert.equal(badEmail.valid, false);
});

test('computeSettingsDiff tracks Datos del negocio edits for version history and restore', () => {
  const before = normalizeProgramSettings(DEFAULT_PROGRAM_SETTINGS);
  const after = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    whatsappNumber: '+573187778899',
    storeName: 'Dulzara Cosmetics Store',
    businessHours: 'Lunes a viernes 9:00 a.m. - 6:00 p.m.',
    instagramUrl: 'https://instagram.com/dulzara.co',
    instagramEnabled: true,
    termsCustomFooter: 'Cláusula especial vigente desde hoy.',
  });

  const diffs = computeSettingsDiff(before, after);
  const changedFields = new Set(diffs.map((d) => d.field));
  assert.ok(changedFields.has('whatsappNumber'));
  assert.ok(changedFields.has('storeName'));
  assert.ok(changedFields.has('businessHours'));
  assert.ok(changedFields.has('instagramUrl'));
  assert.ok(changedFields.has('instagramEnabled'));
  assert.ok(changedFields.has('termsCustomFooter'));

  const writePayload = buildProgramSettingsWritePayload(after, 'admin@dulzara.co');
  assert.equal(writePayload.whatsappNumber, '+573187778899');
  assert.equal(writePayload.instagramEnabled, true);
  assert.equal(writePayload.termsCustomFooter, 'Cláusula especial vigente desde hoy.');
});

test('dynamic Terms and FAQ automatically include custom business contact, hours, and legal footer', () => {
  const custom = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    brandName: 'Dulzara VIP Club',
    storeName: 'Dulzara Shop',
    legalEntityName: 'Dulzara Cosméticos S.A.S.',
    businessCity: 'Barranquilla, Colombia',
    whatsappNumber: '+573014445566',
    whatsappEnabled: true,
    supportEmail: 'ayuda@dulzara.co',
    supportEmailEnabled: true,
    businessHoursEnabled: true,
    businessHours: 'Lunes a sábado 9:00 a.m. - 6:00 p.m.',
    termsCustomFooter: 'Política adicional de garantía y atención preferencial.',
  });

  const terms = buildDynamicTermsSections(custom);
  const fullTermsText = terms
    .flatMap((s) => [s.title, ...s.paragraphs, ...(s.bullets || [])])
    .join('\n');
  assert.ok(fullTermsText.includes('Dulzara Cosméticos S.A.S.'));
  assert.ok(fullTermsText.includes('Barranquilla, Colombia'));
  assert.ok(fullTermsText.includes('Dulzara Shop'));
  assert.ok(fullTermsText.includes('+57 301 444 5566'));
  assert.ok(fullTermsText.includes('ayuda@dulzara.co'));
  assert.ok(fullTermsText.includes('Política adicional de garantía'));

  const faqs = buildDynamicFaqItems(custom);
  const contactFaq = faqs.find((f) => f.q.toLowerCase().includes('soporte'));
  assert.ok(contactFaq, 'Expected dynamic contact/hours FAQ item');
  assert.ok(contactFaq.a.includes('+57 301 444 5566'));
  assert.ok(contactFaq.a.includes('ayuda@dulzara.co'));
  assert.ok(contactFaq.a.includes('Lunes a sábado 9:00 a.m. - 6:00 p.m.'));

  const rendered = renderWhatsappMessageTemplate('Hola {{marca}} desde {{tienda}}', {
    marca: custom.brandName,
    tienda: custom.storeName,
  });
  assert.equal(rendered, 'Hola Dulzara VIP Club desde Dulzara Shop');
});

test('default settings hide all business hours and legacy hardcoded schedule is stripped automatically', () => {
  const defaults = normalizeProgramSettings(DEFAULT_PROGRAM_SETTINGS);
  assert.equal(defaults.businessHours, '');
  assert.equal(defaults.businessHoursEnabled, false);
  assert.equal(defaults.businessHours24h, false);

  const defaultDisplay = resolvePublicBusinessHours(defaults);
  assert.equal(defaultDisplay.visible, false);
  assert.equal(defaultDisplay.summaryText, '');

  const defaultFaqs = buildDynamicFaqItems(defaults);
  const contactFaq = defaultFaqs.find((f) => f.q.toLowerCase().includes('soporte'));
  assert.ok(contactFaq);
  assert.equal(contactFaq.q.includes('horario'), false);
  assert.equal(contactFaq.a.includes('9:00'), false);
  assert.equal(contactFaq.a.includes('300 000 0000'), false);
  assert.ok(contactFaq.a.includes('24 horas'));

  const defaultTermsText = buildDynamicTermsSections(defaults)
    .flatMap((s) => [s.title, ...s.paragraphs, ...(s.bullets || [])])
    .join('\n');
  assert.equal(defaultTermsText.includes('Horarios de atención'), false);
  assert.equal(defaultTermsText.includes('300 000 0000'), false);
  assert.ok(defaultTermsText.includes('24 horas'));

  // Simulate an older Firestore document that still had the legacy unestablished schedule saved
  const legacyDoc = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    businessHours: 'Lunes a sábado · 9:00 a.m. – 7:00 p.m. (hora Colombia)',
    businessHoursEnabled: undefined,
  });
  assert.equal(legacyDoc.businessHours, '');
  assert.equal(legacyDoc.businessHoursEnabled, false);
  assert.equal(resolvePublicBusinessHours(legacyDoc).visible, false);
});

test('custom per-day schedule, 24h mode, and editable availability messages resolve and validate cleanly', () => {
  assert.equal(formatTime12hEs('09:00'), '9:00 a.m.');
  assert.equal(formatTime12hEs('19:30'), '7:30 p.m.');
  assert.equal(formatTime12hEs('00:15'), '12:15 a.m.');
  assert.equal(formatTime12hEs('12:00'), '12:00 p.m.');

  const summary = formatDailyScheduleSummary([
    { day: 'lunes', enabled: true, openTime: '08:30', closeTime: '17:30' },
    { day: 'martes', enabled: true, openTime: '08:30', closeTime: '17:30' },
    { day: 'miercoles', enabled: true, openTime: '08:30', closeTime: '17:30' },
    { day: 'jueves', enabled: true, openTime: '08:30', closeTime: '17:30' },
    { day: 'viernes', enabled: true, openTime: '08:30', closeTime: '17:30' },
    { day: 'sabado', enabled: true, openTime: '10:00', closeTime: '14:00' },
    { day: 'domingo', enabled: false, openTime: '09:00', closeTime: '18:00' },
  ]);
  assert.equal(
    summary,
    'Lunes a viernes: 8:30 a.m. – 5:30 p.m. · Sábado: 10:00 a.m. – 2:00 p.m.'
  );

  const perDaySettings = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    businessHoursEnabled: true,
    businessHours24h: false,
    businessHoursDaily: [
      { day: 'lunes', enabled: true, openTime: '08:30', closeTime: '17:30' },
      { day: 'miercoles', enabled: true, openTime: '10:00', closeTime: '16:00' },
    ],
    availabilityMessage: 'Respondemos WhatsApp en orden de llegada.',
    platformAlwaysAvailableMessage: 'Dulzara Rewards en línea 24/7 sin interrupciones.',
  });

  const perDayDisplay = resolvePublicBusinessHours(perDaySettings);
  assert.equal(perDayDisplay.visible, true);
  assert.equal(perDayDisplay.is24h, false);
  assert.equal(
    perDayDisplay.summaryText,
    'Lunes: 8:30 a.m. – 5:30 p.m. · Miércoles: 10:00 a.m. – 4:00 p.m.'
  );
  assert.equal(perDayDisplay.dailyLines.length, 7);
  assert.equal(perDayDisplay.availabilityMessage, 'Respondemos WhatsApp en orden de llegada.');
  assert.equal(
    perDayDisplay.platformAlwaysAvailableMessage,
    'Dulzara Rewards en línea 24/7 sin interrupciones.'
  );

  // 24-hour mode with default and custom message
  const mode24Default = resolvePublicBusinessHours({
    ...DEFAULT_PROGRAM_SETTINGS,
    businessHoursEnabled: true,
    businessHours24h: true,
  });
  assert.equal(mode24Default.visible, true);
  assert.equal(mode24Default.is24h, true);
  assert.equal(mode24Default.summaryText, DEFAULT_24H_SUPPORT_LABEL);

  const mode24Custom = resolvePublicBusinessHours({
    ...DEFAULT_PROGRAM_SETTINGS,
    businessHoursEnabled: true,
    businessHours24h: true,
    businessHours24hMessage: 'Soporte continuo por WhatsApp 24/7',
  });
  assert.equal(mode24Custom.summaryText, 'Soporte continuo por WhatsApp 24/7');

  // Disabling visibility hides schedule even when 24h or daily hours exist
  const hiddenAgain = resolvePublicBusinessHours({
    ...perDaySettings,
    businessHoursEnabled: false,
    businessHours24h: true,
  });
  assert.equal(hiddenAgain.visible, false);
  assert.equal(hiddenAgain.summaryText, '');

  // Validation rejects identical open/close time on enabled day
  const invalidHours = validateProgramSettingsPayload({
    ...perDaySettings,
    businessHoursDaily: [
      { day: 'lunes', enabled: true, openTime: '09:00', closeTime: '09:00' },
    ],
  });
  assert.equal(invalidHours.valid, false);
});
