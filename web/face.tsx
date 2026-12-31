import type { Status, Tool } from '../src/hub/store.ts';

const LOOK: Record<Tool, { shape: string; color: string; shade: string }> = {
  claude: { color: '#f0743e', shade: '#cf5522', shape: 'M50 10C66 4 80 14 84 28C98 38 98 58 88 70C86 86 70 96 54 92C38 98 20 90 15 74C3 62 4 42 16 32C18 16 34 6 50 10Z' },
  codex: { color: '#4a5be0', shade: '#3341b5', shape: 'M30 12H70C84 12 92 20 92 34V68C92 82 84 90 70 90H30C16 90 8 82 8 68V34C8 20 16 12 30 12Z' },
};

/** Always shown beside words that say the same, so it is hidden from screen readers. */
export function Face({ tool, status, size }: { tool: Tool; status: Status; size: number }) {
  const { shape, color, shade } = LOOK[tool];
  const off = status === 'offline';
  const [dx, dy] = status === 'busy' ? [0, 3] : [2, -1];
  const mouth = { idle: 'M42 67q8 7 16 0', busy: 'M44 69h12', ask: 'M50 65a4 5 0 1 0 .1 0', offline: 'M45 68h10' }[status];
  return (
    <svg class="face" aria-hidden="true" viewBox="0 0 100 100" width={size} height={size}>
      <path d={shape} fill={off ? '#a9adba' : color} />
      <path d="M14 74C34 88 68 88 88 70C84 86 70 93 54 92C36 95 20 88 14 74Z" fill={off ? '#8c91a1' : shade} />
      {off
        ? <path d="M28 50q7 6 14 0M58 50q7 6 14 0" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" />
        : [35, 65].map((x) => <g key={x}><circle cx={x} cy="50" r="9.5" fill="#fff" /><circle cx={x + dx} cy={50 + dy} r="4.5" fill="#1c1a2b" /></g>)}
      {status === 'ask' && <path d="M27 34q7 -6 14 -2M59 32q7 -4 14 2" fill="none" stroke="#1c1a2b" stroke-width="4" stroke-linecap="round" />}
      <path d={mouth} fill="none" stroke="#1c1a2b" stroke-width="4" stroke-linecap="round" />
    </svg>
  );
}

export function Me({ size }: { size: number }) {
  return (
    <svg class="face" aria-hidden="true" viewBox="0 0 100 100" width={size} height={size}>
      <circle cx="50" cy="50" r="48" fill="#ffd36b" />
      <path d="M14 82C20 64 34 60 50 60C66 60 80 64 86 82C76 93 64 98 50 98C36 98 24 93 14 82Z" fill="#2563eb" />
      <circle cx="50" cy="40" r="21" fill="#f3c19b" />
      <path d="M28 38C26 20 40 12 52 13C68 13 75 26 72 39C66 34 62 28 60 25C52 32 38 32 28 38Z" fill="#2a1f1a" />
    </svg>
  );
}

export function Laptop({ size, children }: { size: number; children?: preact.ComponentChildren }) {
  return <span class="laptop" aria-hidden="true" style={{ width: size }}><span style={{ height: size * 0.56, borderWidth: Math.max(4, size / 34) }}>{children}</span><i style={{ height: Math.max(6, size / 18) }} /></span>;
}
