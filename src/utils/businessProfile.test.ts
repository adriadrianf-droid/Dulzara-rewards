import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBusinessWhatsappUrl,
  formatInternationalWhatsappDisplay,
  getActiveSocialChannels,
  isSafeHttpOrAssetUrl,
  renderWhatsappMessageTemplate,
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
