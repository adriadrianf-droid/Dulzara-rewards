import { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  MessageCircle,
  PauseCircle,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { AdminMemberBundle, ProgramSettings, TierId } from '../../types/loyalty';
import {
  buildWhatsappContactUrl,
  formatCop,
  getTierLabelFromSettings,
} from '../../utils/loyaltyRules';
import {
  buildRepurchaseWhatsappMessage,
  evaluateMemberCommercialFlags,
  getCrmSegmentLabel,
  searchMemberBundles,
} from '../../utils/operationsEngine';
import {
  checkOperationAllowedByEmergencyControls,
  matchSmartCrmGroup,
  SmartCrmGroupId,
} from '../../utils/securityGuard';

const CRM_GROUPS: { id: SmartCrmGroupId; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'nuevas', label: 'Nuevas' },
  { id: 'sin_segunda_compra', label: 'Sin 2ª compra' },
  { id: 'frecuentes', label: 'Frecuentes' },
  { id: 'inactivas_30', label: 'Inactivas 30d' },
  { id: 'inactivas_60', label: 'Inactivas 60d' },
  { id: 'inactivas_90', label: 'Inactivas 90d' },
  { id: 'canje_listo', label: 'Canje listo' },
  { id: 'por_vencer', label: 'Por vencer' },
  { id: 'vip', label: 'VIP' },
  { id: 'alto_potencial', label: 'Alto potencial' },
  { id: 'mejores_referentes', label: 'Mejores referentes' },
];

interface SavedCrmPreset {
  id: string;
  label: string;
  group: SmartCrmGroupId;
  tier: TierId | 'all';
  onlyOptIn: boolean;
}

const PRESETS_STORAGE_KEY = 'dulzara_admin_crm_presets_v1';

