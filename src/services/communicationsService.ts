import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  AdminMemberBundle,
  CommunicationCategory,
  CommunicationChannel,
  CommunicationDeliveryStatus,
  CommunicationLogRecord,
  CommunicationTemplateRecord,
  NotificationType,
  ProgramSettings,
} from '../types/loyalty';
import { EmailProviderRuntimeStatus } from '../utils/emailProviderHelper';
import { renderCommunicationMessage } from '../utils/communicationsEngine';
import { LEGAL_DOC_VERSION } from '../utils/loyaltyRules';
import { sanitizePlainText } from '../utils/securityGuard';

export interface EmailRecipientDispatchInput {
  uid: string;
  email: string;
  name: string;
  subject: string;
  body: string;
}

export interface EmailDispatchResponse {
  configured: boolean;
  provider: string;
  sentCount: number;
  failedCount: number;
  error?: string;
  results: {
    uid: string;
    email: string;
    status: 'sent' | 'failed';
    providerMessageId?: string;
    error?: string;
  }[];
}

export async function fetchEmailProviderStatus(
  idToken: string
): Promise<EmailProviderRuntimeStatus> {
  const res = await fetch('/api/communications/status', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) {
    throw new Error('No fue posible verificar el estado del servidor de correo.');
  }
  return (await res.json()) as EmailProviderRuntimeStatus;
}

export async function sendRealEmailsViaServer(
  idToken: string,
  payload: {
    category: CommunicationCategory;
    brandName: string;
    senderName?: string;
    replyTo?: string;
    footerNote?: string;
    storeUrl?: string;
    recipients: EmailRecipientDispatchInput[];
  }
): Promise<EmailDispatchResponse> {
  const res = await fetch('/api/communications/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<EmailDispatchResponse>;
  if (!res.ok) {
    return {
      configured: Boolean(data.configured),
      provider: data.provider || 'none',
      sentCount: 0,
      failedCount: payload.recipients.length,
      error: data.error || `Error HTTP ${res.status} al intentar enviar correos.`,
      results: payload.recipients.map((r) => ({
        uid: r.uid,
        email: r.email,
        status: 'failed',
        error: data.error || 'No enviado',
      })),
    };
  }
  return {
    configured: Boolean(data.configured),
    provider: data.provider || 'none',
    sentCount: data.sentCount ?? 0,
    failedCount: data.failedCount ?? 0,
    results: Array.isArray(data.results) ? data.results : [],
  };
}

function mapCategoryToNotificationType(category: CommunicationCategory): NotificationType {
  switch (category) {
    case 'puntos_por_vencer':
      return 'expiring';
    case 'puntos_disponibles':
      return 'points_available';
    case 'besties':
      return 'benefit';
    case 'cumpleanos':
      return 'birthday';
    case 'cambio_programa':
      return 'program_update';
    default:
      return 'promo';
  }
}

/**
 * Dispatches real personalized in-app notifications directly into each member's Firestore notifications feed.
 */
export async function dispatchInAppAnnouncementNotifications(params: {
  recipients: AdminMemberBundle[];
  category: CommunicationCategory;
  subjectTemplate: string;
  bodyTemplate: string;
  settings: ProgramSettings;
}): Promise<{ deliveredCount: number }> {
  const notifType = mapCategoryToNotificationType(params.category);
  const chunkSize = 350;
  let deliveredCount = 0;

  for (let i = 0; i < params.recipients.length; i += chunkSize) {
    const slice = params.recipients.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const member of slice) {
      const renderedTitle = sanitizePlainText(
        renderCommunicationMessage(params.subjectTemplate, member, params.settings),
        140
      );
      const renderedBody = sanitizePlainText(
        renderCommunicationMessage(params.bodyTemplate, member, params.settings),
        780
      );
      if (renderedTitle.length < 2 || renderedBody.length < 2) continue;
      const ref = doc(collection(db, 'notifications'));
      batch.set(ref, {
        userId: member.profile.uid,
        type: notifType,
        title: renderedTitle,
        body: renderedBody,
        read: false,
        createdAt: serverTimestamp(),
      });
      deliveredCount += 1;
    }
    await batch.commit();
  }

  return { deliveredCount };
}

export async function fetchCommunicationTemplates(): Promise<CommunicationTemplateRecord[]> {
  const q = query(
    collection(db, 'communicationTemplates'),
    orderBy('updatedAt', 'desc'),
    limit(40)
  );
  const snap = await getDocs(q);
  return snap.docs.map(
    (d) => ({ id: d.id, ...d.data() }) as CommunicationTemplateRecord
  );
}

