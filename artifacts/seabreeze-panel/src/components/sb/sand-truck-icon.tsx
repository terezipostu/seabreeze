/** A loaded tipper truck, using the surrounding panel's icon color. */
export function SandTruckIcon({ size = 24, strokeWidth = 1.7, className }: { size?: number; strokeWidth?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 8 5.5 5 8 6.5 10.5 3.5 13 6 15 8Z" fill="currentColor" fillOpacity=".25" />
      <path d="M2 8h13l-2.5 7H5Z" />
      <path d="M15 10h4l3 4v4h-3m-4 0H9m-4 0H2v-3h3m10-5v8" />
      <path d="M17 11.5h1.5l1.5 2.5h-3Z" />
      <circle cx="7" cy="18" r="2" fill="none" />
      <circle cx="17" cy="18" r="2" fill="none" />
    </svg>
  );
}
