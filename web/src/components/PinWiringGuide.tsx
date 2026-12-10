import React, { useState } from 'react';
import { Cable, ChevronDown, ChevronRight } from 'lucide-react';
import type { ModulePinGuide, PinBinding } from '../types';
import { formatBoardGpioLabel, getBoardProfile } from '../mcuBoards';

const GPIO_TO_PHYS_PIN: Record<number, number> = {
  0: 1, 1: 2, 2: 4, 3: 5, 4: 6, 5: 7, 6: 9, 7: 10, 8: 11, 9: 12,
  10: 14, 11: 15, 12: 16, 13: 17, 14: 19, 15: 20,
  16: 21, 17: 22, 18: 24, 19: 25, 20: 26, 21: 27, 22: 29,
  26: 31, 27: 32, 28: 34,
};

const CATEGORY_META: Record<
  string,
  { label: string; color: string; bg: string; border: string }
> = {
  gpio: {
    label: 'MCU GPIO',
    color: 'var(--accent)',
    bg: 'rgba(56, 189, 248, 0.12)',
    border: 'rgba(56, 189, 248, 0.45)',
  },
  power: {
    label: 'Power',
    color: 'var(--amber-text)',
    bg: 'rgba(245, 158, 11, 0.12)',
    border: 'rgba(245, 158, 11, 0.45)',
  },
  ground: {
    label: 'Ground',
    color: 'var(--text-secondary)',
    bg: 'rgba(148, 163, 184, 0.12)',
    border: 'var(--border)',
  },
  tie: {
    label: 'Tie / Strap',
    color: 'var(--emerald)',
    bg: 'rgba(16, 185, 129, 0.12)',
    border: 'rgba(16, 185, 129, 0.45)',
  },
  external: {
    label: 'External',
    color: 'var(--rose)',
    bg: 'rgba(244, 63, 94, 0.12)',
    border: 'rgba(244, 63, 94, 0.45)',
  },
  optional: {
    label: 'Optional',
    color: 'var(--text-muted)',
    bg: 'transparent',
    border: 'var(--border)',
  },
  nc: {
    label: 'Do Not Connect',
    color: 'var(--text-muted)',
    bg: 'transparent',
    border: 'var(--border)',
  },
};

interface PinWiringGuideProps {
  guide: ModulePinGuide[];
  activePins?: PinBinding[];
  boardType?: string;
  defaultOpen?: boolean;
  compact?: boolean;
  title?: string;
}

export const PinWiringGuide: React.FC<PinWiringGuideProps> = ({
  guide,
  activePins,
  boardType,
  defaultOpen = true,
  compact = false,
  title = 'Pin-by-Pin Wiring Guide',
}) => {
  const [open, setOpen] = useState(defaultOpen);

  if (!guide || guide.length === 0) return null;

  const board = boardType ? getBoardProfile(boardType) : null;

  const resolveTarget = (row: ModulePinGuide): string => {
    if (row.pin_role && activePins && activePins.length > 0) {
      const bound = activePins.find((p) => p.role === row.pin_role);
      if (bound) {
        const suffix = row.target.includes('via ')
          ? ` ${row.target.slice(row.target.indexOf('via '))}`
          : '';
        if (board && board.family !== 'pico') {
          return `${board.short_name} ${formatBoardGpioLabel(board, bound.gpio)}${suffix}`;
        }
        const phys = GPIO_TO_PHYS_PIN[bound.gpio];
        const prefix = board ? board.short_name : 'MCU';
        return `${prefix} GP${bound.gpio}${phys ? ` (Pin ${phys})` : ''}${suffix}`;
      }
    }
    return row.target;
  };

  const gpioCount = guide.filter((r) => r.category === 'gpio').length;
  const strapCount = guide.filter((r) => r.category === 'tie').length;
  const extCount = guide.filter((r) => r.category === 'external').length;

  return (
    <div
      style={{
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-sm)',
        background: 'var(--bg-subtle)',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: compact ? '6px 9px' : '8px 10px',
          background: 'transparent',
          border: 'none',
          color: 'var(--text-primary)',
          cursor: 'pointer',
          textAlign: 'left',
          fontSize: compact ? 11.5 : 12,
          fontWeight: 600,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Cable size={12} color="var(--accent)" />
          <span>
            {title} ({guide.length} pin{guide.length === 1 ? '' : 's'})
          </span>
        </span>
        <span style={{ display: 'inline-flex', gap: 5, flexWrap: 'wrap', fontSize: 10, fontWeight: 500 }}>
          {gpioCount > 0 && (
            <span className="mono" style={{ color: 'var(--accent)' }}>
              {gpioCount} {board ? board.short_name : 'MCU'}
            </span>
          )}
          {strapCount > 0 && (
            <span className="mono" style={{ color: 'var(--emerald)' }}>
              {strapCount} strap{strapCount === 1 ? '' : 's'}
            </span>
          )}
          {extCount > 0 && (
            <span className="mono" style={{ color: 'var(--rose)' }}>
              {extCount} external
            </span>
          )}
        </span>
      </button>

      {open && (
        <div
          style={{
            borderTop: '1px solid var(--border)',
            overflowX: 'auto',
            background: 'var(--bg-panel)',
          }}
        >
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              fontSize: compact ? 10.8 : 11.5,
            }}
          >
            <thead>
              <tr
                style={{
                  borderBottom: '1px solid var(--border)',
                  color: 'var(--text-muted)',
                  textAlign: 'left',
                  fontSize: 10,
                  textTransform: 'uppercase',
                  letterSpacing: '0.03em',
                }}
              >
                <th style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>Module Pin</th>
                <th style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>Type</th>
                <th style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>Connect To</th>
                <th style={{ padding: '5px 8px' }}>Guidance</th>
              </tr>
            </thead>
            <tbody>
              {guide.map((row, idx) => {
                const meta = CATEGORY_META[row.category] ?? CATEGORY_META.optional;
                const dest = resolveTarget(row);
                return (
                  <tr
                    key={`${row.pin}-${idx}`}
                    style={{
                      borderBottom: idx < guide.length - 1 ? '1px dashed var(--border)' : 'none',
                    }}
                  >
                    <td
                      className="mono"
                      style={{
                        padding: compact ? '4px 8px' : '5px 8px',
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {row.pin}
                    </td>
                    <td style={{ padding: compact ? '4px 8px' : '5px 8px', whiteSpace: 'nowrap' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '1px 6px',
                          borderRadius: 999,
                          fontSize: 9.8,
                          fontWeight: 600,
                          color: meta.color,
                          background: meta.bg,
                          border: `1px solid ${meta.border}`,
                        }}
                      >
                        {meta.label}
                      </span>
                    </td>
                    <td
                      className="mono"
                      style={{
                        padding: compact ? '4px 8px' : '5px 8px',
                        whiteSpace: 'nowrap',
                        color:
                          row.category === 'gpio'
                            ? 'var(--accent)'
                            : row.category === 'tie'
                              ? 'var(--emerald)'
                              : row.category === 'external'
                                ? 'var(--rose)'
                                : 'var(--text-primary)',
                        fontWeight: row.category === 'gpio' || row.category === 'tie' ? 600 : 500,
                      }}
                    >
                      {dest}
                    </td>
                    <td
                      style={{
                        padding: compact ? '4px 8px' : '5px 8px',
                        color: 'var(--text-secondary)',
                        lineHeight: 1.38,
                      }}
                    >
                      {row.notes}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
