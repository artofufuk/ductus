import React from "react";

interface IconProps {
  size?: number;
}

export function IconGlyphs({ size = 15 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <rect x="2" y="2" width="5" height="5" rx="0.8" />
      <rect x="9" y="2" width="5" height="5" rx="0.8" />
      <rect x="2" y="9" width="5" height="5" rx="0.8" />
      <rect x="9" y="9" width="5" height="5" rx="0.8" />
    </svg>
  );
}

export function IconBezier({ size = 15 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <path d="M3 13 C 3 6, 13 6, 13 13" />
      <line x1="3" y1="6" x2="13" y2="6" strokeDasharray="2 1.5" />
      <rect x="1.8" y="11.8" width="2.4" height="2.4" fill="currentColor" />
      <rect x="11.8" y="11.8" width="2.4" height="2.4" fill="currentColor" />
      <circle cx="8" cy="6" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function IconKerning({ size = 15 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <path d="M2 11 L4.5 3.5 L7 11 M2.8 8.5 H6.2" />
      <path d="M9 3.5 L11.5 11 L14 3.5" />
      <path d="M6.5 13.5 H9.5 M7.3 12.5 L6.2 13.5 L7.3 14.5 M8.7 12.5 L9.8 13.5 L8.7 14.5" />
    </svg>
  );
}

export function IconMasters({ size = 15 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <line x1="2" y1="4.5" x2="14" y2="4.5" />
      <circle cx="5.5" cy="4.5" r="1.8" fill="var(--ai-bg-well)" />
      <line x1="2" y1="11.5" x2="14" y2="11.5" />
      <circle cx="10.5" cy="11.5" r="1.8" fill="var(--ai-bg-well)" />
    </svg>
  );
}

export function IconOpenType({ size = 15 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <path d="M5.5 4 L2.5 8 L5.5 12" />
      <path d="M10.5 4 L13.5 8 L10.5 12" />
      <line x1="9" y1="3" x2="7" y2="13" />
    </svg>
  );
}

export function IconExport({ size = 15 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <path d="M8 2.5 V10.5 M5 7.5 L8 10.5 L11 7.5" />
      <path d="M2.5 11.5 V13.5 H13.5 V11.5" />
    </svg>
  );
}
