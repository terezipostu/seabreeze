import { useId } from "react";

type IconProps = { size?: number; strokeWidth?: number; className?: string };

/** A4: a mound of fill material. */
export function EarthPileIcon({ size = 24, strokeWidth = 1.7, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M2 18.5 6 13 8 14 12.7 5.5 16.5 11 18.5 10.5 22 18.5Z" fill="currentColor" fillOpacity=".12" />
      <path d="M2 20.5h20M8.5 16.8l2.2-3.4m4 2.5 1.6-2" />
      <g fill="currentColor" stroke="none">
        <circle cx="6" cy="16.5" r=".65" />
        <circle cx="12.8" cy="11.5" r=".65" />
        <circle cx="18.5" cy="16.8" r=".65" />
        <circle cx="13" cy="18" r=".65" />
      </g>
    </svg>
  );
}

// B2-2: the exact approved two-truck composition cropped to the vehicles,
// without the option heading, model-name captions or capacity labels.
// A small embedded WebP avoids external image requests.
const FLEET_IMAGE = "data:image/webp;base64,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";

/** Preserve the B2-2 truck silhouettes and remap their original colors to the
 * dashboard's blue-gray palette; white stays white and no caption is added.
 */
export function HaulingFleetIcon({ size = 24, className }: IconProps) {
  const filterId = useId();
  const width = size * 96 / 51;
  return (
    <svg width={width} height={size} viewBox="0 0 96 51" className={className} aria-hidden="true" focusable="false" style={{ width, height: size, maxWidth: "none", mixBlendMode: "multiply" }}>
      <defs>
        <filter id={filterId} colorInterpolationFilters="sRGB" x="0%" y="0%" width="100%" height="100%">
          <feColorMatrix type="saturate" values="0" />
          <feComponentTransfer>
            <feFuncR type="linear" slope="0.82" intercept="0.18" />
            <feFuncG type="linear" slope="0.70" intercept="0.30" />
            <feFuncB type="linear" slope="0.56" intercept="0.44" />
          </feComponentTransfer>
        </filter>
      </defs>
      <image href={FLEET_IMAGE} x="0" y="0" width="96" height="51" preserveAspectRatio="xMidYMid meet" filter={`url(#${filterId})`} />
    </svg>
  );
}
