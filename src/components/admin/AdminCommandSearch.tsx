import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Coins,
  Gift,
  HeartHandshake,
  Receipt,
  Search,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import {
  performSelectiveUniversalSearch,
  UniversalSearchResults,
} from '../../services/adminEnterpriseService';
import { AdminMemberBundle } from '../../types/loyalty';
import { formatCop } from '../../utils/loyaltyRules';

const RECENT_STORAGE_KEY = 'dulzara_admin_recent_searches_v1';

interface FlatResultItem {
  id: string;
  category: 'Clientas' | 'Facturas' | 'Canjes' | 'Referidos' | 'Besties';
  title: string;
  subtitle: string;
  onSelect: () => void;
  secondaryAction?: { label: string; onClick: () => void };
}

export function AdminCommandSearch({
  open,
  onClose,
  cachedMembers,
  canAdjustPoints,
  onOpenMember,
  onOpenPointsEditor,
  onOpenOrder,
  onOpenRedemption,
  onOpenBesties,
  onOpenReferrals,
}: {
  open: boolean;
  onClose: () => void;
  cachedMembers: AdminMemberBundle[];
  canAdjustPoints: boolean;
  onOpenMember: (uid: string) => void;
  onOpenPointsEditor: (bundle: AdminMemberBundle) => void;
  onOpenOrder: (invoiceId: string) => void;
  onOpenRedemption: (code: string) => void;
  onOpenBesties: () => void;
  onOpenReferrals: () => void;
}) {
  const [queryText, setQueryText] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<UniversalSearchResults>({
    members: [],
    orders: [],
    redemptions: [],
    referralCodes: [],
    besties: [],
  });
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentQueries, setRecentQueries] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
    } catch {
      return [];
    }
  });
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 30);
    } else {
      setQueryText('');
      setSelectedIndex(0);
    }
  }, [open]);

  const rememberQuery = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [clean, ...recentQueries.filter((q) => q !== clean)].slice(0, 5);
    setRecentQueries(next);
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
  };

  // Debounced selective search (220ms) to protect Firestore quotas
  useEffect(() => {
    if (!open) return;
    if (queryText.trim().length < 2) {
      setResults({
        members: cachedMembers.slice(0, 5),
        orders: [],
        redemptions: [],
        referralCodes: [],
        besties: [],
      });
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await performSelectiveUniversalSearch(queryText, cachedMembers);
        if (!cancelled) {
          setResults(res);
          setSelectedIndex(0);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [queryText, open, cachedMembers]);

  const flatItems = useMemo<FlatResultItem[]>(() => {
    const list: FlatResultItem[] = [];

    for (const m of results.members) {
      list.push({
        id: `m_${m.profile.uid}`,
        category: 'Clientas',
        title: m.profile.displayName,
        subtitle: `${m.profile.memberCode} · ${m.profile.whatsapp} · ${m.account.availablePoints} puntos`,
        onSelect: () => {
          rememberQuery(queryText || m.profile.displayName);
          onClose();
          onOpenMember(m.profile.uid);
        },
        secondaryAction: canAdjustPoints
          ? {
              label: 'Ajustar puntos',
              onClick: () => {
                rememberQuery(queryText || m.profile.displayName);
                onClose();
                onOpenPointsEditor(m);
              },
            }
          : undefined,
      });
    }

    for (const o of results.orders) {
      list.push({
        id: `o_${o.id}`,
        category: 'Facturas',
        title: `Factura #${o.externalOrderId}`,
        subtitle: `${formatCop(o.eligibleSubtotalCop, true)} · +${o.pointsCalculated} puntos · ${o.paymentStatus}`,
        onSelect: () => {
          rememberQuery(o.externalOrderId);
          onClose();
          onOpenOrder(o.externalOrderId);
        },
      });
    }

    for (const r of results.redemptions) {
      list.push({
        id: `r_${r.code}`,
        category: 'Canjes',
        title: `Código ${r.code}`,
        subtitle: `${r.pointsReserved} puntos (${formatCop(r.copValue, true)}) · Estado: ${r.status}`,
        onSelect: () => {
          rememberQuery(r.code);
          onClose();
          onOpenRedemption(r.code);
        },
      });
    }

    for (const ref of results.referralCodes) {
      list.push({
        id: `ref_${ref.code}`,
        category: 'Referidos',
        title: `Código referido ${ref.code}`,
        subtitle: ref.active ? 'Activo · Ver clienta propietaria' : 'Inactivo',
        onSelect: () => {
          rememberQuery(ref.code);
          onClose();
          onOpenReferrals();
          onOpenMember(ref.userId);
        },
      });
    }

    for (const b of results.besties) {
      list.push({
        id: `b_${b.code}`,
        category: 'Besties',
        title: `Bestie ${b.publicName} (${b.code})`,
        subtitle: 'Abrir perfil o módulo Dulzara Besties 2.0',
        onSelect: () => {
          rememberQuery(b.code);
          onClose();
          onOpenBesties();
          onOpenMember(b.userId);
        },
      });
    }

    return list;
  }, [results, queryText, canAdjustPoints]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (flatItems.length > 0 ? (prev + 1) % flatItems.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        flatItems.length > 0 ? (prev - 1 + flatItems.length) % flatItems.length : 0
      );
    } else if (e.key === 'Enter' && flatItems[selectedIndex]) {
      e.preventDefault();
      flatItems[selectedIndex].onSelect();
    }
  };

  const categoryIcon = (cat: FlatResultItem['category']) => {
    switch (cat) {
      case 'Clientas':
        return <User className="w-4 h-4 text-[#A43868]" aria-hidden="true" />;
      case 'Facturas':
        return <Receipt className="w-4 h-4 text-[#3A1B12]" aria-hidden="true" />;
      case 'Canjes':
        return <Gift className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />;
      case 'Referidos':
        return <Coins className="w-4 h-4 text-[#C05D39]" aria-hidden="true" />;
      case 'Besties':
        return <HeartHandshake className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#3A1B12]/40 backdrop-blur-[2px] flex items-start justify-center pt-12 sm:pt-20 px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Buscador universal administrativo"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white border border-[#ECDBD2] rounded-[24px] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-[#F1E3DC]">
          <Search className="w-5 h-5 text-[#A43868] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Buscar clienta, WhatsApp, DUL-..., factura FAC-..., CANJE-..., BESTIE-..."
            aria-label="Término de búsqueda universal"
            className="flex-1 text-sm sm:text-base text-[#3A1B12] placeholder:text-[#9A7E74] focus:outline-none bg-transparent"
          />
          {searching && (
            <span className="text-xs text-[#A43868] font-medium shrink-0">Buscando...</span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar buscador"
            className="p-1.5 rounded-lg text-[#765A51] hover:bg-[#FFF5F0] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Recent Searches */}
        {queryText.trim().length < 2 && recentQueries.length > 0 && (
          <div className="px-5 py-3 bg-[#FFFBF8] border-b border-[#F1E3DC] flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#765A51] inline-flex items-center gap-1 mr-1">
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              Recientes:
            </span>
            {recentQueries.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => setQueryText(term)}
                className="text-xs font-medium text-[#3A1B12] px-2.5 py-1 rounded-lg bg-white border border-[#ECDBD2] hover:border-[#C8437B] cursor-pointer"
              >
                {term}
              </button>
            ))}
          </div>
        )}

        {/* Categorized Results */}
        <div className="max-h-[60vh] overflow-y-auto divide-y divide-[#F6ECE6]">
          {flatItems.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#765A51]">
              {queryText.trim().length >= 2
                ? `Sin coincidencias para "${queryText}". Prueba con el código DUL, factura exacta o código CANJE.`
                : 'Escribe para buscar clientas, facturas, canjes, referidos o códigos Bestie.'}
            </div>
          ) : (
            flatItems.map((item, idx) => {
              const active = idx === selectedIndex;
              return (
                <div
                  key={item.id}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`flex items-center justify-between gap-3 px-5 py-3 transition-colors ${
                    active ? 'bg-[#FFF3F7]' : 'bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={item.onSelect}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="w-9 h-9 rounded-xl bg-[#FFF7F3] border border-[#F1E3DC] flex items-center justify-center shrink-0">
                      {categoryIcon(item.category)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#3A1B12] truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-[#765A51] truncate tabular-nums">
                        {item.category} · {item.subtitle}
                      </p>
                    </div>
                  </button>

                  {item.secondaryAction && (
                    <button
                      type="button"
                      onClick={item.secondaryAction.onClick}
                      className="text-xs font-semibold text-[#A43868] hover:text-[#3A1B12] px-3 py-1.5 rounded-lg border border-[#F1D8E3] bg-white shrink-0 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      {item.secondaryAction.label}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Keyboard Hints Footer */}
        <div className="px-5 py-2.5 bg-[#FFFBF8] border-t border-[#F1E3DC] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#765A51]">
          <span>Usa ↑ ↓ para navegar · Enter para abrir · Esc para cerrar</span>
          <span>Búsqueda selectiva segura (sin descargar toda la base)</span>
        </div>
      </div>
    </div>
  );
}
