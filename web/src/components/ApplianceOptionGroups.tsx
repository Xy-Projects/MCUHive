import React from 'react';
import { Check, Cpu, Eye, Zap } from 'lucide-react';
import {
  CONTROL_OPTIONS,
  MONITOR_OPTIONS,
  type ControlOption,
  type MonitorOption,
} from '../applianceRetrofit';

interface ApplianceOptionGroupsProps {
  control: ControlOption;
  monitor: MonitorOption;
  onChangeControl: (next: ControlOption) => void;
  onChangeMonitor: (next: MonitorOption) => void;
  controlGpio?: number;
  monitorGpio?: number;
  compact?: boolean;
}

export const ApplianceOptionGroups: React.FC<ApplianceOptionGroupsProps> = ({
  control,
  monitor,
  onChangeControl,
  onChangeMonitor,
  controlGpio = 14,
  monitorGpio = 26,
  compact = false,
}) => {
  const activeCtrl = CONTROL_OPTIONS.find((o) => o.id === control);
  const activeMon = MONITOR_OPTIONS.find((o) => o.id === monitor);
  const channelCount = (control !== 'none' ? 1 : 0) + (monitor !== 'none' ? 1 : 0);

  return (
    <div
      style={{
        border: '1px solid rgba(56, 189, 248, 0.45)',
        background: 'rgba(56, 189, 248, 0.06)',
        borderRadius: 'var(--radius-md)',
        padding: compact ? 10 : 12,
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? 8 : 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Cpu size={13} color="#38bdf8" />
          <strong style={{ fontSize: compact ? 11.8 : 12.8, color: '#38bdf8' }}>
            Configure Retrofit Options (Combine Start Control + Monitoring)
          </strong>
        </div>
        <span
          className="tag mono"
          style={{
            fontSize: 10,
            color: channelCount === 2 ? 'var(--emerald)' : 'var(--text-secondary)',
            borderColor: channelCount === 2 ? 'var(--emerald)' : 'var(--border)',
          }}
        >
          {channelCount === 2
            ? '2 Channels Active (Control + Monitor)'
            : '1 Channel Active'}
        </span>
      </div>

      {/* Group 1: Start Button / Power Control */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div
          style={{
            fontSize: compact ? 10.8 : 11.5,
            fontWeight: 700,
            color: 'var(--text-primary)',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <Zap size={11} color="var(--amber-text)" />
          <span>1. Start Button / Power Control</span>
          <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
            — pick how your Pico starts or switches this appliance
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {CONTROL_OPTIONS.map((opt) => {
            const selected = control === opt.id;
            const disabled = opt.id === 'none' && monitor === 'none';
            return (
              <button
                key={opt.id}
                type="button"
                disabled={disabled}
                className={`btn btn-sm ${selected ? 'btn-primary' : ''}`}
                style={{
                  fontSize: compact ? 10.8 : 11.5,
                  padding: compact ? '4px 8px' : '5px 10px',
                  opacity: disabled ? 0.45 : 1,
                }}
                title={
                  disabled
                    ? 'Select a Monitoring option first before setting Start Button to None'
                    : opt.summary
                }
                onClick={() => onChangeControl(opt.id)}
              >
                {selected && <Check size={11} />}
                <span>{opt.shortLabel}</span>
                {!compact && opt.id !== 'none' && (
                  <span
                    style={{
                      fontSize: 9.8,
                      opacity: selected ? 0.9 : 0.7,
                      marginLeft: 2,
                    }}
                  >
                    ({opt.badge})
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {!compact && activeCtrl && control !== 'none' && (
          <div style={{ fontSize: 11.2, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
            <strong style={{ color: 'var(--text-primary)' }}>{activeCtrl.shortLabel}:</strong>{' '}
            {activeCtrl.summary}
          </div>
        )}
      </div>

      {/* Group 2: Monitoring / Cycle-Complete Alert */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          paddingTop: compact ? 6 : 8,
          borderTop: '1px dashed var(--border)',
        }}
      >
        <div
          style={{
            fontSize: compact ? 10.8 : 11.5,
            fontWeight: 700,
            color: 'var(--text-primary)',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <Eye size={11} color="var(--emerald)" />
          <span>2. Cycle Monitoring (&ldquo;Ready!&rdquo; Alert)</span>
          <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
            — optional; combines with any Start Button option above
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {MONITOR_OPTIONS.map((opt) => {
            const selected = monitor === opt.id;
            const disabled = opt.id === 'none' && control === 'none';
            return (
              <button
                key={opt.id}
                type="button"
                disabled={disabled}
                className={`btn btn-sm ${selected ? 'btn-emerald' : ''}`}
                style={{
                  fontSize: compact ? 10.8 : 11.5,
                  padding: compact ? '4px 8px' : '5px 10px',
                  opacity: disabled ? 0.45 : 1,
                }}
                title={
                  disabled
                    ? 'Select a Start Button option first before setting Monitoring to None'
                    : opt.summary
                }
                onClick={() => onChangeMonitor(opt.id)}
              >
                {selected && <Check size={11} />}
                <span>{opt.shortLabel}</span>
                {!compact && opt.id !== 'none' && (
                  <span
                    style={{
                      fontSize: 9.8,
                      opacity: selected ? 0.92 : 0.7,
                      marginLeft: 2,
                    }}
                  >
                    ({opt.badge})
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {!compact && activeMon && monitor !== 'none' && (
          <div style={{ fontSize: 11.2, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
            <strong style={{ color: 'var(--text-primary)' }}>{activeMon.shortLabel}:</strong>{' '}
            {activeMon.summary}
          </div>
        )}
      </div>

      {/* Live Preview Summary Bar */}
      <div
        style={{
          fontSize: compact ? 10.8 : 11.3,
          color: 'var(--text-secondary)',
          background: 'var(--bg-panel)',
          border: '1px solid var(--border)',
          borderRadius: 6,
          padding: compact ? '5px 8px' : '6px 9px',
          lineHeight: 1.4,
        }}
      >
        <strong style={{ color: 'var(--text-primary)' }}>Live Wiring &amp; Parts Plan:</strong>{' '}
        {control !== 'none' && (
          <span>
            Start Control = <span className="mono" style={{ color: '#38bdf8' }}>{activeCtrl?.shortLabel}</span> (GP{controlGpio})
          </span>
        )}
        {control !== 'none' && monitor !== 'none' && <span> + </span>}
        {monitor !== 'none' && (
          <span>
            Monitoring = <span className="mono" style={{ color: 'var(--emerald)' }}>{activeMon?.shortLabel}</span> (GP{monitorGpio})
          </span>
        )}
        {' — '}
        Pin guide &amp; parts list below update automatically.
      </div>
    </div>
  );
};