export async function saveCommunicationTemplate(params: {
  id?: string;
  name: string;
  category: CommunicationCategory;
  subject: string;
  body: string;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const cleanName = sanitizePlainText(params.name, 100);
  const cleanSubject = sanitizePlainText(params.subject, 160);
  const cleanBody = sanitizePlainText(params.body, 4000);
  if (cleanName.length < 2 || cleanSubject.length < 2 || cleanBody.length < 4) {
    throw new Error('Completa nombre, asunto y contenido válidos para guardar la plantilla.');
  }

  if (params.id) {
    await updateDoc(doc(db, 'communicationTemplates', params.id), {
      name: cleanName,
      category: params.category,
      subject: cleanSubject,
      body: cleanBody,
      updatedAt: serverTimestamp(),
    });
    return params.id;
  }

  const ref = doc(collection(db, 'communicationTemplates'));
  await setDoc(ref, {
    name: cleanName,
    category: params.category,
    subject: cleanSubject,
    body: cleanBody,
    createdByUid: params.actorUid,
    createdByEmail: params.actorEmail,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function deleteCommunicationTemplate(templateId: string): Promise<void> {
  await deleteDoc(doc(db, 'communicationTemplates', templateId));
}

export async function fetchCommunicationLogs(
  maxItems = 30
): Promise<CommunicationLogRecord[]> {
  const q = query(
    collection(db, 'communicationLogs'),
    orderBy('createdAt', 'desc'),
    limit(maxItems)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CommunicationLogRecord);
}

export async function logCommunicationDispatch(params: {
  category: CommunicationCategory;
  channels: CommunicationChannel[];
  subject: string;
  bodyPreview: string;
  audienceSummary: string;
  targetCount: number;
  inAppSentCount: number;
  emailSentCount: number;
  emailFailedCount: number;
  whatsappPreparedCount: number;
  emailProvider?: string;
  status: CommunicationDeliveryStatus;
  errorSummary?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<string> {
  const ref = doc(collection(db, 'communicationLogs'));
  await setDoc(ref, {
    category: params.category,
    channels: params.channels.slice(0, 3),
    subject: sanitizePlainText(params.subject, 160) || 'Comunicado Dulzara',
    bodyPreview: sanitizePlainText(params.bodyPreview, 480) || 'Mensaje comunicado',
    audienceSummary: sanitizePlainText(params.audienceSummary, 240) || 'Audiencia seleccionada',
    targetCount: Math.max(0, Math.trunc(params.targetCount)),
    inAppSentCount: Math.max(0, Math.trunc(params.inAppSentCount)),
    emailSentCount: Math.max(0, Math.trunc(params.emailSentCount)),
    emailFailedCount: Math.max(0, Math.trunc(params.emailFailedCount)),
    whatsappPreparedCount: Math.max(0, Math.trunc(params.whatsappPreparedCount)),
    ...(params.emailProvider ? { emailProvider: params.emailProvider.slice(0, 40) } : {}),
    status: params.status,
    ...(params.errorSummary ? { errorSummary: sanitizePlainText(params.errorSummary, 400) } : {}),
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function verifyUnsubscribeLinkToken(token: string): Promise<{
  valid: boolean;
  uid?: string;
  emailMasked?: string;
  reason?: string;
}> {
  const res = await fetch(
    `/api/communications/verify-unsubscribe?token=${encodeURIComponent(token)}`
  );
  const data = (await res.json().catch(() => ({}))) as {
    valid?: boolean;
    uid?: string;
    emailMasked?: string;
    reason?: string;
  };
  return {
    valid: Boolean(res.ok && data.valid),
    uid: data.uid,
    emailMasked: data.emailMasked,
    reason: data.reason,
  };
}

/**
 * Records an audited marketing opt-out for the signed-in member (both user profile and immutable consentRecords).
 */
export async function recordMemberMarketingUnsubscribe(params: {
  uid: string;
  termsVersion?: string;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.uid), {
    marketingOptIn: false,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(db, 'consentRecords')), {
    userId: params.uid,
    purpose: 'commercial_marketing',
    granted: false,
    version: (params.termsVersion || LEGAL_DOC_VERSION).slice(0, 32),
    source: 'unsubscribe_link',
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}