function loadSavedPresets(): SavedCrmPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function AdminCampaignsCrmView({
  members,
  settings,
  initialGroup,
  onOpenMember,
}: {
  members: AdminMemberBundle[];
  settings: ProgramSettings;
  initialGroup?: SmartCrmGroupId;
  onOpenMember: (uid: string) => void;
}) {
  const [group, setGroup] = useState<SmartCrmGroupId>(initialGroup || 'all');
  const [tierFilter, setTierFilter] = useState<TierId | 'all'>('all');
  const [onlyOptIn, setOnlyOptIn] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [presets, setPresets] = useState<SavedCrmPreset[]>(() => loadSavedPresets());
  const [presetName, setPresetName] = useState('');
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  const campaignCheck = checkOperationAllowedByEmergencyControls(settings, 'campaign');

  useEffect(() => {
    if (initialGroup) setGroup(initialGroup);
  }, [initialGroup]);

  const groupCounts = useMemo(() => {
    const counts: Record<SmartCrmGroupId, number> = {
      all: members.length,
      nuevas: 0,
      sin_segunda_compra: 0,
      frecuentes: 0,
      inactivas_30: 0,
      inactivas_60: 0,
      inactivas_90: 0,
      canje_listo: 0,
      por_vencer: 0,
      vip: 0,
      alto_potencial: 0,
      mejores_referentes: 0,
    };
    const now = Date.now();
    for (const m of members) {
      for (const g of CRM_GROUPS) {
        if (g.id === 'all') continue;
        if (matchSmartCrmGroup(m, g.id, settings, now)) {
          counts[g.id] += 1;
        }
      }
    }
    return counts;
  }, [members, settings]);

  const visible = useMemo(() => {
    const now = Date.now();
    const base = queryText.trim() ? searchMemberBundles(members, queryText) : members;
    return base
      .filter((m) => matchSmartCrmGroup(m, group, settings, now))
      .filter((m) => (tierFilter === 'all' ? true : m.account.tierId === tierFilter))
      .filter((m) => (onlyOptIn ? Boolean(m.profile.marketingOptIn) : true))
      .map((m) => ({
        ...m,
        flags: evaluateMemberCommercialFlags(m.account, settings, now),
      }));
  }, [members, queryText, group, tierFilter, onlyOptIn, settings]);

  const saveCurrentPreset = () => {
    const label = presetName.trim();
    if (label.length < 2) return;
    const next: SavedCrmPreset[] = [
      { id: `p_${Date.now()}`, label: label.slice(0, 32), group, tier: tierFilter, onlyOptIn },
      ...presets.slice(0, 7),
    ];
    setPresets(next);
    setPresetName('');
    try {
      localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const removePreset = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    try {
      localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const copyMessage = async (uid: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUid(uid);
      setTimeout(() => setCopiedUid(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
          Centro inteligente de recompra y CRM
        </h1>
        <p className="text-sm text-[#765A51] mt-1">
          Grupos dinámicos calculados únicamente con el historial real de compras, saldo y preferencias voluntarias. Respetamos siempre la autorización comercial de cada clienta.
        </p>
      </div>

      {!campaignCheck.allowed && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14] flex items-center gap-2.5"
        >
          <PauseCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{campaignCheck.reason}</span>
        </div>
      )}

      {/* 12 Dynamic Segment Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 tabular-nums">
        {CRM_GROUPS.map((opt) => {
          const active = group === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setGroup(opt.id)}
              className={`px-3.5 py-2.5 rounded-2xl text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                active
                  ? 'bg-[#3A1B12] text-white'
                  : 'bg-white border border-[#F1E3DC] text-[#3A1B12] hover:border-[#C8437B]'
              }`}
            >
              <span className="text-xs font-semibold truncate">{opt.label}</span>
              <span
                className={`text-xs font-bold shrink-0 ${
                  active ? 'text-[#FADCE8]' : 'text-[#A43868]'
                }`}
              >
                {groupCounts[opt.id]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Combined Filters + Saved Presets Bar */}
      <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="w-4 h-4 text-[#A43868] absolute left-3.5 top-3"
              aria-hidden="true"
            />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Filtrar en este grupo por nombre, WhatsApp o ID..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
            />
          </div>

          <select
            aria-label="Filtrar por nivel"
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as TierId | 'all')}
            className="px-3 py-2 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs font-semibold text-[#3A1B12]"
          >
            <option value="all">Todos los niveles</option>
            <option value="sweet">Dulzara Sweet</option>
            <option value="glow">Dulzara Glow</option>
            <option value="vip">Dulzara VIP</option>
          </select>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#3A1B12] cursor-pointer">
            <input
              type="checkbox"
              checked={onlyOptIn}
              onChange={(e) => setOnlyOptIn(e.target.checked)}
              className="w-4 h-4 accent-[#C8437B]"
            />
            Solo con opt-in WhatsApp
          </label>
        </div>

        {/* Save Filter Preset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F1E3DC]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-[#765A51]">Filtros guardados:</span>
            {presets.length === 0 ? (
              <span className="text-[11px] text-[#9B7F75]">Ninguno todavía</span>
            ) : (
              presets.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FFF4F8] border border-[#F3D2E2] text-[11px] font-semibold text-[#A43868]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setGroup(p.group);
                      setTierFilter(p.tier);
                      setOnlyOptIn(p.onlyOptIn);
                    }}
                    className="cursor-pointer hover:underline"
                  >
                    {p.label}
                  </button>
                  <button
                    type="button"
                    aria-label={`Eliminar filtro ${p.label}`}
                    onClick={() => removePreset(p.id)}
                    className="text-[#9B7F75] hover:text-[#8A2E14] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </span>
              ))
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              maxLength={32}
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Guardar vista actual..."
              className="px-2.5 py-1.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-[11px] text-[#3A1B12] w-40"
            />
            <button
              type="button"
              onClick={saveCurrentPreset}
              disabled={presetName.trim().length < 2}
              className="px-2.5 py-1.5 rounded-xl bg-[#3A1B12] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <BookmarkPlus className="w-3 h-3" aria-hidden="true" />
              Guardar
            </button>
          </div>
        </div>
      </div>

      {/* Results Header */}
      <div className="flex items-center justify-between text-xs text-[#765A51] tabular-nums">
        <span>
          Mostrando <strong className="text-[#3A1B12]">{visible.length}</strong>{' '}
          {visible.length === 1 ? 'clienta' : 'clientas'}
        </span>
        <span>
          Con autorización WhatsApp:{' '}
          <strong className="text-[#1E754B]">
            {visible.filter((v) => v.profile.marketingOptIn).length}
          </strong>
        </span>
      </div>

      {/* Members CRM Cards */}
      <div className="space-y-3">
        {visible.length === 0 ? (
          <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-8 text-center text-sm text-[#765A51]">
            No hay clientas que coincidan con esta combinación de filtros.
          </div>
        ) : (
          visible.map((item) => {
            const suggestedMsg = buildRepurchaseWhatsappMessage({
              profile: item.profile,
              account: item.account,
              settings,
            });
            const waUrl = buildWhatsappContactUrl(item.profile.whatsapp, suggestedMsg);

            return (
              <div
                key={item.profile.uid}
                className="bg-white border border-[#F1E3DC] rounded-[22px] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <button
                      type="button"
                      onClick={() => onOpenMember(item.profile.uid)}
                      className="font-display text-lg font-semibold text-[#3A1B12] hover:text-[#C8437B] text-left cursor-pointer"
                    >
                      {item.profile.displayName}
                    </button>
                    <p className="text-xs text-[#765A51] mt-0.5 tabular-nums">
                      {item.profile.memberCode} · {getCrmSegmentLabel(item.flags.segment)} ·{' '}
                      {getTierLabelFromSettings(item.account.tierId, settings)} · {item.account.availablePoints}{' '}
                      {item.account.availablePoints === 1 ? 'punto' : 'puntos'} ·{' '}
                      {item.account.ordersCount ?? 0} compras (
                      {formatCop(item.account.totalSpendCop ?? item.account.qualifyingSpend12mCop)})
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                    {item.flags.hasRedeemablePoints && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#E6F7EE] text-[#1E754B]">
                        Canje listo
                      </span>
                    )}
                    {item.flags.hasExpiringPointsSoon && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#FFF5DE] text-[#9E6B18]">
                        Por vencer
                      </span>
                    )}
                    {item.flags.isReferrer && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#FCE8F1] text-[#A43868]">
                        Referente ({item.account.referralsCompletedCount})
                      </span>
                    )}
                  </div>
                </div>

                {item.profile.preferences && item.profile.preferences.length > 0 && (
                  <p className="text-xs text-[#765A51]">
                    Intereses voluntarios: <strong>{item.profile.preferences.join(', ')}</strong>
                  </p>
                )}

                <div className="rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] p-3.5 text-xs text-[#594741] leading-relaxed">
                  <p className="font-bold text-[#3A1B12] mb-1">Mensaje sugerido:</p>
                  <p>{suggestedMsg}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {item.profile.marketingOptIn && campaignCheck.allowed ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dulzara-btn-cocoa px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        Enviar por WhatsApp
                      </a>
                      <button
                        type="button"
                        onClick={() => void copyMessage(item.profile.uid, suggestedMsg)}
                        className="px-3.5 py-2 rounded-full bg-white border border-[#ECDBD2] text-xs font-semibold text-[#765A51] hover:border-[#C8437B] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedUid === item.profile.uid ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#1E754B]" aria-hidden="true" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            Copiar texto
                          </>
                        )}
                      </button>
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9E6B18]">
                      <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                      {!campaignCheck.allowed
                        ? 'Campañas pausadas por control de emergencia'
                        : 'Sin autorización comercial WhatsApp (respetar exclusión)'}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenMember(item.profile.uid)}
                    className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                  >
                    Ver ficha completa
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
