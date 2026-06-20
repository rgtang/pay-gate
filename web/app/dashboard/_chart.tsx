'use client';

import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ReferenceLine,
} from 'recharts';

export interface ChartPoint {
  time: string;   // "HH:mm"
  cumUSDC: number; // cumulative spend in USDC
  action: string;  // "pay" | "decline"
}

const TEAL = '#14b8a6';

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-white/10 bg-[#0d1520] p-3 text-xs font-mono shadow-xl">
      <p className="text-white/50 mb-1">{label}</p>
      <p style={{ color: TEAL }}>
        Cumulative: ${payload[0]?.value?.toFixed(4)} USDC
      </p>
    </div>
  );
}

export default function SpendChart({ data }: { data: ChartPoint[] }) {
  if (!data.length) {
    return (
      <div className="flex h-48 items-center justify-center text-sm font-mono text-white/30">
        No spend data yet
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
        <XAxis
          dataKey="time"
          tick={{ fill: '#6b8299', fontSize: 11, fontFamily: 'monospace' }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fill: '#6b8299', fontSize: 11, fontFamily: 'monospace' }}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v) => `$${v}`}
          width={48}
        />
        <Tooltip content={<CustomTooltip />} />
        <Line
          type="stepAfter"
          dataKey="cumUSDC"
          stroke={TEAL}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, fill: TEAL, strokeWidth: 0 }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
