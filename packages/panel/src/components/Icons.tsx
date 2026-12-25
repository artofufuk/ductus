import React from "react";

interface IconProps {
  size?: number;
}

export function IconNewFile({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 2 H9.5 L12.5 5 V14 H3.5 Z" />
      <path d="M9.5 2 V5 H12.5" />
    </svg>
  );
}

export function IconOpenFolder({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 4 H6.2 L7.6 5.5 H14 V13 H2 Z" />
    </svg>
  );
}

export function IconSave({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 2.5 H11.5 L13.5 4.5 V13.5 H2.5 Z" />
      <rect x="5" y="2.5" width="5" height="3.5" />
      <rect x="4.5" y="9" width="7" height="4.5" />
    </svg>
  );
}

export function IconPlus({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <line x1="8" y1="3" x2="8" y2="13" />
      <line x1="3" y1="8" x2="13" y2="8" />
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

export function IconTypeTool({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.2 4.4 V3 H12.8 V4.4" />
      <line x1="8" y1="3" x2="8" y2="13" />
      <line x1="5.8" y1="13" x2="10.2" y2="13" />
    </svg>
  );
}

export function IconStageType({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.6 4.2 V3 H9.6 V4.2" />
      <line x1="6.1" y1="3" x2="6.1" y2="11.2" />
      <line x1="4.4" y1="11.2" x2="7.8" y2="11.2" />
      <line x1="12.2" y1="3.5" x2="12.2" y2="12.5" />
      <line x1="10.8" y1="3.5" x2="13.6" y2="3.5" />
      <line x1="10.8" y1="12.5" x2="13.6" y2="12.5" />
    </svg>
  );
}

export function IconSpacing({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <line x1="2.5" y1="2.8" x2="2.5" y2="13.2" />
      <line x1="13.5" y1="2.8" x2="13.5" y2="13.2" />
      <path d="M5 8 H11 M6.8 6.2 L5 8 L6.8 9.8 M9.2 6.2 L11 8 L9.2 9.8" />
    </svg>
  );
}

export function IconKerning({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 10.2 L4.3 3.4 L6.6 10.2 M2.8 8 H5.8" />
      <path d="M9.4 3.4 L11.7 10.2 L14 3.4" />
      <path d="M5.8 13 H10.2 M6.9 11.9 L5.8 13 L6.9 14.1 M9.1 11.9 L10.2 13 L9.1 14.1" />
    </svg>
  );
}

export function IconKernStage({ size = 14, active = false }: IconProps & { active?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2.5" width="12" height="11" rx="1.2" />
      {active ? (
        <rect x="2" y="9.2" width="12" height="4.3" rx="0.5" fill="currentColor" stroke="none" />
      ) : (
        <line x1="2" y1="9.2" x2="14" y2="9.2" />
      )}
    </svg>
  );
}

export function IconDiagnostics({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.4 L14 13 H2 Z" />
      <line x1="8" y1="6.4" x2="8" y2="9.6" />
      <circle cx="8" cy="11.4" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconProof({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      {/* Vector 'A' */}
      <path d="M2.2 12.2 L4.8 4.2 L7.4 12.2 M3.1 9.6 H6.5" />
      {/* Vector 'a' */}
      <path d="M9.7 7.6 C10.3 6.8 11.4 6.6 12.2 6.9 C13 7.2 13.3 7.9 13.3 8.8 V12.2" />
      <path d="M13.3 9.4 H10.8 C9.8 9.4 9.2 10 9.2 10.8 C9.2 11.6 9.8 12.2 10.8 12.2 C11.9 12.2 12.7 11.6 13.3 10.8" />
    </svg>
  );
}

export function IconAccents({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.6 2 L7.4 4" />
      <path d="M4.2 13.2 L8 5.4 L11.8 13.2" />
      <path d="M5.6 10.6 H10.4" />
    </svg>
  );
}

export function IconAlternates({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      {/* Pure vector 'fi' ligature arch */}
      <path d="M5.4 13 V5.2 C5.4 3.5 6.6 2.6 8.2 2.6 C9.7 2.6 10.8 3.6 10.8 5.2 V13" />
      <line x1="3.4" y1="7.2" x2="7.6" y2="7.2" />
      <line x1="9.2" y1="13" x2="12.4" y2="13" />
    </svg>
  );
}

export function IconMasters({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="8,2.5 13.8,5.8 8,9.1 2.2,5.8" />
      <polyline points="2.2,9.3 8,12.5 13.8,9.3" />
    </svg>
  );
}

export function IconInfo({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="5.6" />
      <line x1="8" y1="7.3" x2="8" y2="11.1" />
      <circle cx="8" cy="4.9" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconOpenType({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="5.2" cy="8" rx="3" ry="4.4" />
      <path d="M9.6 3.8 H14.2 M11.9 3.8 V12.2" />
    </svg>
  );
}

export function IconUnicode({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.6 3.5 V9.2 C2.6 11.1 3.9 12.4 5.7 12.4 C7.5 12.4 8.8 11.1 8.8 9.2 V3.5" />
      <line x1="12.2" y1="5.6" x2="12.2" y2="10.4" />
      <line x1="9.8" y1="8" x2="14.6" y2="8" />
    </svg>
  );
}

export function IconMetrics({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <line x1="2.4" y1="3" x2="2.4" y2="13" />
      <line x1="8" y1="4.8" x2="8" y2="11.2" />
      <line x1="13.6" y1="3" x2="13.6" y2="13" />
      <path d="M4.2 8 H6.2 M9.8 8 H11.8" />
    </svg>
  );
}

export function IconOutline({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12.5 C3 6.5 6.5 3.5 12.5 3.5" />
      <rect x="1.8" y="11.3" width="2.4" height="2.4" fill="currentColor" stroke="none" />
      <rect x="11.3" y="2.3" width="2.4" height="2.4" fill="currentColor" stroke="none" />
      <circle cx="5.2" cy="4.8" r="1.1" />
      <line x1="6.3" y1="4.8" x2="11.3" y2="3.5" strokeWidth="1" />
    </svg>
  );
}

export function IconAnchors({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <circle cx="8" cy="8" r="2.6" />
      <line x1="8" y1="2.2" x2="8" y2="5.4" />
      <line x1="8" y1="10.6" x2="8" y2="13.8" />
      <line x1="2.2" y1="8" x2="5.4" y2="8" />
      <line x1="10.6" y1="8" x2="13.8" y2="8" />
    </svg>
  );
}

export function IconExport({ size = 14 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2.6 V10.2 M5.2 7.5 L8 10.3 L10.8 7.5" />
      <path d="M2.6 11.2 V13.4 H13.4 V11.2" />
    </svg>
  );
}
