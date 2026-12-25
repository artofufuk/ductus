import React from "react";

interface IconProps {
  size?: number;
}

export function IconNewFile({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <path d="M3.5 2 H9.5 L12.5 5 V14 H3.5 Z" />
      <path d="M9.5 2 V5 H12.5" />
    </svg>
  );
}

export function IconOpenFolder({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <path d="M2 4 H6.2 L7.6 5.5 H14 V13 H2 Z" />
    </svg>
  );
}

export function IconSave({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <path d="M2.5 2.5 H11.5 L13.5 4.5 V13.5 H2.5 Z" />
      <rect x="5" y="2.5" width="5" height="3.5" />
      <rect x="4.5" y="9" width="7" height="4.5" />
    </svg>
  );
}

export function IconInfo({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <circle cx="8" cy="8" r="5.8" />
      <line x1="8" y1="7.2" x2="8" y2="11.2" strokeLinecap="round" />
      <circle cx="8" cy="4.8" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconTypeTool({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.2 4.2 V3 H12.8 V4.2" />
      <line x1="8" y1="3" x2="8" y2="13" />
      <line x1="5.8" y1="13" x2="10.2" y2="13" />
    </svg>
  );
}

export function IconExport({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.5 V10.2 M5.2 7.5 L8 10.3 L10.8 7.5" />
      <path d="M2.5 11.2 V13.5 H13.5 V11.2" />
    </svg>
  );
}

export function IconSync({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 8 A5 5 0 0 1 4.2 11.2" />
      <path d="M3 8 A5 5 0 0 1 11.8 4.8" />
      <path d="M12.2 2.6 V5.2 H9.6" />
      <path d="M3.8 13.4 V10.8 H6.4" />
    </svg>
  );
}

export function IconKerning({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 10.5 L4.3 3.5 L6.6 10.5 M2.8 8.2 H5.8" />
      <path d="M9.4 3.5 L11.7 10.5 L14 3.5" />
      <path d="M6 13 H10 M6.8 12.1 L5.8 13 L6.8 13.9 M9.2 12.1 L10.2 13 L9.2 13.9" />
    </svg>
  );
}

export function IconPlus({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <line x1="8" y1="3" x2="8" y2="13" />
      <line x1="3" y1="8" x2="13" y2="8" />
    </svg>
  );
}

export function IconSpacing({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      <line x1="2.5" y1="2.5" x2="2.5" y2="13.5" />
      <line x1="13.5" y1="2.5" x2="13.5" y2="13.5" />
      <path d="M5 8 H11 M6.8 6.2 L5 8 L6.8 9.8 M9.2 6.2 L11 8 L9.2 9.8" />
    </svg>
  );
}

export function IconMasters({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="8,2.5 14,5.8 8,9.1 2,5.8" />
      <polyline points="2.2,9.2 8,12.4 13.8,9.2" />
    </svg>
  );
}

export function IconProof({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
      <text x="1" y="12.5" fontSize="10.5" fontWeight="600" fontFamily="-apple-system, sans-serif">Aa</text>
    </svg>
  );
}

export function IconAccents({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.5 1.8 L7.4 3.8" />
      <path d="M4.2 13.5 L8 5.2 L11.8 13.5" />
      <path d="M5.6 10.7 H10.4" />
    </svg>
  );
}

export function IconAlternates({ size = 13 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
      <text x="2.2" y="12.8" fontSize="11.5" fontWeight="600" fontFamily="Georgia, serif">fi</text>
    </svg>
  );
}
