const curves = Array.from({ length: 28 }, (_, index) => {
  const t = index / 27;
  const line = `M0 74 C38 74 40 ${66 - 15 * t} 61 ${65 + 17 * t} S99 ${159 - 110 * t} 127 ${85 - 54 * t} S160 ${4 + 157 * t} 192 ${62 + 28 * t} S224 ${54 + 28 * t} 250 74`;
  return <path key={index} d={line} opacity={0.42 + Math.abs(t - 0.5) * 0.8} />;
});

export function Waveform() {
  return (
    <svg className="home-wave" viewBox="0 0 250 148" aria-hidden="true">
      <defs>
        <linearGradient id="wave-ink">
          <stop stopColor="#9380fc" stopOpacity="0" />
          <stop offset=".25" stopColor="#8970f7" />
          <stop offset=".5" stopColor="var(--wave-center)" />
          <stop offset=".77" stopColor="#869cfc" />
          <stop offset="1" stopColor="#56bbff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#wave-ink)" strokeWidth="1.05">{curves}</g>
    </svg>
  );
}
