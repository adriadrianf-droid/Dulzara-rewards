import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import {
  submitAccountDeletionRequest,
  updateMemberProfileFields,
} from '../../services/firestoreService';
import {
  BEAUTY_PREFERENCE_OPTIONS,
  SCHEMA_LIMITS,
} from '../../types/loyalty';
import {
  isValidWhatsapp,
  normalizeColombianWhatsapp,
} from '../../utils/loyaltyRules';

const INPUT_CLASS =
  'w-full min-h-[46px] px-4 py-2.5 rounded-2xl border border-[#EAD4C8] bg-[#FFF9F5] text-sm font-medium text-[#3B180A] placeholder:text-[#A9887C] focus:outline-none focus:border-[#D44785] focus:bg-white transition-colors';

export function ProfileSection() {
  const { user, profile, refreshMemberData, signOutUser } = useAuth();
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [whatsapp, setWhatsapp] = useState(profile?.whatsapp || '');
  const [birthDate, setBirthDate] = useState(profile?.birthDate || '');
  const [marketingOptIn, setMarketingOptIn] = useState(
    Boolean(profile?.marketingOptIn)
  );
  const [preferences, setPreferences] = useState<string[]>(
    profile?.preferences || []
  );

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  const [showDeleteForm, setShowDeleteForm] = useState(false);
  const [deletionReason, setDeletionReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteNotice, setDeleteNotice] = useState('');

  if (!user || !profile) return null;

  const togglePreference = (item: string) => {
    setPreferences((prev) =>
      prev.includes(item)
        ? prev.filter((p) => p !== item)
        : prev.length < SCHEMA_LIMITS.PREFERENCES_MAX
          ? [...prev, item]
          : prev
    );
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMessage('');
    setSaveError('');

    const cleanName = displayName.trim();
    const normalizedWa = normalizeColombianWhatsapp(whatsapp);

    if (
      cleanName.length < SCHEMA_LIMITS.DISPLAY_NAME_MIN ||
      cleanName.length > SCHEMA_LIMITS.DISPLAY_NAME_MAX
    ) {
      setSaveError('El nombre debe tener entre 2 y 100 caracteres.');
      return;
    }

    if (!isValidWhatsapp(normalizedWa)) {
      setSaveError('Ingresa un número de WhatsApp válido (ej. +573001234567).');
      return;
    }

    if (birthDate && !SCHEMA_LIMITS.BIRTH_DATE_REGEX.test(birthDate)) {
      setSaveError('Selecciona una fecha de cumpleaños válida.');
      return;
    }

    setSaving(true);
    try {
      await updateMemberProfileFields({
        uid: user.uid,
        displayName: cleanName,
        whatsapp: normalizedWa,
        birthDate: birthDate || undefined,
        marketingOptIn,
        previousMarketingOptIn: Boolean(profile.marketingOptIn),
        preferences,
      });
      await refreshMemberData();
      setSaveMessage('Tus datos se guardaron correctamente.');
    } catch (err) {
      setSaveError(formatFriendlyFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletionRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    setDeleting(true);
    try {
      await submitAccountDeletionRequest(user.uid, deletionReason);
      await refreshMemberData();
      setDeleteNotice(
        'Registramos tu solicitud de eliminación de cuenta y supresión de datos. Nuestro equipo la procesará conforme a la Ley 1581 de 2012.'
      );
      setShowDeleteForm(false);
    } catch (err) {
      setSaveError(formatFriendlyFirebaseError(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="dulzara-card rounded-[24px] p-5 sm:p-6">
        <h2 className="font-display text-lg font-bold text-[#3B180A]">
          Mis datos y preferencias
        </h2>
        <p className="text-sm text-[#785447] mt-1 mb-5">
          Mantén tu WhatsApp actualizado para asociar tus compras en Dulzara.
        </p>

        <div className="pb-4 mb-5 border-b border-[#F2DFD5] text-sm">
          <span className="text-[#785447]">Correo: </span>
          <span className="font-bold text-[#3B180A]">{profile.email}</span>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-name" className="block text-sm font-bold text-[#3B180A] mb-1.5">
                Nombre completo
              </label>
              <input
                id="prof-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor="prof-wa" className="block text-sm font-bold text-[#3B180A] mb-1.5">
                WhatsApp
              </label>
              <input
                id="prof-wa"
                type="tel"
                required
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div>
            <label htmlFor="prof-bday" className="block text-sm font-bold text-[#3B180A] mb-1.5">
              Cumpleaños (opcional)
            </label>
            <input
              id="prof-bday"
              type="date"
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className={`${INPUT_CLASS} sm:w-64`}
            />
            <p className="mt-1.5 text-xs text-[#785447]">
              Solo lo usamos para detalles especiales de cumpleaños cuando haya campañas activas.
            </p>
          </div>

          <div>
            <p className="text-sm font-bold text-[#3B180A] mb-2">
              Categorías favoritas (opcional)
            </p>
            <div className="flex flex-wrap gap-2">
              {BEAUTY_PREFERENCE_OPTIONS.map((option) => {
                const active = preferences.includes(option);
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    onClick={() => togglePreference(option)}
                    className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#D44785] text-white border-[#D44785]'
                        : 'bg-[#FFF9F5] text-[#785447] border-[#EAD4C8] hover:border-[#D44785]/50 hover:text-[#3B180A]'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-[#F2DFD5]">
            <label className="flex items-start gap-3 text-sm text-[#3B180A] cursor-pointer">
              <input
                type="checkbox"
                checked={marketingOptIn}
                onChange={(e) => setMarketingOptIn(e.target.checked)}
                className="mt-1 w-4 h-4 rounded accent-[#D44785]"
              />
              <span>
                <span className="font-bold block">
                  Recibir novedades y promociones (opcional)
                </span>
                <span className="text-xs text-[#785447] leading-relaxed block mt-0.5">
                  Autorizo recibir avisos de lanzamientos y promociones por WhatsApp o correo.
                </span>
              </span>
            </label>
          </div>

          {saveMessage && (
            <div
              role="status"
              className="flex items-center gap-2 text-sm font-bold text-[#1B7448] dulzara-mint-card rounded-2xl px-4 py-3"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{saveMessage}</span>
            </div>
          )}

          {saveError && (
            <p
              role="alert"
              className="text-sm font-bold text-[#3B180A] dulzara-peach-card rounded-2xl px-4 py-3"
            >
              {saveError}
            </p>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
            <button
              type="submit"
              disabled={saving || profile.status === 'deletion_requested'}
              className="dulzara-btn-cocoa min-h-[46px] px-6 py-2.5 rounded-2xl text-sm font-bold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Guardando...' : 'Guardar cambios'}
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="dulzara-btn-outline min-h-[46px] px-5 py-2.5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              Cerrar sesión
            </button>
          </div>
        </form>
      </div>

      {/* Colombian Ley 1581 Account Deletion Request */}
      <div className="dulzara-card rounded-[24px] p-5">
        <h3 className="font-display text-base font-bold text-[#3B180A]">
          Privacidad y eliminación de cuenta
        </h3>
        <p className="text-xs text-[#785447] leading-relaxed mt-1 mb-3">
          Conforme a la Ley 1581 de 2012, puedes solicitar la eliminación de tu cuenta y tus datos personales en cualquier momento.
        </p>

        {profile.status === 'deletion_requested' || deleteNotice ? (
          <div className="p-4 rounded-2xl dulzara-peach-card text-xs text-[#3B180A] flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#C75930] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {deleteNotice ||
                'Tu cuenta tiene una solicitud de eliminación en trámite. Si deseas cancelarla, escríbenos por WhatsApp.'}
            </span>
          </div>
        ) : !showDeleteForm ? (
          <button
            type="button"
            onClick={() => setShowDeleteForm(true)}
            className="text-xs font-bold text-[#D44785] underline underline-offset-4 hover:text-[#3B180A] transition-colors min-h-[38px] cursor-pointer"
          >
            Solicitar eliminación de mi cuenta
          </button>
        ) : (
          <form onSubmit={handleDeletionRequest} className="space-y-3 pt-2">
            <div>
              <label htmlFor="del-reason" className="block text-xs font-bold text-[#3B180A] mb-1.5">
                Motivo (opcional)
              </label>
              <textarea
                id="del-reason"
                rows={2}
                maxLength={SCHEMA_LIMITS.DELETION_REASON_MAX}
                value={deletionReason}
                onChange={(e) => setDeletionReason(e.target.value)}
                placeholder="Cuéntanos si deseas compartir el motivo..."
                className="w-full px-4 py-2.5 rounded-2xl border border-[#EAD4C8] bg-[#FFF9F5] text-sm text-[#3B180A] focus:outline-none focus:border-[#D44785] focus:bg-white"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={deleting}
                className="dulzara-btn-berry min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {deleting ? 'Enviando...' : 'Confirmar solicitud'}
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteForm(false)}
                className="min-h-[42px] px-3 py-2 text-xs font-bold text-[#785447] hover:text-[#3B180A] cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
