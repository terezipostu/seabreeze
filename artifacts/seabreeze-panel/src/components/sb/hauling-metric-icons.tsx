import { useId } from "react";

type IconProps = { size?: number; strokeWidth?: number; className?: string };

/** A4: a mound of fill material. */
export function EarthPileIcon({ size = 24, strokeWidth = 1.7, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 21.35" preserveAspectRatio="xMidYMax meet" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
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

// Single Shacman-style dump truck actively unloading fill material.
// Pre-tinted blue-gray WebP matches the B2-2 fleet icon, without a network request.
const DUMPING_TRUCK_IMAGE = "data:image/webp;base64,UklGRpgFAABXRUJQVlA4IIwFAACwGACdASpwADcAPpU+l0elo6IhLtYtULASiWMAxgIBXXYs9iOfmZqLi/C7tD2cnwzsz8u99rqXq1xq/kq+vl6rOXFuuJ181ME5S4UQMFy0JhM5mRgpZeBli6WVdHA0UOlIIjq7Bebo4I8OoxM9rVqyg0qqqpVsY5ZXrH75pfgODWGeEFk1Hju15FTrywN7XSZ5lRIfgAPkRIIoNyI1bS4gz/4n6HDc9HA3siPmPfIu0jQv3fWE9cz9zkEriVTGgs0TLQH++q6n4/IOtCDbYAD+/cCAvoko1R7GriZucShGF0E/FKhGkBjHEm/Ea9J3ewI4ZV/HgAGvsotuLxUoqIWveor9a6WHwOVHxgt3k64bAOyE9LQB5b4VJAL4CDVys/3HcKll77CjIjbyOPEM548HaWHU1jSOxU5XQ9zwMsVSt+IcAJOq+k+RNFn5nRlfx59lQZoAK/eowNUM9E7ppsDUwh+Bi/6wtfaVwkhdmQr2xKO/AuatKSHNleKyZMhIFdnvjqBbyLQj5XQDRXHy3zM0O7Net8hU+BVBjeYa3V6FXZKCaQdOOOH+P7nR/FljrlGQRAq3qNzGFj46jjFMrVku6XPjNR6x8GcV3tnyXyVN1bJP8ogRJTPHpHb3xwTwpvZa/t4+9+AWIHgGQ07dnX4tRcnqVgAFYym9htcycUCkJTM3GGqsDvRyATXGQxsZERjIuwyEH4oieauLS6xkpI0UmxC72w8bl9qXx+YXMSxGODSWSLOAR0vL2VvbwzYLHXMT8Z30sgvqG+RH4PVhDl+mtTwa+4K3liYC4TKUnL1vAk7yc4b5Bovk33pME2aXyoY+gdmj82Ujklu1ijHkxN5wAdla/IrGtwtlaRixe09JHBb5Z1NtczTiMmIuEJwMUecshNBTe5sHAM2qH34BKX7Iood/t1cIQhwIx/HGwc6N/WLEI0frIOdESQFS+Wq0Tztb3vy7uzZD7c6zYDXUAYaaYbvYLVY6h95HwkX7JGroNh9Q/QnR2ZomuucD0tj6NEcsd9IvZO5gnNthGkk1rX9tuWFze2SAomgT6XCDthJH5Nvv3udsAsJt/3NyhagVDl7BOvt9YF5ZT9mg5Y0TKUI6xallP7GGfXTrMaRh+thmQQzhrq1wq5up+GaAbke6pYqsmULpFjxQ8tQa7ndp2MeB/L01WgxtpbfK4F1UrPkDaxUr7c7fKD6CSaW+dufUdSD5OyqiXcGKWbWbIFbcl3ab6to/Iz31dcRihqPucmLXYEiYu+qI/vbL/gJLtBLkqspR0NaYue052u+RmvQnn6/AHV+0jLaO21+2NIrEqsEE6rReZ8kcoFOXsJAw18/lB/60yjYYNu0hUZoEbo71MYALmZfww58ZrbpsDQJYxDi5wyCIoqmfic+Df5pkgqpWzysU5VO2Pg/ZwBrmbyXvQO7Slzu29FtSLSl6qWFGF1rf7PmFkuBW8z6MlJRGcE+23Qkjvs0B1xnUYrk1Fosfnk8dT1W+ykv5Dy0XkE4OpQpeCGNzsu3uNb0MB87OfXFw+fdVM68oRTemojFPyTtDvwrzk0IgL3kPo6jyTUXALLm9gg682rxXSW9l/lkeyY+Qs65bpzIkswAClH4CvTwk/CyEwgjiiGt4jF1Mpm1JxOMRxhE7/777rsGA/BvweIwN03MlJjPiLYR3BTBAfMcoSgcYIfidnqHgflnm5Rg99bIT1fcRcmOBaRfovrIQ5kIpeGEhBoaQAWEpjdLpKd7Y8rzXAuYXghzn+1XICjxQTkAL10Q/ZIPFYL4kUq32fs2A12xdlpepruhhyqsc+2DN4t9jvY7CeqjZUiB0fzGGAlwl5UTi8znyYWI3FcfhRMljlXs+S9FP2eufHivXgYHY8y/vQpgbpYAEe8tngAAA";

export function DumpingTruckIcon({ size = 24, className }: IconProps) {
  const width = size * 112 / 55;
  return (
    <img src={DUMPING_TRUCK_IMAGE} alt="" aria-hidden="true" draggable={false} width={width} height={size} className={className} style={{ width, height: size, objectFit: "contain", maxWidth: "none", mixBlendMode: "multiply" }} />
  );
}

// Barrier-free operator checkpoint, with a loaded truck being registered.
// Blue-gray palette and the same display height as the other metrics.
const CHECKPOINT_IMAGE = "data:image/webp;base64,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";

export function CheckpointIcon({ size = 24, className }: IconProps) {
  const width = size * 112 / 67;
  return (
    <img src={CHECKPOINT_IMAGE} alt="" aria-hidden="true" draggable={false} width={width} height={size} className={className} style={{ width, height: size, objectFit: "contain", maxWidth: "none", mixBlendMode: "multiply" }} />
  );
}

// Approved F: a fill-material pile enclosed by a cubic measurement guide.
// The image has no fixed numeric quantity; the dashboard value remains dynamic.
const VOLUME_MEASUREMENT_IMAGE = "data:image/webp;base64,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";

export function VolumeMeasurementIcon({ size = 24, className }: IconProps) {
  const width = size * 104 / 82;
  return (
    <img src={VOLUME_MEASUREMENT_IMAGE} alt="" aria-hidden="true" draggable={false} width={width} height={size} className={className} style={{ width, height: size, objectFit: "contain", maxWidth: "none", mixBlendMode: "multiply" }} />
  );
}
