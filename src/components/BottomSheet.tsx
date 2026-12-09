import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

/**
 * Warm, friendly slide-up sheet for secondary details and options so primary screens stay uncluttered.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
}: BottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={onClose}
        className="fixed inset-0 bg-[#3B180A]/35 backdrop-blur-[3px]"
      />

      <div className="animate-sheet-up relative z-10 w-full sm:max-w-lg max-h-[86vh] flex flex-col bg-[#FFFBF8] border-t sm:border border-[#F1E3DC] rounded-t-[28px] sm:rounded-[28px] shadow-[0_24px_60px_rgba(58,27,18,0.18)] overflow-hidden">
        <div className="pt-3 pb-1 flex justify-center sm:hidden" aria-hidden="true">
          <div className="w-10 h-1 rounded-full bg-[#E6D3C9]" />
        </div>

        <div className="px-6 pt-3.5 pb-4 sm:pt-5 border-b border-[#F1E3DC] bg-white/95 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold text-[#3A1B12] leading-snug">
              {title}
            </h2>
            {subtitle && (
              <p className="text-sm text-[#765A51] mt-1 leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="min-h-[40px] min-w-[40px] -mr-1 -mt-0.5 rounded-full bg-[#FCE8F1] text-[#3A1B12] hover:bg-[#F9D6E6] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-4 pb-safe">
          {children}
        </div>
      </div>
    </div>
  );
}
