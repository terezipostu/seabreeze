import { motion } from 'framer-motion';
import { B, C, Line, SceneBox, Screen, beat, display, ease, eyebrow, shot, useT } from './kit';

const grid = {
  backgroundImage: `linear-gradient(rgba(30,111,217,.07) 1px, transparent 1px), linear-gradient(90deg, rgba(30,111,217,.07) 1px, transparent 1px)`,
  backgroundSize: '4vw 4vw',
};

/* 1 — Problem: 1C + Excel fuse into one panel */
export function S1() {
  const t = useT();
  const fused = t > 2.6;
  return (
    <SceneBox>
      <motion.div className="absolute inset-0" style={grid} animate={{ scale: fused ? 1.08 : 1 }} transition={{ duration: 3 }} />
      <div className="absolute" style={{ left: '6vw', top: '7vh', ...eyebrow, opacity: t > 0.2 ? 1 : 0 }}>
        Dolğu, Daşınma və Tərəzi Nəzarəti
      </div>
      {[
        { k: '1C', sub: 'Tərəzidən keçən maşınlar', x: -24, solid: true, at: 0.3 },
        { k: 'Excel', sub: 'Tərəzisiz maşınlar', x: 24, solid: false, at: 0.8 },
      ].map((o) => (
        <motion.div
          key={o.k}
          className="absolute"
          style={{ left: '50%', top: '50%' }}
          initial={{ x: `${o.x * 0.6}vw`, y: '-50%', scale: 0.6, opacity: 0 }}
          animate={{
            x: fused ? '0vw' : t > o.at ? `${o.x}vw` : `${o.x * 0.6}vw`,
            scale: fused ? 0.2 : t > o.at ? 1 : 0.6,
            opacity: fused ? 0 : t > o.at ? 1 : 0,
          }}
          transition={fused ? { duration: 0.3, ease: [0.7, 0, 1, 1] } : { type: 'spring', stiffness: 260, damping: 20 }}
        >
          <div style={{ transform: 'translateX(-50%)', textAlign: 'center' }}>
            <div
              style={{
                ...display, fontSize: '11vw', padding: '1vw 3vw', borderRadius: '1.2vw',
                background: o.solid ? C.navy : 'transparent', color: o.solid ? C.bg : C.navy,
                border: o.solid ? 'none' : `0.35vw solid ${C.navy}`,
              }}
            >
              {o.k}
            </div>
            <div style={{ marginTop: '1.4vw', fontSize: '1.7vw', color: C.ink2, fontWeight: 500 }}>{o.sub}</div>
          </div>
        </motion.div>
      ))}
      <motion.div
        className="absolute"
        style={{ left: '50%', top: '50%', ...display, fontSize: '3vw', color: C.ink2, x: '-50%', y: '-50%' }}
        animate={{ opacity: t > 1.5 && !fused ? 1 : 0, scale: t > 1.5 ? 1 : 0.5 }}
      >
        +
      </motion.div>
      <motion.div
        className="absolute flex items-center justify-center"
        style={{ left: '50%', top: '50%', width: '74vw', height: '30vw', marginLeft: '-37vw', marginTop: '-15vw', background: C.blue, borderRadius: '1vw', transformOrigin: 'center' }}
        initial={{ scaleX: 0, scaleY: 0.1 }}
        animate={{
          scaleX: fused ? 1 : 0,
          scaleY: t > 4.6 ? 1.47 : fused ? 1 : 0.1,
        }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      >
        <motion.div style={{ ...display, color: C.bg, fontSize: '13vw' }} animate={{ opacity: fused && t < 4.6 ? 1 : 0, scale: fused ? 1 : 1.4 }} transition={{ duration: 0.3 }}>
          Bir panel.
        </motion.div>
      </motion.div>
      <motion.div
        className="absolute text-center w-full"
        style={{ bottom: '9vh', fontSize: '1.9vw', color: C.navy, fontWeight: 500 }}
        animate={{ opacity: t > 3.3 && t < 4.6 ? 1 : 0, y: t > 3.3 ? 0 : 20 }}
      >
        Bütün reyslər, bütün çəkilər — bir yerdə.
      </motion.div>
    </SceneBox>
  );
}

/* 2 — Login and department window */
export function S2() {
  const t = useT();
  const b = beat(t, [0, 1.4, 2.4, 4.7]);
  const src = b === 0 ? shot('00-giris') : shot('01-sobe-secimi');
  const cam = [
    { fx: 0.5, fy: 0.5, zoom: 1 },
    { fx: 0.5, fy: 0.5, zoom: 1.05 },
    { fx: 0.44, fy: 0.55, zoom: 2.3 },
    { fx: 0.447, fy: 0.53, zoom: 4.2 },
  ][b];
  return (
    <SceneBox>
      <div className="absolute inset-0" style={grid} />
      <Screen src={src} {...cam} w={74} style={{ top: '46%' }}>
        {/* amber ring around Tərəzi tile (image coords ~ 0.405-0.492 x, 0.47-0.585 y) */}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
          <motion.rect
            x="40.4" y="47" width="8.9" height="11.6" rx="0.8" fill="none" stroke={C.amber} strokeWidth="0.35"
            initial={{ pathLength: 0 }} animate={{ pathLength: b >= 2 && t > 2.9 ? 1 : 0 }} transition={{ duration: 0.7, ease }}
          />
        </svg>
      </Screen>
      <div className="absolute" style={{ left: '5vw', bottom: '7vh', background: C.bg, padding: '1.6vw 2.2vw', borderRadius: '1vw', boxShadow: '0 1vw 3vw -1vw rgba(11,31,58,.25)' }}>
        <div style={eyebrow}>{b === 0 ? 'Giriş' : 'Şöbəni seçin'}</div>
        <Line show={t > 0.3} style={{ marginTop: '0.6vw' }}>
          <div style={{ ...display, fontSize: '3.6vw' }}>Bir giriş — bütün şöbələr</div>
        </Line>
        <Line show={t > 2.6}>
          <div style={{ fontSize: '1.8vw', color: C.ink2, fontWeight: 500, marginTop: '0.4vw' }}>
            Daşınma · <b style={{ color: C.blue }}>Tərəzi</b> · Nəqliyyat · və gələcək şöbələr
          </div>
        </Line>
      </div>
    </SceneBox>
  );
}

/* 3 — Dashboard overview */
export function S3() {
  const t = useT();
  const b = beat(t, [0, 1.6, 3.9]);
  const cam = [
    { fx: 0.5, fy: 0.5, zoom: 1, tilt: 8 },
    { fx: 0.58, fy: 0.21, zoom: 1.85, tilt: 0 },
    { fx: 0.43, fy: 0.5, zoom: 1.75, tilt: 0 },
  ][b];
  const cap = ['Əməliyyatlara ümumi baxış', 'Bugünkü giriş, çıxış, tonnaj', 'Son 7 günün dinamikası'][b];
  return (
    <SceneBox bg={C.navy}>
      <motion.div className="absolute inset-0" style={{ ...grid, opacity: 0.5 }} animate={{ x: `${(0.5 - cam.fx) * 6}vw` }} transition={{ duration: 0.6 }} />
      <Screen src={shot('02-panel-umumi-baxis')} {...cam} blur={b > 0} w={80} style={{ top: '54%' }} />
      <div className="absolute" style={{ left: '5vw', top: '5vh', right: '5vw' }}>
        <div style={{ ...eyebrow, color: C.amber }}>Panel · real vaxtda</div>
        <motion.div key={b} style={{ ...display, color: C.bg, fontSize: '3.4vw', marginTop: '0.6vw' }} initial={{ opacity: 0, y: '0.6em' }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease }}>
          {cap}
        </motion.div>
      </div>
      <motion.div
        className="absolute"
        style={{ right: '5vw', bottom: '6vh', background: C.amber, color: C.navy, padding: '0.9vw 1.6vw', borderRadius: '0.6vw', fontSize: '1.6vw', fontWeight: 600 }}
        animate={{ opacity: t > 2.3 && t < 3.8 ? 1 : 0, scale: t > 2.3 ? 1 : 0.8 }}
      >
        Canlı · hər 30 saniyədə yenilənir
      </motion.div>
      <motion.div
        className="absolute"
        style={{ right: '5vw', bottom: '6vh', background: C.bg, color: C.navy, padding: '0.9vw 1.6vw', borderRadius: '0.6vw', fontSize: '1.6vw', fontWeight: 600 }}
        animate={{ opacity: t > 4.6 ? 1 : 0, scale: t > 4.6 ? 1 : 0.8 }}
      >
        Giriş və tonnaj — gün-gün
      </motion.div>
    </SceneBox>
  );
}

