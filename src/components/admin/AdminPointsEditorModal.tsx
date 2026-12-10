import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import { executeAuditedPointsAdjustmentTransaction } from '../../services/adminEnterpriseService';
import { AdminMemberBundle, ProgramSettings } from '../../types/loyalty';
import { formatCop, formatPointsWord } from '../../utils/loyaltyRules';
import {
  computeManualPointsAdjustmentPlan,
  MANUAL_ADJUSTMENT_REASON_PRESETS,
  ManualAdjustmentCategory,
  ManualAdjustmentReasonPreset,
} from '../../utils/securityGuard';

const QUICK_DELTAS = [10, 25, 50, 100];

export function AdminPointsEditorModal({
  member,
  settings,
  actorUid,
  actorEmail,
  onClose,
  onSaved,
}: {
  member: AdminMemberBundle | null;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
  onClose: () => void;
  onSaved: (summary: string) => Promise<void>;
}) {
  const [selectedPresetId, setSelectedPresetId] = useState<string>('error_correction');
  const [deltaStr, setDeltaStr] = useState('');
  const [category, setCategory] = useState<ManualAdjustmentCategory>('admin_adjustment');
  const [reason, setReason] = useState('');
  const [reinforcedConfirmed, setReinforcedConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const parsedDelta = parseInt(deltaStr, 10) || 0;

  const selectedPreset = useMemo(
    () => MANUAL_ADJUSTMENT_REASON_PRESETS.find((p) => p.id === selectedPresetId) || null,
    [selectedPresetId]
  );

  const plan = useMemo(() => {
    if (!member) return null;
    const composedReason =
      selectedPreset && selectedPreset.id !== 'custom_other' && reason.trim()
        ? `${selectedPreset.label}: ${reason.trim()}`
        : reason.trim();
    return computeManualPointsAdjustmentPlan({
      account: member.account,
      pointsDelta: parsedDelta,
      reason: composedReason,
      settings,
    });
  }, [member, parsedDelta, reason, selectedPreset, settings]);

  if (!member) return null;

  const handleSelectPreset = (preset: ManualAdjustmentReasonPreset) => {
    setSelectedPresetId(preset.id);
    setCategory(preset.category);
    setError('');
    setReinforcedConfirmed(false);
    // Adjust sign of existing delta to match preset's natural direction if non-zero
    if (parsedDelta !== 0) {
      const abs = Math.abs(parsedDelta);
      setDeltaStr(String(preset.defaultDirection === 'subtract' ? -abs : abs));
    }
  };

  const applyQuickDelta = (val: number) => {
    setDeltaStr(String(val));
    setReinforcedConfirmed(false);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!plan?.valid) {
      setError(plan?.error || 'Revisa los datos del ajuste.');
      return;
    }
    if (plan.requiresReinforcedConfirmation && !reinforcedConfirmed) {
      setError(
        `Este ajuste supera ${plan.thresholdPoints} puntos. Marca la casilla de confirmación reforzada.`
      );
      return;
    }

    setSaving(true);
    try {
      const res = await executeAuditedPointsAdjustmentTransaction({
        userId: member.profile.uid,
        pointsDelta: plan.pointsDelta,
        category,
        reason: plan.sanitizedReason,
        reinforcedConfirmed,
        settings,
        actorUid,
        actorEmail,
      });
      await onSaved(
        `Ajuste manual auditado para ${member.profile.displayName}: ${res.plan.pointsDelta > 0 ? '+' : ''}${res.plan.pointsDelta} ${formatPointsWord(Math.abs(res.plan.pointsDelta))}. Nuevo saldo: ${res.plan.newAvailablePoints} ${formatPointsWord(res.plan.newAvailablePoints)}.`
      );
      onClose();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#3A1B12]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Realizar ajuste manual de puntos"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white border border-[#ECDBD2] rounded-[24px] shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#F1E3DC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FCE8F1] text-[#C8437B] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold text-[#3A1B12] truncate">
                Realizar ajuste manual
              </h2>
              <p className="text-xs text-[#765A51] truncate">
                {member.profile.displayName} · {member.profile.memberCode} · Situaciones extraordinarias
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ajuste manual"
            className="p-2 rounded-lg text-[#765A51] hover:bg-[#FFF5F0] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Strict Separation Callout */}
          <div className="p-3.5 rounded-2xl bg-[#FFF8EE] border border-[#F5D9B5] text-xs text-[#7A4A10] flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#B4690E]" aria-hidden="true" />
            <span>
              <strong>Solo para ajustes extraordinarios:</strong> este movimiento nunca se registra como compra y{' '}
              <strong>no genera puntos Bestie, bonos de referido ni cambios de nivel</strong>. Para compras normales o descuentos en factura usa las acciones dedicadas.
            </span>
          </div>

          {/* 7 Exact Extraordinary Reason Presets */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-[#3A1B12]">1. Selecciona el motivo del ajuste</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {MANUAL_ADJUSTMENT_REASON_PRESETS.map((preset) => {
                const active = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className={`text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#FFF3F8] border-[#C8437B] text-[#3A1B12]'
                        : 'bg-[#FFFBF8] border-[#ECDBD2] text-[#765A51] hover:border-[#C8437B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#3A1B12]">{preset.label}</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                          preset.defaultDirection === 'subtract'
                            ? 'bg-[#FFF0EB] text-[#B93829]'
                            : 'bg-[#E6F7EE] text-[#1E754B]'
                        }`}
                      >
                        {preset.defaultDirection === 'subtract' ? 'Restar' : 'Sumar'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#765A51] mt-0.5 line-clamp-1">
                      {preset.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Buttons (+ / -) */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-[#3A1B12]">2. Cantidad de puntos a sumar o restar</p>
            <div className="grid grid-cols-4 gap-2">
              {QUICK_DELTAS.map((n) => (
                <button
                  key={`add_${n}`}
                  type="button"
                  onClick={() => applyQuickDelta(n)}
                  className={`py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer tabular-nums ${
                    parsedDelta === n
                      ? 'bg-[#1E754B] text-white border-[#1E754B]'
                      : 'bg-[#F3FBF7] text-[#1E754B] border-[#CBEAD9] hover:border-[#1E754B]'
                  }`}
                >
                  +{n}
                </button>
              ))}
              {QUICK_DELTAS.map((n) => (
                <button
                  key={`sub_${n}`}
                  type="button"
                  onClick={() => applyQuickDelta(-n)}
                  className={`py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer tabular-nums ${
                    parsedDelta === -n
                      ? 'bg-[#B93829] text-white border-[#B93829]'
                      : 'bg-[#FFF5F2] text-[#B93829] border-[#F4D0C8] hover:border-[#B93829]'
                  }`}
                >
                  -{n}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Amount + Audit Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="adj-custom-qty" className="block text-xs font-bold text-[#3A1B12] mb-1">
                Cantidad exacta (+ o -)
              </label>
              <input
                id="adj-custom-qty"
                type="number"
                value={deltaStr}
                onChange={(e) => {
                  setDeltaStr(e.target.value);
                  setReinforcedConfirmed(false);
                }}
                placeholder="Ej. 35 o -20"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
              />
            </div>

            <div>
              <label htmlFor="adj-category" className="block text-xs font-bold text-[#3A1B12] mb-1">
                Clasificación de auditoría
              </label>
              <select
                id="adj-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ManualAdjustmentCategory)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
              >
                <option value="admin_adjustment">Ajuste administrativo</option>
                <option value="bonus">Bonificación / Premio</option>
                <option value="compensation">Compensación a clienta</option>
                <option value="audited_reversal">Devolución / Cancelación</option>
              </select>
            </div>
          </div>

          {/* Mandatory Reason Detail */}
          <div>
            <label htmlFor="adj-reason" className="block text-xs font-bold text-[#3A1B12] mb-1">
              3. Detalle obligatorio del motivo (queda en historial de auditoría)
            </label>
            <textarea
              id="adj-reason"
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                selectedPreset
                  ? `Ej. ${selectedPreset.description}`
                  : 'Describe brevemente el motivo de este ajuste extraordinario'
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
            />
          </div>

          {/* Live Impact Preview */}
          <div className="rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] p-4 space-y-2 text-xs tabular-nums">
            <div className="flex justify-between text-[#765A51]">
              <span>Saldo anterior disponible</span>
              <strong className="text-[#3A1B12]">
                {member.account.availablePoints} {formatPointsWord(member.account.availablePoints)}
              </strong>
            </div>
            {member.account.reservedPoints > 0 && (
              <div className="flex justify-between text-[#9E6B18]">
                <span>Puntos reservados (protegidos)</span>
                <strong>{member.account.reservedPoints} puntos</strong>
              </div>
            )}
            <div className="flex justify-between text-[#765A51]">
              <span>Movimiento a registrar</span>
              <strong className={parsedDelta >= 0 ? 'text-[#1E754B]' : 'text-[#B93829]'}>
                {parsedDelta > 0 ? `+${parsedDelta}` : parsedDelta}{' '}
                {formatPointsWord(Math.abs(parsedDelta))}
              </strong>
            </div>
            <div className="flex justify-between text-[#765A51]">
              <span>Nuevo saldo disponible</span>
              <strong className="text-sm text-[#3A1B12]">
                {plan ? plan.newAvailablePoints : member.account.availablePoints}{' '}
                {formatPointsWord(plan ? plan.newAvailablePoints : member.account.availablePoints)}
              </strong>
            </div>
            <div className="flex justify-between text-[#765A51] pt-2 border-t border-[#F1E3DC]">
              <span>Impacto económico nominal</span>
              <strong className="text-[#A43868]">
                {formatCop(plan?.copImpact ?? 0, true)}
              </strong>
            </div>
          </div>

          {/* Reinforced confirmation for high adjustments */}
          {plan?.requiresReinforcedConfirmation && (
            <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF5DE] border border-[#F3D79B] text-xs text-[#6E490A] cursor-pointer">
              <input
                type="checkbox"
                checked={reinforcedConfirmed}
                onChange={(e) => setReinforcedConfirmed(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#C8437B]"
              />
              <span>
                <strong className="inline-flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  Confirmación reforzada (ajuste &ge; {plan.thresholdPoints} puntos):
                </strong>{' '}
                Confirmo este ajuste elevado y entiendo que quedará registrado en el Centro de Seguridad.
              </span>
            </label>
          )}

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14] flex items-start gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#ECDBD2] text-xs font-semibold text-[#765A51] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || !plan?.valid || (plan.requiresReinforcedConfirmation && !reinforcedConfirmed)}
              className="dulzara-btn-berry px-5 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              {saving ? 'Guardando ajuste...' : 'Aplicar ajuste manual auditado'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
