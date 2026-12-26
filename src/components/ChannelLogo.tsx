import { useEffect, useState } from 'react';
import { flagEmoji } from '@/src/services/famelackApi';

interface ChannelLogoProps {
  name: string;
  country?: string;
  logo?: string;
  category?: string;
}

interface NetworkTheme {
  short: string;
  bg: string;
  border: string;
  text: string;
}

function resolveNetworkTheme(name: string, category?: string): NetworkTheme {
  const upper = name.toUpperCase();

  if (/\bBEIN\b/.test(upper)) {
    return {
      short: 'beIN',
      bg: '#1E1138',
      border: '#7C3AED',
      text: '#E9D5FF',
    };
  }
  if (/CANAL\s*\+/.test(upper)) {
    return {
      short: 'C+',
      bg: '#111111',
      border: '#E2E8F0',
      text: '#FFFFFF',
    };
  }
  if (/\bDAZN\b/.test(upper)) {
    return {
      short: 'DAZN',
      bg: '#18181B',
      border: '#FACC15',
      text: '#FEF08A',
    };
  }
  if (/\bSKY\b/.test(upper)) {
    return {
      short: 'SKY',
      bg: '#172554',
      border: '#38BDF8',
      text: '#BAE6FD',
    };
  }
  if (/\bEUROSPORT\b/.test(upper)) {
    return {
      short: 'EURO',
      bg: '#0F172A',
      border: '#60A5FA',
      text: '#DBEAFE',
    };
  }
  if (/\bRMC\b/.test(upper)) {
    return {
      short: 'RMC',
      bg: '#3B0D14',
      border: '#F43F5E',
      text: '#FECDD3',
    };
  }
  if (/\bTNT\b/.test(upper)) {
    return {
      short: 'TNT',
      bg: '#2E1065',
      border: '#A78BFA',
      text: '#EDE9FE',
    };
  }
  if (/\bESPN\b/.test(upper)) {
    return {
      short: 'ESPN',
      bg: '#450A0A',
      border: '#EF4444',
      text: '#FECACA',
    };
  }
  if (/\bELEVEN\b/.test(upper)) {
    return {
      short: '11',
      bg: '#0C2438',
      border: '#22D3EE',
      text: '#A5F3FC',
    };
  }
  if (/\bMOVISTAR\b|\bLALIGA\b|\bLA LIGA\b/.test(upper)) {
    return {
      short: 'M+',
      bg: '#052E16',
      border: '#22C55E',
      text: '#BBF7D0',
    };
  }
  if (/\bBFM\b/.test(upper)) {
    return {
      short: 'BFM',
      bg: '#0B2545',
      border: '#38BDF8',
      text: '#E0F2FE',
    };
  }
  if (/\bFRANCE\s*24\b/.test(upper)) {
    return {
      short: 'F24',
      bg: '#0C2D48',
      border: '#0EA5E9',
      text: '#E0F2FE',
    };
  }
  if (/\bFRANCE\s*[2345]\b/.test(upper)) {
    const num = upper.match(/\bFRANCE\s*([2345])\b/)?.[1] ?? 'F';
    return {
      short: `FR${num}`,
      bg: '#172554',
      border: '#3B82F6',
      text: '#DBEAFE',
    };
  }
  if (/\bTF1\b/.test(upper)) {
    return {
      short: 'TF1',
      bg: '#1E1B4B',
      border: '#6366F1',
      text: '#E0E7FF',
    };
  }
  if (/\bM6\b/.test(upper)) {
    return {
      short: 'M6',
      bg: '#27173A',
      border: '#A855F7',
      text: '#F3E8FF',
    };
  }
  if (/\bARTE\b/.test(upper)) {
    return {
      short: 'arte',
      bg: '#3B150E',
      border: '#F97316',
      text: '#FFEDD5',
    };
  }
  if (/\bEQUIPE\b/.test(upper)) {
    return {
      short: 'LEQ',
      bg: '#3F0E15',
      border: '#FB7185',
      text: '#FFE4E6',
    };
  }
  if (/\bALKASS\b|\bSSC\b|\bAD SPORTS\b/.test(upper)) {
    return {
      short: 'AR',
      bg: '#064E3B',
      border: '#10B981',
      text: '#D1FAE5',
    };
  }

  // Fallback monogramme propre de 2-3 lettres basé sur le nom réel de la chaîne
  const cleanTokens = name
    .replace(/^\s*[A-Z]{2,3}\s*:\s*/i, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .trim()
    .split(/[\s\-_]+/)
    .filter(Boolean);

  let short = 'TV';
  if (cleanTokens.length >= 2) {
    short = `${cleanTokens[0][0] ?? ''}${cleanTokens[1][0] ?? ''}`.toUpperCase();
  } else if (cleanTokens[0]) {
    short = cleanTokens[0].slice(0, 3).toUpperCase();
  }

  const isSport = category?.includes('foot') || category?.includes('sport');
  return {
    short: short || 'TV',
    bg: isSport ? '#0F2233' : '#161D2B',
    border: isSport ? 'rgba(34, 211, 238, 0.45)' : 'rgba(148, 163, 184, 0.35)',
    text: isSport ? '#67E8F9' : '#E2E8F0',
  };
}

export function ChannelLogo({ name, country, logo, category }: ChannelLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logo]);

  const safeLogo = logo && /^https?:\/\//i.test(logo) && !imgFailed ? logo : null;
  const theme = resolveNetworkTheme(name, category);
  const flag = country ? flagEmoji(country) : '';

  return (
    <div
      className="relative w-11 h-11 rounded-lg flex items-center justify-center shrink-0 overflow-hidden select-none"
      style={{
        backgroundColor: safeLogo ? '#0B1018' : theme.bg,
        border: `1px solid ${theme.border}`,
      }}
      aria-hidden="true"
    >
      {safeLogo ? (
        <img
          src={safeLogo}
          alt={name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="w-full h-full object-contain p-1"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span
          className="font-display font-extrabold tracking-tight text-xs leading-none text-center px-0.5"
          style={{ color: theme.text }}
        >
          {theme.short}
        </span>
      )}

      {flag && (
        <span
          className="absolute bottom-0 right-0 text-[11px] leading-none px-1 py-0.5 rounded-tl bg-black/75"
          title={country?.toUpperCase()}
        >
          {flag}
        </span>
      )}
    </div>
  );
}
