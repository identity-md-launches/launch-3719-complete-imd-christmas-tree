// Flat thumbnails of the seven ornament models (same parts and accents as scene/ornaments.ts): the
// buyer's colour fills the body, fixed parts keep gold, white, ink, lip or wire colours.
const GOLD = "#e9b949", WHITE = "#f7f4ea", INK = "#101410", LIP = "#8a3a2c", WIRE = "#1d3b25";
/** Pepe's face is always green (scene/ornaments.ts PEPE_GREEN); the chosen colour is his beret and bow tie. */
export const PEPE_GREEN = "#4f9a3a";

export function OrnamentIcon({ kind, color, size = 48 }: { kind: number; color: string; size?: number }) {
  const shade = <radialGradient id={`g${kind}`} cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="#fff" stopOpacity="0.55" /><stop offset="0.45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.35" /></radialGradient>;
  const gloss = `url(#g${kind})`;
  let body: React.ReactNode;
  switch (kind) {
    case 1: body = <><rect x="21" y="6" width="6" height="5" rx="1" fill={GOLD} /><circle cx="24" cy="27" r="16" fill={color} /><circle cx="24" cy="27" r="16" fill={gloss} /></>; break;
    case 2: body = <g stroke={color} strokeWidth="3" strokeLinecap="round">{[0, 60, 120].map((a) => <line key={a} x1="24" y1="6" x2="24" y2="42" transform={`rotate(${a} 24 24)`} />)}
      {[0, 60, 120, 180, 240, 300].map((a) => <path key={a} d="M18 12 L24 17 L30 12" fill="none" strokeWidth="2" transform={`rotate(${a} 24 24)`} />)}</g>; break;
    case 3: body = <><path d="M24 7c-7 0-10 6-10 14v7l-5 7h30l-5-7v-7c0-8-3-14-10-14z" fill={color} /><path d="M24 7c-7 0-10 6-10 14v7l-5 7h30l-5-7v-7c0-8-3-14-10-14z" fill={gloss} /><circle cx="24" cy="38" r="4" fill={GOLD} /><circle cx="24" cy="6" r="2.5" fill="none" stroke={GOLD} strokeWidth="1.5" /></>; break;
    case 4: body = <><rect x="9" y="15" width="30" height="27" rx="2" fill={color} /><rect x="9" y="15" width="30" height="27" rx="2" fill={gloss} /><rect x="21.5" y="15" width="5" height="27" fill={GOLD} /><rect x="9" y="25" width="30" height="5" fill={GOLD} />
      <ellipse cx="18" cy="11" rx="6" ry="4" fill="none" stroke={GOLD} strokeWidth="3" transform="rotate(-25 18 11)" /><ellipse cx="30" cy="11" rx="6" ry="4" fill="none" stroke={GOLD} strokeWidth="3" transform="rotate(25 30 11)" /><circle cx="24" cy="14" r="2.5" fill={GOLD} /></>; break;
    case 5: body = <><ellipse cx="24" cy="12.5" rx="11" ry="4.5" fill={color} data-part="beret" /><ellipse cx="24" cy="27" rx="20" ry="13" fill={PEPE_GREEN} data-part="face" /><ellipse cx="24" cy="27" rx="20" ry="13" fill={gloss} />
      {[15, 33].map((x) => <g key={x}><ellipse cx={x} cy="19" rx="7" ry="6.5" fill={WHITE} /><circle cx={x + (x < 24 ? 1 : -1)} cy="20.5" r="2.6" fill={INK} /><path d={`M${x - 8} 18.5 Q${x} 9 ${x + 8} 18.5 Z`} fill={PEPE_GREEN} /></g>)}
      <path d="M10 30 Q24 39 38 30 Q24 35 10 30 Z" fill={LIP} stroke={LIP} strokeWidth="2" strokeLinejoin="round" />
      <g fill={color} data-part="bow"><path d="M15 40 L15 47 L23 43.5 Z" /><path d="M33 40 L33 47 L25 43.5 Z" /><circle cx="24" cy="43.5" r="2.4" /></g></>; break;
    case 6: body = <><path d="M3 12 Q24 30 45 12" fill="none" stroke={WIRE} strokeWidth="2.5" />{[0.1, 0.3, 0.5, 0.7, 0.9].map((u) => {
      const x = 3 + 42 * u, y = 12 + 18 * 4 * u * (1 - u) * 0.98;
      return <g key={u}><rect x={x - 2} y={y - 1} width="4" height="4" fill={WIRE} /><ellipse cx={x} cy={y + 8} rx="3.6" ry="5.4" fill={color} /><ellipse cx={x} cy={y + 8} rx="6" ry="8" fill={color} opacity="0.22" /></g>;
    })}</>; break;
    default: body = <><path d="M24 5l5.3 12.2 13.2 1.1-10 8.7 3 12.9L24 33.1 12.5 39.9l3-12.9-10-8.7 13.2-1.1z" fill={color} /><path d="M24 5l5.3 12.2 13.2 1.1-10 8.7 3 12.9L24 33.1 12.5 39.9l3-12.9-10-8.7 13.2-1.1z" fill={gloss} /></>;
  }
  return <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false"><defs>{shade}</defs>{body}</svg>;
}