function Count({ to, t, at }: { to: number; t: number; at: number }) {
  const p = Math.max(0, Math.min(1, (t - at) / 0.9));
  const v = Math.round(to * (1 - Math.pow(1 - p, 3)));
  return <>{v.toLocaleString('ru-RU').replace(/,/g, ' ')}</>;
}

/* 4 — Weighing: values come from the scale */
export function S4() {
  const t = useT();
  const b = beat(t, [0, 1.2]);
  const rows = [
    { k: 'Brutto', v: 42380, at: 1.6 },
    { k: 'Tara', v: 15120, at: 2.9 },
    { k: 'Netto', v: 27260, at: 4.2 },
  ];
  return (
    <SceneBox>
      <div className="absolute inset-0" style={grid} />
      <motion.div className="absolute" style={{ right: 0, top: 0, bottom: 0, width: '62vw' }} initial={{ x: '8vw' }} animate={{ x: 0 }} transition={{ duration: 1.2, ease }}>
        <Screen src={shot('04-yeni-qeyd-terezi')} w={b === 0 ? 58 : 58} fx={b === 0 ? 0.5 : 0.88} fy={b === 0 ? 0.5 : 0.48} zoom={b === 0 ? 1 : 2.1} />
      </motion.div>
      <div className="absolute flex flex-col justify-center" style={{ left: 0, top: 0, bottom: 0, width: '42vw', background: C.navy, padding: '0 4.5vw' }}>
        <div style={{ ...eyebrow, color: C.amber }}>Yeni qeyd · Tərəzi çəkisi</div>
        <Line show={t > 0.2} style={{ marginTop: '1vw' }}>
          <div style={{ ...display, color: C.bg, fontSize: '3.6vw' }}>Çəki tərəzidən oxunur.</div>
        </Line>
        <Line show={t > 0.6}>
          <div style={{ ...display, color: '#8FB4E6', fontSize: '3.6vw' }}>Əl ilə yazılmır.</div>
        </Line>
        <div style={{ marginTop: '2.6vw' }}>
          {rows.map((r, i) => (
            <motion.div
              key={r.k}
              className="flex items-baseline justify-between"
              style={{ borderTop: '1px solid rgba(243,247,252,.18)', padding: '0.9vw 0' }}
              initial={{ opacity: 0, x: -30 }}
              animate={{ opacity: t > r.at - 0.2 ? 1 : 0, x: t > r.at - 0.2 ? 0 : -30 }}
              transition={{ duration: 0.4, ease }}
            >
              <span style={{ fontSize: '1.6vw', color: i === 2 ? C.amber : '#B9C8DD', fontWeight: 600 }}>{r.k}{i === 2 ? ' = Brutto − Tara' : ''}</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: i === 2 ? '4.6vw' : '3.2vw', fontWeight: 700, color: i === 2 ? C.amber : C.bg }}>
                <Count to={r.v} t={t} at={r.at} />
                <span style={{ fontSize: '0.4em', marginLeft: '0.4em', opacity: 0.7 }}>kq</span>
              </span>
            </motion.div>
          ))}
        </div>
      </div>
      <motion.div
        className="absolute"
        style={{ right: '4vw', bottom: '6vh', background: C.blue, color: C.bg, padding: '0.9vw 1.6vw', borderRadius: '0.6vw', fontSize: '1.6vw', fontWeight: 600 }}
        animate={{ opacity: t > 1.8 ? 1 : 0, y: t > 1.8 ? 0 : 20 }}
      >
        «Tərəzidən oxu» — bir toxunuş
      </motion.div>
    </SceneBox>
  );
}

