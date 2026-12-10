import { useEffect, useState } from 'react';
import { isSafeHttpOrAssetUrl } from '../utils/businessProfile';

export const OFFICIAL_DULZARA_LOGO =
  '/assets/aistudio/Logotipo_Dulzara_con_estrella_rosa_3ca1dead.png';

interface BrandMarkProps {
  logoUrl?: string;
  brandName?: string;
  compact?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function BrandMark({
  logoUrl,
  brandName = 'Dulzara Rewards',
  compact = false,
  size,
}: BrandMarkProps) {
  const [customImgError, setCustomImgError] = useState(false);
  const [officialImgError, setOfficialImgError] = useState(false);

  useEffect(() => {
    setCustomImgError(false);
  }, [logoUrl]);

  const cleanLogoUrl = (logoUrl || '').trim();
  const hasCustomLogo =
    Boolean(cleanLogoUrl) &&
    isSafeHttpOrAssetUrl(cleanLogoUrl) &&
    !customImgError;

  const resolvedSize = size ?? (compact ? 'sm' : 'md');
  const heightClass =
    resolvedSize === 'lg'
      ? 'h-14 sm:h-16'
      : resolvedSize === 'md'
        ? 'h-12 sm:h-14'
        : 'h-10 sm:h-[52px]';

  if (hasCustomLogo) {
    return (
      <span className="inline-flex items-center whitespace-nowrap shrink-0">
        <img
          src={cleanLogoUrl}
          alt={brandName}
          referrerPolicy="no-referrer"
          onError={() => setCustomImgError(true)}
          className={`${heightClass} w-auto object-contain`}
        />
      </span>
    );
  }

  if (!officialImgError) {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 select-none">
        <img
          src={OFFICIAL_DULZARA_LOGO}
          alt={brandName}
          referrerPolicy="no-referrer"
          onError={() => setOfficialImgError(true)}
          className={`${heightClass} w-auto object-contain drop-shadow-[0_1px_2px_rgba(59,24,10,0.06)]`}
        />
      </span>
    );
  }

  const parts = (brandName || 'Dulzara Rewards').trim().split(/\s+/);
  const mainWord = parts[0] || 'Dulzara';
  const restWords = parts.slice(1).join(' ');

  return (
    <span className="inline-flex items-baseline gap-1.5 leading-none whitespace-nowrap shrink-0 select-none">
      <span className="font-display font-bold text-2xl tracking-[-0.02em] text-[#3B180A]">
        {mainWord}
      </span>
      {restWords && (
        <span className="text-xs font-bold tracking-wide text-[#D44785]">
          {restWords}
        </span>
      )}
    </span>
  );
}
