export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="10" fill="#E6C08A" />
      <path d="M8 14h24M8 20h24M8 26h24M14 8v24M20 8v24M26 8v24" stroke="#7A5428" stroke-width="1.2" />
      <circle cx="14" cy="20" r="5" fill="#1C1B19" />
      <circle cx="26" cy="20" r="5" fill="#FFFFFF" stroke="#1C1B19" stroke-width="1.2" />
    </svg>
  );
}
