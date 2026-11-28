import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { VideoPausedContext } from '@/lib/video';

export const C = {
  navy: '#0B1F3A',
  blue: '#1E6FD9',
  bg: '#F3F7FC',
  amber: '#F2A93B',
  ink2: '#4A5D78',
};
export const B = import.meta.env.BASE_URL;
export const shot = (n: string) => `${B}shots/${n}.jpg`;

/** Scene-local clock in seconds; freezes while paused. */
export function useT() {
  const paused = useContext(VideoPausedContext);
  const [t, setT] = useState(0);
  const acc = useRef(0);
  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const start = performance.now() - acc.current * 1000;
    const loop = () => {
      acc.current = (performance.now() - start) / 1000;
      setT(acc.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [paused]);
  return t;
}

/** Index of the last beat time passed. */
export const beat = (t: number, times: number[]) => times.filter((x) => t >= x).length - 1;

export const ease = [0.22, 1, 0.36, 1] as const;
export const whip = [0.7, 0, 0.2, 1] as const;

/** Screenshot in a floating screen; camera focus (fx,fy in 0..1) and zoom. */
export function Screen({
  src, fx = 0.5, fy = 0.5, zoom = 1, w = 74, blur = false, style, children, tilt = 0,
}: {
  src: string; fx?: number; fy?: number; zoom?: number; w?: number; blur?: boolean;
  style?: CSSProperties; children?: ReactNode; tilt?: number;
}) {
  const h = w * (1908 / 3200);
  return (
    <div
      style={{
        position: 'absolute', left: '50%', top: '50%', width: `${w}vw`, height: `${h}vw`,
        marginLeft: `${-w / 2}vw`, marginTop: `${-h / 2}vw`, perspective: '1600px', ...style,
      }}
    >
      <motion.div
        animate={{
          scale: zoom,
          x: `${(0.5 - fx) * w * zoom}vw`,
          y: `${(0.5 - fy) * h * zoom}vw`,
          rotateX: tilt,
          filter: blur ? ['blur(0px)', 'blur(10px)', 'blur(0px)'] : 'blur(0px)',
        }}
        initial={false}
        transition={{ duration: blur ? 0.55 : 1.1, ease: blur ? whip : ease }}
        style={{
          width: '100%', height: '100%', borderRadius: '0.9vw', overflow: 'hidden', position: 'relative',
          boxShadow: '0 3vw 6vw -2vw rgba(11,31,58,.35), 0 0 0 1px rgba(11,31,58,.08)', background: '#fff',
        }}
      >
        <img src={src} style={{ width: '100%', height: '100%', display: 'block' }} />
        {children}
      </motion.div>
    </div>
  );
}

/** Masked line reveal. */
export function Line({ show, children, style, delay = 0, from = 1 }: {
  show: boolean; children: ReactNode; style?: CSSProperties; delay?: number; from?: number;
}) {
  return (
    <div style={{ overflow: 'hidden', paddingBottom: '0.15em', ...style }}>
      <motion.div
        initial={{ y: `${110 * from}%` }}
        animate={{ y: show ? '0%' : `${110 * from}%` }}
        transition={{ duration: 0.6, ease, delay }}
      >
        {children}
      </motion.div>
    </div>
  );
}

export const display: CSSProperties = { fontFamily: 'var(--font-display)', fontWeight: 700, letterSpacing: '-0.035em', lineHeight: 0.95, color: C.navy };
export const eyebrow: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: '1.15vw', letterSpacing: '0.2em', textTransform: 'uppercase', color: C.blue, fontWeight: 600 };

export function SceneBox({ children, bg = C.bg }: { children: ReactNode; bg?: string }) {
  return (
    <motion.div
      className="absolute inset-0 overflow-hidden"
      style={{ background: bg }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
    >
      {children}
    </motion.div>
  );
}
