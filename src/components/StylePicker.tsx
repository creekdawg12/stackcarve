import { STYLES, type StyleId } from '../presets';

/** Small drawings of each style: enough to tell a contour plaque from slabs on edge at a glance. */
function Pictogram({ id }: { id: StyleId }) {
  const a = 26, b = 19, cx = 32, cy = 24;
  const half = (x: number) => b * Math.sqrt(Math.max(0, 1 - ((x - cx) / a) ** 2));
  if (id === 'wavewall') {
    // Fins of rolling height standing on a backer board.
    const xs = Array.from({ length: 11 }, (_, i) => 7 + i * 5);
    return <svg viewBox="0 0 64 48" aria-hidden="true">
      <rect x="3" y="40" width="58" height="3.2" rx="0.8" opacity=".5"/>
      {xs.map((x, i) => { const h = 19 + 11 * Math.sin(i * 0.95 + 0.4); return <rect key={x} x={x - 1.5} y={40 - h} width="3" height={h} rx="0.6"/>; })}
    </svg>;
  }
  if (id === 'lineart') {
    const xs = [8, 14, 20, 26, 32, 38, 44, 50, 56];
    return <svg viewBox="0 0 64 48" aria-hidden="true">{xs.map(x => { const h = half(x); return h > 1 ? <rect key={x} x={x - 1.6} y={cy - h} width="3.2" height={2 * h} rx="0.6"/> : null; })}</svg>;
  }
  if (id === 'stack') {
    const xs = Array.from({ length: 13 }, (_, i) => 8 + i * 4);
    return <svg viewBox="0 0 64 48" aria-hidden="true">{xs.map(x => { const h = half(x); return h > 1 ? <rect key={x} x={x - 1.7} y={cy - h} width="3.4" height={2 * h}/> : null; })}</svg>;
  }
  if (id === 'painted') {
    // A head and shoulders in a few flat steps, on a round board.
    return <svg viewBox="0 0 64 48" aria-hidden="true">
      <circle cx="32" cy="24" r="22" opacity=".35"/>
      <path d="M14.5 37.4C18 33.4 24 32 26.5 31V27C22.6 24 21.6 19 22.4 15.4 23.4 10.4 27.4 7.6 32 7.6S40.8 10.4 41.7 15.4C42.4 19 41.4 24 37.5 27V31C40 32 46 33.4 49.5 37.4 45.4 42.6 39 46 32 46S18.6 42.6 14.5 37.4Z" opacity=".55"/>
      <path d="M25.6 14.4C27.4 11.8 31 11.4 33.4 12.6 35.6 14 35.4 17 35 19.4 34.6 22.6 33.4 26 30.6 26.2 27.4 26 25.4 22.6 25 19.6 24.8 17.6 24.8 15.6 25.6 14.4Z" opacity=".75"/>
      <path d="M27.4 15.6C28.6 14.2 30.6 14.4 31.2 15.8 31.8 17.6 31.4 20.6 30 21.8 28.4 22.4 27.2 20.4 26.9 18.6 26.7 17.4 26.8 16.4 27.4 15.6Z"/>
    </svg>;
  }
  if (id === 'plaque') {
    return <svg viewBox="0 0 64 48" aria-hidden="true">
      <ellipse cx="32" cy="24" rx="26" ry="19" opacity=".45"/>
      <ellipse cx="32" cy="25" rx="19" ry="14" opacity=".65"/>
      <ellipse cx="32" cy="26" rx="12" ry="9" opacity=".85"/>
      <ellipse cx="32" cy="27" rx="5.5" ry="4.5"/>
    </svg>;
  }
  // Statue: a bust built from stacked layers.
  const rows = [7, 10, 11, 11, 10, 8, 6, 9, 15, 19, 21];
  return <svg viewBox="0 0 64 48" aria-hidden="true">{rows.map((w, i) => <rect key={i} x={32 - w} y={3 + i * 3.9} width={2 * w} height="3.1" rx="0.6"/>)}</svg>;
}

export function StylePicker({ value, onChange }: { value: StyleId; onChange: (id: StyleId) => void }) {
  const current = STYLES.find(s => s.id === value);
  return <div className="style-picker">
    <div className="style-grid" role="group" aria-label="Style">
      {STYLES.map(s => <button key={s.id} type="button" className={s.id === value ? 'style-card active' : 'style-card'} aria-pressed={s.id === value} onClick={() => onChange(s.id)}>
        <Pictogram id={s.id}/>
        <span>{s.label}</span>
      </button>)}
    </div>
    {current && <p className="hint">{current.blurb}</p>}
  </div>;
}