/* 5 — Live supervision montage */
export function S5() {
  const t = useT();
  const items = [
    { s: '05-erazideki-masinlar', l: 'Ərazidəki maşınlar', x: -27, r: 9, at: 0 },
    { s: '03-qeydler', l: 'Qeydlər', x: 0, r: 0, at: 0.5 },
    { s: '07-masinlar-suruculer', l: 'Maşınlar və sürücülər', x: 27, r: -9, at: 1.0 },
  ];
  const wide = t > 1.6;
  return (
    <SceneBox bg="#E4EDF8">
      <div className="absolute" style={{ left: '5vw', top: '6vh' }}>
        <div style={eyebrow}>Admin · Rəhbərlik · Audit</div>
        <Line show={t > 0.2} style={{ marginTop: '0.6vw' }}>
          <div style={{ ...display, fontSize: '4.6vw' }}>Hər şey canlı görünür.</div>
        </Line>
      </div>
      <div className="absolute inset-0" style={{ perspective: '1800px' }}>
        {items.map((it, i) => (
          <motion.div
            key={it.s}
            className="absolute"
            style={{ left: '50%', top: '60%', width: '30vw', marginLeft: '-15vw', marginTop: '-9vw', zIndex: i === 1 ? 2 : 1 }}
            initial={{ z: 800, opacity: 0, x: `${it.x * 0.5}vw` }}
            animate={{
              z: t > it.at ? (wide ? 0 : 200) : 800,
              opacity: t > it.at ? 1 : 0,
              x: `${wide ? it.x : it.x * 0.5}vw`,
              rotateY: it.r,
            }}
            transition={{ duration: 0.9, ease }}
          >
            <img src={shot(it.s)} style={{ width: '100%', borderRadius: '0.6vw', boxShadow: '0 2vw 4vw -1.5vw rgba(11,31,58,.4)' }} />
            <div style={{ marginTop: '1vw', fontSize: '1.6vw', fontWeight: 600, color: C.navy, textAlign: 'center' }}>{it.l}</div>
          </motion.div>
        ))}
      </div>
      <motion.div
        className="absolute w-full text-center"
        style={{ bottom: '6vh', fontSize: '2vw', color: C.ink2, fontWeight: 500 }}
        animate={{ opacity: t > 2.6 ? 1 : 0, y: t > 2.6 ? 0 : 20 }}
      >
        Kompüter, planşet, telefon — <b style={{ color: C.blue }}>istənilən cihazdan</b>.
      </motion.div>
    </SceneBox>
  );
}

