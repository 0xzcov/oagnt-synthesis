import type {
  InfographicTemplate,
  InfographicData,
  DailyVolumeData,
  ProtocolRoutingData,
  WeeklyComparisonData,
  LZMessagesData,
} from './render.js';

// ---------------------------------------------------------------------------
// Design tokens
// ---------------------------------------------------------------------------

const BG = '#0a0a0a';
const BG_CARD = '#111111';
const BG_BAR = '#1a1a1a';
const ACCENT = '#00ff88';
const BLUE = '#00ccff';
const RED = '#ff4466';
const YELLOW = '#ffd93d';
const PURPLE = '#c77dff';
const ORANGE = '#ff8c42';
const TEXT = '#e0e0e0';
const TEXT_DIM = '#666666';
const TEXT_MID = '#999999';
const BORDER = '#222222';

const PROTOCOL_COLORS: Record<string, string> = {
  Stargate: ACCENT,
  CCTP: BLUE,
  Across: YELLOW,
  deBridge: PURPLE,
  Manual: TEXT_DIM,
  LayerZero: ACCENT,
  Wormhole: '#72efdd',
  Axelar: ORANGE,
};

function colorForProtocol(name: string, idx: number): string {
  const fallback = [ACCENT, BLUE, YELLOW, PURPLE, ORANGE, '#72efdd', RED];
  return PROTOCOL_COLORS[name] ?? fallback[idx % fallback.length];
}

// ---------------------------------------------------------------------------
// Number formatting
// ---------------------------------------------------------------------------

