import { useState } from 'react';
interface Props { src?: string; label: string; className?: string; }
export function IdentityImage({ src, label, className = 'w-8 h-8' }: Props) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const safeSrc = src && (/^https:\/\//i.test(src) || /^\/(?!\/)/.test(src)) ? src : undefined;
  const initials = label.trim().split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase() || '?';
  return <span className={`${className} inline-flex shrink-0 items-center justify-center rounded-md bg-white/10 text-[10px] text-slate-200 overflow-hidden`} title={label}>
    {safeSrc && failedSrc !== safeSrc ? <img src={safeSrc} alt={label} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-contain" onError={() => setFailedSrc(safeSrc)} /> : <span aria-label={label}>{initials}</span>}
  </span>;
}
