export function MixIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M2.5 6.5c8.5 0 10.5 11 19 11" />
      <path d="M2.5 17.5c8.500 0 10.5-11 19-11" opacity="0.55" />
      <path d="M12 2.6v.01M12 21.4v.01" strokeWidth="2.6" />
    </svg>
  );
}
