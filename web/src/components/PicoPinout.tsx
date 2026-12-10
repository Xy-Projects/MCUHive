import React from 'react';
import type { DeviceComponent, PinLiveState } from '../types';
import { formatBoardGpioLabel, getBoardProfile } from '../mcuBoards';

interface PhysicalPin {
  pin: number;
  label: string;
  gpio?: number;
  kind: 'gpio' | 'gnd' | 'power' | 'special';
}

const LEFT_PINS: PhysicalPin[] = [
  { pin: 1, label: 'GP0', gpio: 0, kind: 'gpio' },
  { pin: 2, label: 'GP1', gpio: 1, kind: 'gpio' },
  { pin: 3, label: 'GND', kind: 'gnd' },
  { pin: 4, label: 'GP2', gpio: 2, kind: 'gpio' },
  { pin: 5, label: 'GP3', gpio: 3, kind: 'gpio' },
  { pin: 6, label: 'GP4', gpio: 4, kind: 'gpio' },
  { pin: 7, label: 'GP5', gpio: 5, kind: 'gpio' },
  { pin: 8, label: 'GND', kind: 'gnd' },
  { pin: 9, label: 'GP6', gpio: 6, kind: 'gpio' },
  { pin: 10, label: 'GP7', gpio: 7, kind: 'gpio' },
  { pin: 11, label: 'GP8', gpio: 8, kind: 'gpio' },
  { pin: 12, label: 'GP9', gpio: 9, kind: 'gpio' },
  { pin: 13, label: 'GND', kind: 'gnd' },
  { pin: 14, label: 'GP10', gpio: 10, kind: 'gpio' },
  { pin: 15, label: 'GP11', gpio: 11, kind: 'gpio' },
  { pin: 16, label: 'GP12', gpio: 12, kind: 'gpio' },
  { pin: 17, label: 'GP13', gpio: 13, kind: 'gpio' },
  { pin: 18, label: 'GND', kind: 'gnd' },
  { pin: 19, label: 'GP14', gpio: 14, kind: 'gpio' },
  { pin: 20, label: 'GP15', gpio: 15, kind: 'gpio' },
];

const RIGHT_PINS: PhysicalPin[] = [
  { pin: 40, label: 'VBUS', kind: 'power' },
  { pin: 39, label: 'VSYS', kind: 'power' },
  { pin: 38, label: 'GND', kind: 'gnd' },
  { pin: 37, label: '3V3_EN', kind: 'special' },
  { pin: 36, label: '3V3(OUT)', kind: 'power' },
  { pin: 35, label: 'ADC_VREF', kind: 'special' },
  { pin: 34, label: 'GP28 (A2)', gpio: 28, kind: 'gpio' },
  { pin: 33, label: 'AGND', kind: 'gnd' },
  { pin: 32, label: 'GP27 (A1)', gpio: 27, kind: 'gpio' },
  { pin: 31, label: 'GP26 (A0)', gpio: 26, kind: 'gpio' },
  { pin: 30, label: 'RUN', kind: 'special' },
  { pin: 29, label: 'GP22', gpio: 22, kind: 'gpio' },
  { pin: 28, label: 'GND', kind: 'gnd' },
  { pin: 27, label: 'GP21', gpio: 21, kind: 'gpio' },
  { pin: 26, label: 'GP20', gpio: 20, kind: 'gpio' },
  { pin: 25, label: 'GP19', gpio: 19, kind: 'gpio' },
  { pin: 24, label: 'GP18', gpio: 18, kind: 'gpio' },
  { pin: 23, label: 'GND', kind: 'gnd' },
  { pin: 22, label: 'GP17', gpio: 17, kind: 'gpio' },
  { pin: 21, label: 'GP16', gpio: 16, kind: 'gpio' },
];

interface PicoPinoutProps {
  boardType: string;
  components: DeviceComponent[];
  pinStates: Record<string, PinLiveState>;
}

export const PicoPinout: React.FC<PicoPinoutProps> = ({ boardType, components, pinStates }) => {
  const gpioOwner = new Map<number, { component: DeviceComponent; role: string; mode: string }>();
  for (const comp of components) {
    for (const p of comp.pins) {
      gpioOwner.set(p.gpio, { component: comp, role: p.role, mode: p.mode });
    }
  }

  const board = getBoardProfile(boardType);
  const boardLabel = board.short_name.toUpperCase();

  let leftPins = LEFT_PINS;
  let rightPins = RIGHT_PINS;
  if (board.family !== 'pico') {
    const allPins: PhysicalPin[] = [
      ...board.valid_gpios.map((gpio, idx) => ({
        pin: idx + 1,
        label: formatBoardGpioLabel(board, gpio),
        gpio,
        kind: 'gpio' as const,
      })),
      ...board.power_rails.map((rail, idx) => ({
        pin: board.valid_gpios.length + idx + 1,
        label: rail,
        kind: (/gnd/i.test(rail) ? 'gnd' : 'power') as 'gnd' | 'power',
      })),
    ];
    const half = Math.ceil(allPins.length / 2);
    leftPins = allPins.slice(0, half);
    rightPins = allPins.slice(half);
    while (rightPins.length < leftPins.length) {
      rightPins.push({ pin: 900 + rightPins.length, label: '—', kind: 'special' });
    }
  }

  const renderCell = (p: PhysicalPin, side: 'left' | 'right') => {
    const owner = p.gpio !== undefined ? gpioOwner.get(p.gpio) : undefined;
    const live = p.gpio !== undefined ? pinStates[String(p.gpio)] : undefined;
    const cls = [
      'pin-cell',
      side,
      owner ? 'assigned' : p.kind === 'power' ? 'power' : p.kind === 'gnd' ? 'gnd' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const padCls = [
      'pin-pad',
      owner ? 'assigned' : p.kind === 'power' ? 'power' : p.kind === 'gnd' ? 'gnd' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const tooltip = owner
      ? `Pin ${p.pin} (${p.label}): ${owner.component.hardware_label} — ${owner.role} (${owner.mode})${
          live ? ` • Live: ${live.value}` : ''
        }`
      : `Pin ${p.pin}: ${p.label}`;

    const text = (
      <span
        className="mono"
        style={{
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {owner ? (
          <>
            <strong>{p.label}</strong>{' '}
            <span style={{ color: '#7dd3fc', fontSize: 9.5 }}>{owner.role}</span>
          </>
        ) : (
          p.label
        )}
      </span>
    );

    return (
      <div className={cls} title={tooltip} key={p.pin}>
        {side === 'left' ? (
          <>
            {text}
            <span className={padCls} />
          </>
        ) : (
          <>
            <span className={padCls} />
            {text}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="pinout-wrap">
      <div className="pinout-title">
        <span>GPIO Header Map · {board.short_name}</span>
        <span className="mono">{gpioOwner.size} / {board.valid_gpios.length} GPIOs active</span>
      </div>
      <div className="pinout-board">
        {leftPins.map((lp, idx) => {
          const rp = rightPins[idx];
          return (
            <React.Fragment key={lp.pin}>
              {renderCell(lp, 'left')}
              {idx === 0 && <div className="pin-board-spine">{boardLabel}</div>}
              {renderCell(rp, 'right')}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};