/* 6 — Brand lockup */
export function S6() {
  const t = useT();
  return (
    <SceneBox>
      <motion.div className="absolute inset-0" style={grid} animate={{ opacity: [0.4, 1] }} transition={{ duration: 4 }} />
      <div className="absolute inset-0 flex flex-col items-center justify-center" style={{ textAlign: 'center' }}>
        <motion.img
          src={`${B}logo.png`}
          style={{ width: '46vw' }}
          initial={{ clipPath: 'inset(0 100% 0 0)', scale: 1.15 }}
          animate={{ clipPath: 'inset(0 0% 0 0)', scale: 1 }}
          transition={{ duration: 1.1, ease }}
        />
        <motion.div style={{ height: 3, background: C.blue, width: '30vw', marginTop: '3vw', transformOrigin: 'center' }} initial={{ scaleX: 0 }} animate={{ scaleX: t > 1 ? 1 : 0 }} transition={{ duration: 0.6, ease }} />
        <Line show={t > 1.2} style={{ marginTop: '2vw' }}>
          <div style={{ fontSize: '2.1vw', fontWeight: 600, color: C.navy }}>Dolğu, Daşınma və Tərəzi Nəzarəti Departamenti</div>
        </Line>
        <Line show={t > 1.8}>
          <div style={{ ...display, fontSize: '3.2vw', color: C.blue, marginTop: '0.8vw' }}>Hər reys. Hər ton. Bir paneldə.</div>
        </Line>
      </div>
      <motion.div className="absolute inset-0" style={{ background: C.bg }} initial={{ opacity: 0 }} animate={{ opacity: t > 4.95 ? 1 : 0 }} transition={{ duration: 0.4 }} />
    </SceneBox>
  );
}
