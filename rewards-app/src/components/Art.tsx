import { useId } from 'react';

/* Drawn artwork (SVG): the Puriflow dispenser bottle, crisp at any size and in both themes. The Christmas pieces
   (the hat, the bow, pine, baubles) are the approved pack's pictures, laid over as decoration only. */

export function DispenserBottle({ label = true, className = '', width = 120 }: { label?: boolean; className?: string; width?: number }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <svg className={`dbottle ${className}`} viewBox="0 0 120 190" width={width} role="img" aria-label="Puriflow water bottle">
      <defs>
        <linearGradient id={`g${id}`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#5fc8f5" />
          <stop offset=".45" stopColor="#bfeaff" />
          <stop offset=".6" stopColor="#7fd3f7" />
          <stop offset="1" stopColor="#1e8fd0" />
        </linearGradient>
        <linearGradient id={`w${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#4cc2f2" stopOpacity=".55" />
          <stop offset="1" stopColor="#0b6fb5" stopOpacity=".85" />
        </linearGradient>
      </defs>
      {/* cap and neck */}
      <rect x="44" y="2" width="32" height="16" rx="4" fill="#1667b4" />
      <rect x="47" y="16" width="26" height="12" rx="3" fill={`url(#g${id})`} opacity=".9" />
      {/* body, with its ribs */}
      <path d="M47 28c-4 6-16 9-24 16-8 7-11 15-11 26v94c0 12 8 20 20 20h56c12 0 20-8 20-20V70c0-11-3-19-11-26-8-7-20-10-24-16Z" fill={`url(#g${id})`} stroke="#ffffff" strokeOpacity=".7" strokeWidth="1.5" />
      <path d="M16 118h88v46c0 10-7 16-16 16H32c-9 0-16-6-16-16Z" fill={`url(#w${id})`} />
      {[78, 104, 150].map((y) => <path key={y} d={`M14 ${y}c28 6 64 6 92 0`} fill="none" stroke="#ffffff" strokeOpacity=".55" strokeWidth="2" />)}
      <rect x="22" y="56" width="7" height="104" rx="3.5" fill="#fff" opacity=".45" />
      {label && (
        <g>
          <rect x="24" y="112" width="72" height="30" rx="7" fill="#ffffff" opacity=".92" />
          <text x="60" y="128" textAnchor="middle" fontSize="13" fontWeight="800" fill="#0a3a6b" fontFamily="Inter, system-ui, sans-serif">Puriflow</text>
          <text x="60" y="138" textAnchor="middle" fontSize="6.5" fontWeight="600" fill="#1d7fc0" fontFamily="Inter, system-ui, sans-serif">Purified Water</text>
        </g>
      )}
    </svg>
  );
}

/* Quick Refill's sign (the owner, 12 November: the drop replaced): a refill bottle drawn as an outline, the same weight
   and style as the other menu icons, in the colour of the text around it. */
export function BottleIcon({ size = 24, className, strokeWidth = 2 }: { size?: number; className?: string; strokeWidth?: number }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="9.5" y="2" width="5" height="2.6" rx="0.8" />
      <path d="M10.5 4.6v1.1c0 .8-.6 1.4-1.4 1.8C7 8.5 6 9.7 6 11.6V19a2.5 2.5 0 0 0 2.5 2.5h7A2.5 2.5 0 0 0 18 19v-7.4c0-1.9-1-3.1-3.1-4.1-.8-.4-1.4-1-1.4-1.8V4.6" />
      <path d="M6 14h12" />
      <path d="M6 17.5h12" />
    </svg>
  );
}