function fmtUsd(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

function fmtNum(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString('en-US');
}

function fmtPct(value: number): string {
  return `${value.toFixed(1)}%`;
}

// ---------------------------------------------------------------------------
// Shared layout primitives (Satori object notation)
// ---------------------------------------------------------------------------

type SatoriNode = {
  type: string;
  props: {
    style?: Record<string, any>;
    children?: (SatoriNode | string)[] | string;
    [key: string]: any;
  };
};

function div(
  style: Record<string, any>,
  children: (SatoriNode | string)[] | string = [],
): SatoriNode {
  return { type: 'div', props: { style, children } };
}

function span(
  style: Record<string, any>,
  text: string,
): SatoriNode {
  return { type: 'span', props: { style, children: text } };
}

/** Full-card wrapper with dark bg, scanlines, branding, watermark. */
function card(children: SatoriNode[]): SatoriNode {
  return div(
    {
      display: 'flex',
      flexDirection: 'column',
      width: '1200px',
      height: '675px',
      backgroundColor: BG,
      padding: '40px 48px',
      fontFamily: 'Inter',
      color: TEXT,
      position: 'relative',
      overflow: 'hidden',
    },
    [
      // Subtle top-edge glow
      div({
        position: 'absolute',
        top: '0',
        left: '0',
        right: '0',
        height: '2px',
        background: `linear-gradient(90deg, transparent, ${ACCENT}, transparent)`,
        display: 'flex',
      }, []),
      // oagent branding top-left
      div(
        {
          position: 'absolute',
          top: '16px',
          left: '20px',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
        },
        [
          span(
            {
              fontFamily: 'JetBrains Mono',
              fontSize: '13px',
              color: TEXT_DIM,
              letterSpacing: '0.05em',
            },
            'oagnt',
          ),
          // Green status dot — use a small colored div since ● glyph may be missing
          div({ display: 'flex', width: '8px', height: '8px', backgroundColor: ACCENT, borderRadius: '50%' }, []),
        ],
      ),
      // Watermark bottom-right
      div(
        {
          position: 'absolute',
          bottom: '16px',
          right: '20px',
          display: 'flex',
          alignItems: 'center',
        },
        [
          span(
            {
              fontFamily: 'JetBrains Mono',
              fontSize: '12px',
              color: TEXT_DIM,
              letterSpacing: '0.03em',
            },
            '0x0f69',
          ),
        ],
      ),
      // Content
      ...children,
    ],
  );
}

function sectionTitle(text: string): SatoriNode {
  return span(
    {
      fontSize: '13px',
      fontFamily: 'JetBrains Mono',
      color: TEXT_DIM,
      textTransform: 'uppercase',
      letterSpacing: '0.12em',
    },
    text,
  );
}

function bigNumber(text: string, color: string = ACCENT): SatoriNode {
  return span(
    {
      fontSize: '72px',
      fontFamily: 'JetBrains Mono',
      fontWeight: 700,
      color,
      lineHeight: '1',
    },
    text,
  );
}

function horizontalBar(
  label: string,
  percent: number,
  color: string,
  rightLabel: string,
): SatoriNode {
  const clampedPct = Math.max(2, Math.min(percent, 100));
  return div(
    {
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      width: '100%',
    },
    [
      div(
        { display: 'flex', justifyContent: 'space-between', width: '100%' },
        [
          span(
            { fontSize: '14px', fontFamily: 'Inter', color: TEXT },
            label,
          ),
          span(
            {
              fontSize: '14px',
              fontFamily: 'JetBrains Mono',
              color: TEXT_MID,
            },
            rightLabel,
          ),
        ],
      ),
      div(
        {
          display: 'flex',
          width: '100%',
          height: '24px',
          backgroundColor: BG_BAR,
          borderRadius: '4px',
          overflow: 'hidden',
        },
        [
          div(
            {
              display: 'flex',
              width: `${clampedPct}%`,
              height: '24px',
              backgroundColor: color,
              borderRadius: '4px',
            },
            [],
          ),
        ],
      ),
    ],
  );
}

function changeArrow(current: number, previous: number): SatoriNode {
  if (current === previous) {
    return span(
      { fontSize: '18px', fontFamily: 'JetBrains Mono', color: TEXT_DIM },
      '--',
    );
  }
  const up = current > previous;
  const pctChange =
    previous !== 0 ? Math.abs(((current - previous) / previous) * 100) : 0;
  // Use ASCII arrows — Satori fonts don't have ▲/▼ glyphs
  return span(
    {
      fontSize: '16px',
      fontFamily: 'JetBrains Mono',
      color: up ? ACCENT : RED,
    },
    `${up ? '^' : 'v'} ${pctChange.toFixed(0)}%`,
  );
}

// ---------------------------------------------------------------------------
// Template: dailyVolume
// ---------------------------------------------------------------------------

function dailyVolumeTemplate(data: DailyVolumeData): SatoriNode {
  const bars = data.breakdown.map((b, i) =>
    horizontalBar(
      b.protocol,
      b.percent,
      colorForProtocol(b.protocol, i),
      `${fmtPct(b.percent)}  ${fmtUsd(b.volume)}`,
    ),
  );

  return card([
    // Date badge
    div({ display: 'flex', marginBottom: '4px' }, [
      span(
        {
          fontSize: '12px',
          fontFamily: 'JetBrains Mono',
          color: TEXT_DIM,
          padding: '2px 8px',
          border: `1px solid ${BORDER}`,
          borderRadius: '4px',
        },
        data.date,
      ),
    ]),
    // Title
    div({ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '8px' }, [
      sectionTitle('24h cross-chain volume'),
    ]),
    // Big number
    div({ display: 'flex', marginBottom: '28px' }, [
      bigNumber(fmtUsd(data.totalVolume)),
    ]),
    // Separator
    div(
      {
        display: 'flex',
        width: '100%',
        height: '1px',
        backgroundColor: BORDER,
        marginBottom: '24px',
      },
      [],
    ),
    // Protocol bars
    div(
      {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        width: '100%',
        flex: '1',
      },
      [
        sectionTitle('Protocol breakdown'),
        ...bars,
      ],
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Template: protocolRouting
// ---------------------------------------------------------------------------

function protocolRoutingTemplate(data: ProtocolRoutingData): SatoriNode {
  const totalBar = div(
    {
      display: 'flex',
      width: '100%',
      height: '40px',
      borderRadius: '6px',
      overflow: 'hidden',
    },
    [
      div(
        {
          display: 'flex',
          width: `${Math.max(2, data.protocolRoutedPercent)}%`,
          height: '40px',
          backgroundColor: ACCENT,
          alignItems: 'center',
          justifyContent: 'center',
        },
        [
          span(
            {
              fontSize: '13px',
              fontFamily: 'JetBrains Mono',
              fontWeight: 700,
              color: BG,
            },
            `${fmtPct(data.protocolRoutedPercent)}`,
          ),
        ],
      ),
      div(
        {
          display: 'flex',
          width: `${Math.max(2, data.manualBridgePercent)}%`,
          height: '40px',
          backgroundColor: TEXT_DIM,
          alignItems: 'center',
          justifyContent: 'center',
        },
        [
          span(
            {
              fontSize: '13px',
              fontFamily: 'JetBrains Mono',
              fontWeight: 700,
              color: TEXT,
            },
            `${fmtPct(data.manualBridgePercent)}`,
          ),
        ],
      ),
    ],
  );

  const legend = div(
    { display: 'flex', gap: '24px', marginTop: '8px' },
    [
      div({ display: 'flex', alignItems: 'center', gap: '6px' }, [
        div({ display: 'flex', width: '12px', height: '12px', backgroundColor: ACCENT, borderRadius: '2px' }, []),
        span({ fontSize: '13px', color: TEXT_MID }, 'Protocol-Routed'),
      ]),
      div({ display: 'flex', alignItems: 'center', gap: '6px' }, [
        div({ display: 'flex', width: '12px', height: '12px', backgroundColor: TEXT_DIM, borderRadius: '2px' }, []),
        span({ fontSize: '13px', color: TEXT_MID }, 'Manual Bridge'),
      ]),
    ],
  );

  const detailBars = data.breakdown.map((b, i) =>
    horizontalBar(
      b.protocol,
      b.percent,
      colorForProtocol(b.protocol, i),
      `${fmtPct(b.percent)}  ${fmtUsd(b.volume)}`,
    ),
  );

  return card([
    div({ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '16px' }, [
      sectionTitle('Protocol routing split'),
    ]),
    // Big split bar
    div({ display: 'flex', flexDirection: 'column', marginBottom: '24px', width: '100%' }, [
      totalBar,
      legend,
    ]),
    // Separator
    div({ display: 'flex', width: '100%', height: '1px', backgroundColor: BORDER, marginBottom: '20px' }, []),
    // Detailed breakdown
    div(
      {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        width: '100%',
        flex: '1',
      },
      [
        sectionTitle('Within protocol-routed'),
        ...detailBars,
      ],
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Template: weeklyComparison
// ---------------------------------------------------------------------------

function weeklyComparisonTemplate(data: WeeklyComparisonData): SatoriNode {
  const tw = data.thisWeek;
  const lw = data.lastWeek;

  function metricRow(
    label: string,
    current: string,
    previous: string,
    currentRaw: number,
    previousRaw: number,
  ): SatoriNode {
    return div(
      {
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '16px 0',
        borderBottom: `1px solid ${BORDER}`,
        width: '100%',
      },
      [
        span({ fontSize: '12px', fontFamily: 'JetBrains Mono', color: TEXT_DIM, textTransform: 'uppercase', letterSpacing: '0.1em' }, label),
        div({ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }, [
          // This week
          div({ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', width: '40%' }, [
            span({ fontSize: '32px', fontFamily: 'JetBrains Mono', fontWeight: 700, color: TEXT }, current),
          ]),
          // Arrow
          div({ display: 'flex', width: '20%', justifyContent: 'center' }, [
            changeArrow(currentRaw, previousRaw),
          ]),
          // Last week
          div({ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', width: '40%' }, [
            span({ fontSize: '32px', fontFamily: 'JetBrains Mono', fontWeight: 700, color: TEXT_MID }, previous),
          ]),
        ]),
      ],
    );
  }

  return card([
    div({ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '12px' }, [
      sectionTitle('Weekly comparison'),
    ]),
    // Column headers
    div({ display: 'flex', justifyContent: 'space-between', width: '100%', marginBottom: '4px' }, [
      span({ fontSize: '16px', fontWeight: 700, color: ACCENT }, 'This Week'),
      span({ fontSize: '16px', fontWeight: 700, color: TEXT_MID }, 'Last Week'),
    ]),
    // Metrics
    div({ display: 'flex', flexDirection: 'column', width: '100%', flex: '1' }, [
      metricRow('Volume', fmtUsd(tw.volume), fmtUsd(lw.volume), tw.volume, lw.volume),
      metricRow('Messages', fmtNum(tw.messages), fmtNum(lw.messages), tw.messages, lw.messages),
      metricRow('Protocol-Routed', fmtPct(tw.protocolRoutedPercent), fmtPct(lw.protocolRoutedPercent), tw.protocolRoutedPercent, lw.protocolRoutedPercent),
      // New OFT deployments row
      ...(tw.newOFTDeployments != null
        ? [metricRow('New OFT Deployments', String(tw.newOFTDeployments), String(lw.newOFTDeployments ?? 0), tw.newOFTDeployments, lw.newOFTDeployments ?? 0)]
        : []),
      // Top corridor row (no arrow)
      div(
        {
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          padding: '16px 0',
          width: '100%',
        },
        [
          span({ fontSize: '12px', fontFamily: 'JetBrains Mono', color: TEXT_DIM, textTransform: 'uppercase', letterSpacing: '0.1em' }, 'Top Corridor'),
          div({ display: 'flex', justifyContent: 'space-between', width: '100%' }, [
            span({ fontSize: '20px', fontFamily: 'JetBrains Mono', color: BLUE }, tw.topCorridor),
            span({ fontSize: '20px', fontFamily: 'JetBrains Mono', color: TEXT_DIM }, lw.topCorridor),
          ]),
        ],
      ),
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// Template: lzMessages
// ---------------------------------------------------------------------------

function lzMessagesTemplate(data: LZMessagesData): SatoriNode {
  const maxMessages = data.topOApps.length > 0
    ? Math.max(...data.topOApps.map(o => o.messages))
    : 1;

  const oappBars = data.topOApps.slice(0, 5).map((oapp, i) => {
    const pct = (oapp.messages / maxMessages) * 100;
    const colors = [ACCENT, BLUE, YELLOW, PURPLE, ORANGE];
    return horizontalBar(
      oapp.name,
      pct,
      colors[i % colors.length],
      fmtNum(oapp.messages),
    );
  });

  return card([
    div({ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '8px' }, [
      sectionTitle('LayerZero messages  \u00B7  24h'),
    ]),
    // Big number
    div({ display: 'flex', alignItems: 'baseline', gap: '16px', marginBottom: '20px' }, [
      bigNumber(fmtNum(data.totalMessages)),
      span({ fontSize: '20px', fontFamily: 'JetBrains Mono', color: TEXT_DIM }, 'messages'),
    ]),
    // Base stats
    div(
      {
        display: 'flex',
        gap: '32px',
        marginBottom: '24px',
        padding: '12px 16px',
        backgroundColor: BG_CARD,
        borderRadius: '8px',
        border: `1px solid ${BORDER}`,
      },
      [
        div({ display: 'flex', flexDirection: 'column', gap: '2px' }, [
          span({ fontSize: '11px', fontFamily: 'JetBrains Mono', color: TEXT_DIM, textTransform: 'uppercase', letterSpacing: '0.1em' }, 'Base as source'),
          span({ fontSize: '24px', fontFamily: 'JetBrains Mono', fontWeight: 700, color: BLUE }, fmtNum(data.baseAsSource)),
        ]),
        div({ display: 'flex', flexDirection: 'column', gap: '2px' }, [
          span({ fontSize: '11px', fontFamily: 'JetBrains Mono', color: TEXT_DIM, textTransform: 'uppercase', letterSpacing: '0.1em' }, 'Base as dest'),
          span({ fontSize: '24px', fontFamily: 'JetBrains Mono', fontWeight: 700, color: ACCENT }, fmtNum(data.baseAsDest)),
        ]),
      ],
    ),
    // Separator
    div({ display: 'flex', width: '100%', height: '1px', backgroundColor: BORDER, marginBottom: '20px' }, []),
    // Top OApps
    div(
      {
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        width: '100%',
        flex: '1',
      },
      [
        sectionTitle('Top OApps'),
        ...oappBars,
      ],
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Template dispatcher
// ---------------------------------------------------------------------------

export function buildTemplate(
  template: InfographicTemplate,
  data: InfographicData,
): any {
  switch (template) {
    case 'dailyVolume':
      return dailyVolumeTemplate(data as DailyVolumeData);
    case 'protocolRouting':
      return protocolRoutingTemplate(data as ProtocolRoutingData);
    case 'weeklyComparison':
      return weeklyComparisonTemplate(data as WeeklyComparisonData);
    case 'lzMessages':
      return lzMessagesTemplate(data as LZMessagesData);
    default:
      throw new Error(`Unknown infographic template: ${template}`);
  }
}
