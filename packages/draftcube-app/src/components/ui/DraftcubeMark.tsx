import { useId } from 'react';

export interface DraftcubeMarkProps {
  /** Optional Tailwind / CSS classes applied to the root `<svg>`. */
  className?: string;
}

/**
 * Vector 30-degree isometric Draftcube brand monogram in the editor indigo/violet
 * palette (`#5544D6` → `#7C6CF6` → `#A799FF` → `#D6CFFF`), using React `useId`
 * for collision-free SVG gradient identifiers.
 */
export const DraftcubeMark = ({ className = 'h-5 w-5 shrink-0' }: DraftcubeMarkProps) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <svg viewBox="0 0 128 128" className={className} fill="none" aria-hidden="true">
      <title>Draftcube</title>
      <defs>
        <linearGradient
          id={`${uid}-left`}
          x1="15.50"
          y1="36.00"
          x2="64.00"
          y2="120.00"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#5544D6" />
          <stop offset="55%" stopColor="#6D5CE7" />
          <stop offset="100%" stopColor="#7C6CF6" />
        </linearGradient>
        <linearGradient
          id={`${uid}-top`}
          x1="15.50"
          y1="33.20"
          x2="112.50"
          y2="81.92"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#7C6CF6" />
          <stop offset="30%" stopColor="#B8ADFF" />
          <stop offset="48%" stopColor="#D6CFFF" />
          <stop offset="76%" stopColor="#A799FF" />
          <stop offset="100%" stopColor="#8B7CF8" />
        </linearGradient>
        <linearGradient
          id={`${uid}-bot`}
          x1="64.00"
          y1="120.00"
          x2="102.08"
          y2="86.40"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#6D5CE7" stopOpacity="0.96" />
          <stop offset="45%" stopColor="#8B7CF8" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#A799FF" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={`${uid}-fr`}
          x1="64.00"
          y1="64.00"
          x2="64.00"
          y2="120.00"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#B8ADFF" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#9787FC" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#6D5CE7" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={`${uid}-il`}
          x1="32.08"
          y1="52.80"
          x2="56.16"
          y2="94.24"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#4A3AC4" />
          <stop offset="100%" stopColor="#6655E0" />
        </linearGradient>
        <linearGradient
          id={`${uid}-iu`}
          x1="46.64"
          y1="33.20"
          x2="93.68"
          y2="66.80"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#8E80FA" />
          <stop offset="55%" stopColor="#C4BAFF" />
          <stop offset="100%" stopColor="#A799FF" />
        </linearGradient>
        <linearGradient
          id={`${uid}-is`}
          x1="80.80"
          y1="48.32"
          x2="92.00"
          y2="66.80"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#EDE9FE" stopOpacity="0.38" />
          <stop offset="45%" stopColor="#A799FF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#7C6CF6" stopOpacity="0.18" />
        </linearGradient>
        <linearGradient
          id={`${uid}-ilo`}
          x1="69.60"
          y1="93.12"
          x2="96.48"
          y2="72.96"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#6D5CE7" />
          <stop offset="52%" stopColor="#8E80FA" />
          <stop offset="100%" stopColor="#B8ADFF" />
        </linearGradient>
      </defs>
      <path
        d="M 32.96,57.00 L 32.96,78.56 Q 32.96,81.92 35.87,83.60 L 54.54,94.38 L 54.54,83.46 L 42.42,76.46 L 42.42,62.46 Z"
        fill={`url(#${uid}-il)`}
      />
      <path
        d="M 48.72,80.10 L 54.54,83.46 L 54.54,94.38 L 48.72,91.02 Z"
        fill="#392BA6"
        fillOpacity="0.62"
      />
      <path d="M 42.42,40.62 L 48.24,37.26 L 57.70,42.72 L 51.88,46.08 Z" fill="#4C3CC4" />
      <path
        d="M 48.24,37.26 L 56.97,32.22 A 14.06,14.06 0 0,1 71.03,32.22 L 85.34,40.48 A 19.40,19.40 0 0,1 95.04,57.28 L 95.04,62.04 L 85.58,67.50 L 85.58,57.28 A 9.94,9.94 0 0,0 80.61,48.67 L 66.30,40.41 A 4.61,4.61 0 0,0 61.70,40.41 L 57.70,42.72 Z"
        fill={`url(#${uid}-iu)`}
      />
      <path
        d="M 85.34,40.48 A 19.40,19.40 0 0,1 95.04,57.28 L 95.04,62.04 L 85.58,67.50 L 85.58,57.28 A 9.94,9.94 0 0,0 80.61,48.67 Z"
        fill={`url(#${uid}-is)`}
      />
      <path
        d="M 73.46,83.46 L 95.04,71.00 A 19.40,19.40 0 0,1 85.34,87.52 L 73.46,94.38 Z"
        fill={`url(#${uid}-ilo)`}
      />
      <path
        d="M 73.46,83.46 L 79.76,79.82 L 79.76,90.74 L 73.46,94.38 Z"
        fill="#5342C9"
        fillOpacity="0.58"
      />
      <path
        d="M 15.50,36.00 L 62.30,8.98 A 3.39,3.39 0 0,1 65.70,8.98 L 94.07,25.36 A 36.86,36.86 0 0,1 112.50,57.28 L 112.50,70.72 A 36.86,36.86 0 0,1 94.07,102.64 L 64.00,120.00 L 64.00,64.00 Z M 73.46,58.54 L 34.42,36.00 L 59.88,21.30 A 8.24,8.24 0 0,1 68.12,21.30 L 89.34,33.55 A 27.40,27.40 0 0,1 103.04,57.28 L 103.04,70.72 A 27.40,27.40 0 0,1 89.34,94.45 L 73.46,103.62 Z"
        fill={`url(#${uid}-top)`}
        fillRule="evenodd"
      />
      <path
        d="M 15.50,36.00 L 62.30,8.98 A 3.39,3.39 0 0,1 65.70,8.98 L 94.07,25.36 A 36.86,36.86 0 0,1 112.50,57.28 L 112.50,70.72 A 36.86,36.86 0 0,1 94.07,102.64 L 64.00,120.00 L 64.00,64.00 Z M 73.46,58.54 L 34.42,36.00 L 59.88,21.30 A 8.24,8.24 0 0,1 68.12,21.30 L 89.34,33.55 A 27.40,27.40 0 0,1 103.04,57.28 L 103.04,70.72 A 27.40,27.40 0 0,1 89.34,94.45 L 73.46,103.62 Z"
        fill={`url(#${uid}-bot)`}
        fillRule="evenodd"
      />
      <path
        d="M 64.00,64.00 L 73.46,58.54 L 73.46,103.62 L 64.00,120.00 Z"
        fill={`url(#${uid}-fr)`}
      />
      <path
        d="M 15.50,36.00 L 64.00,64.00 L 64.00,120.00 L 19.87,94.52 Q 15.50,92.00 15.50,86.96 Z M 24.96,52.38 L 24.96,84.30 Q 24.96,86.54 26.90,87.66 L 54.54,103.62 L 54.54,69.46 Z"
        fill={`url(#${uid}-left)`}
        fillRule="evenodd"
      />
    </svg>
  );
};
