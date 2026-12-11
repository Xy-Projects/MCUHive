import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Plus,
  Repeat,
  Trash2,
} from 'lucide-react';
import type {
  HandshakeAction,
  HandshakeEdge,
  HandshakeStep,
  HandshakeTrigger,
  PinBinding,
} from '../types';

interface HandshakeSequenceEditorProps {
  steps: HandshakeStep[];
  pins: PinBinding[];
  onChangeSteps: (next: HandshakeStep[]) => void;
  onEnsurePins: (reqs: Array<{ role: string; mode: string }>) => void;
}

const TRIGGER_LABELS: Record<HandshakeTrigger, string> = {
  on_init: 'On Boot / Init',
  before_poll: 'Before Each Poll',
  on_pin_trigger: 'On Pin Trigger (Edge)',
};

const ACTION_LABELS: Record<HandshakeAction, string> = {
  pin_high: 'Set Pin HIGH (3.3V)',
  pin_low: 'Set Pin LOW (0V)',
  pin_pulse_high: 'Pulse Pin HIGH (ms)',
  pin_pulse_low: 'Pulse Pin LOW (ms)',
  wait_pin_high: 'Wait for Pin HIGH (ms)',
  wait_pin_low: 'Wait for Pin LOW (ms)',
  delay_ms: 'Delay (ms)',
  uart_send: 'UART Send (ASCII / hex)',
  uart_expect: 'UART Expect Reply (ms)',
};

function makeHandshakeId(): string {
  return `hs-${Math.random().toString(36).slice(2, 10)}`;
}

export function actionNeedsPin(action: HandshakeAction): boolean {
  return (
    action === 'pin_high' ||
    action === 'pin_low' ||
    action === 'pin_pulse_high' ||
    action === 'pin_pulse_low' ||
    action === 'wait_pin_high' ||
    action === 'wait_pin_low'
  );
}

export function actionNeedsDuration(action: HandshakeAction): boolean {
  return (
    action === 'pin_pulse_high' ||
    action === 'pin_pulse_low' ||
    action === 'wait_pin_high' ||
    action === 'wait_pin_low' ||
    action === 'delay_ms' ||
    action === 'uart_expect'
  );
}

export function actionNeedsPayload(action: HandshakeAction): boolean {
  return action === 'uart_send' || action === 'uart_expect';
}

export function formatHandshakeStepSummary(step: HandshakeStep): string {
  const trig =
    step.trigger === 'on_init'
      ? 'INIT'
      : step.trigger === 'before_poll'
        ? 'PRE-POLL'
        : `TRIG(${step.trigger_pin_role || 'any_in'}${
            step.trigger_edge === 'rising'
              ? '↑'
              : step.trigger_edge === 'falling'
                ? '↓'
                : '↕'
          })`;
  const role = step.pin_role || 'pin';
  const dur = step.duration_ms ?? 50;
  const payload = step.payload ?? '';
  switch (step.action) {
    case 'pin_high':
      return `${trig}: ${role} ← HIGH`;
    case 'pin_low':
      return `${trig}: ${role} ← LOW`;
    case 'pin_pulse_high':
      return `${trig}: pulse ${role} HIGH (${dur}ms)`;
    case 'pin_pulse_low':
      return `${trig}: pulse ${role} LOW (${dur}ms)`;
    case 'wait_pin_high':
      return `${trig}: wait ${role} HIGH (${dur}ms)`;
    case 'wait_pin_low':
      return `${trig}: wait ${role} LOW (${dur}ms)`;
    case 'delay_ms':
      return `${trig}: delay ${dur}ms`;
    case 'uart_send':
      return `${trig}: UART TX "${payload}"`;
    case 'uart_expect':
      return `${trig}: UART RX "${payload}" (${dur}ms)`;
    default:
      return `${trig}: ${step.action}`;
  }
}

export const HandshakeSequenceEditor: React.FC<HandshakeSequenceEditorProps> = ({
  steps,
  pins,
  onChangeSteps,
  onEnsurePins,
}) => {
  const [open, setOpen] = useState(steps.length > 0);

  const digitalInPins = pins.filter((p) => p.mode === 'digital_in');
  const hasUartPins = pins.some((p) => p.mode === 'uart_tx' || p.mode === 'uart_rx');

  const appendPreset = (
    requiredPins: Array<{ role: string; mode: string }>,
    step: Omit<HandshakeStep, 'id'>,
  ) => {
    if (requiredPins.length > 0) {
      onEnsurePins(requiredPins);
    }
    onChangeSteps([...steps, { ...step, id: makeHandshakeId() }]);
    setOpen(true);
  };

  const updateStep = (idx: number, patch: Partial<HandshakeStep>) => {
    onChangeSteps(steps.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    onChangeSteps(next);
  };

  const removeStep = (idx: number) => {
    onChangeSteps(steps.filter((_, i) => i !== idx));
  };

  return (
    <div
      style={{
        background: 'var(--bg-panel)',
        border: 'var(--border-width) solid var(--border)',
        borderRadius: 'var(--radius-md)',
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          style={{
            background: 'transparent',
            border: 'none',
            padding: 0,
            color: 'var(--text-primary)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12.5,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Repeat size={13} color="var(--accent)" />
          <span>Hardware Handshake &amp; Init Sequence ({steps.length})</span>
        </button>

        {!open && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setOpen(true)}
          >
            <Plus size={12} /> Configure Handshake
          </button>
        )}
      </div>

      {!open && steps.length === 0 && (
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          Optional: add GPIO wake/enable/reset pulses, CTS/RTS/DRDY pin waits, pin-triggered responses, or UART init/expect commands for boards that require hardware handshakes.
        </div>
      )}

      {open && (
        <>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
            Define ordered GPIO or UART handshake steps executed directly on the MCU at boot (
            <strong>On Boot / Init</strong>), before each telemetry sample (
            <strong>Before Each Poll</strong>), or whenever a bound input pin transitions (
            <strong>On Pin Trigger</strong>). Timeouts &amp; delays are clamped safely below the hardware watchdog (max 2000 ms/step).
          </div>

          {/* Quick-add buttons that auto-bind a free GPIO pin if missing */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset([{ role: 'enable', mode: 'digital_out' }], {
                  trigger: 'on_init',
                  action: 'pin_high',
                  pin_role: 'enable',
                  duration_ms: null,
                  payload: null,
                  notes: 'Assert wake/enable pin HIGH on boot',
                })
              }
            >
              + Wake / Enable Pin (OUT)
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset([{ role: 'reset', mode: 'digital_out' }], {
                  trigger: 'on_init',
                  action: 'pin_pulse_low',
                  pin_role: 'reset',
                  duration_ms: 50,
                  payload: null,
                  notes: 'Active-low hardware reset pulse on boot',
                })
              }
            >
              + Reset Pulse Pin (OUT)
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset([{ role: 'ready', mode: 'digital_in' }], {
                  trigger: 'before_poll',
                  action: 'wait_pin_high',
                  pin_role: 'ready',
                  duration_ms: 250,
                  payload: null,
                  notes: 'Wait for CTS / DRDY / Ready pin before polling',
                })
              }
            >
              + Ready / CTS / DRDY (IN)
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset([{ role: 'rts', mode: 'digital_out' }], {
                  trigger: 'before_poll',
                  action: 'pin_high',
                  pin_role: 'rts',
                  duration_ms: null,
                  payload: null,
                  notes: 'Assert RTS / DTR flow control line',
                })
              }
            >
              + RTS / DTR Pin (OUT)
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset(
                  [
                    { role: 'trigger_in', mode: 'digital_in' },
                    { role: 'ack_out', mode: 'digital_out' },
                  ],
                  {
                    trigger: 'on_pin_trigger',
                    trigger_pin_role: 'trigger_in',
                    trigger_edge: 'rising',
                    action: 'pin_pulse_high',
                    pin_role: 'ack_out',
                    duration_ms: 50,
                    payload: null,
                    notes: 'Pulse ack_out when trigger_in rises',
                  },
                )
              }
            >
              + Pin-Triggered Reply
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset([], {
                  trigger: 'on_init',
                  action: 'uart_send',
                  pin_role: null,
                  payload: '*IDN?\\n',
                  duration_ms: null,
                  notes: 'Send UART init command',
                })
              }
            >
              + UART Init Cmd
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset([], {
                  trigger: 'on_init',
                  action: 'uart_expect',
                  pin_role: null,
                  payload: 'OK\\r\\n',
                  duration_ms: 300,
                  notes: 'Wait for expected UART reply',
                })
              }
            >
              + UART Expect Reply
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendPreset([], {
                  trigger: 'on_init',
                  action: 'delay_ms',
                  pin_role: null,
                  payload: null,
                  duration_ms: 100,
                  notes: 'Wait for board startup',
                })
              }
            >
              + Delay
            </button>
          </div>

          {steps.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '4px 0' }}>
              No handshake steps defined yet. Click a quick-add button above to automatically bind a free GPIO pin and create a step.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {steps.map((step, idx) => {
                const needsPin = actionNeedsPin(step.action);
                const needsDur = actionNeedsDuration(step.action);
                const needsPayload = actionNeedsPayload(step.action);
                const boundPinRoles = pins.map((p) => p.role);
                const pinUnbound =
                  needsPin && step.pin_role && !boundPinRoles.includes(step.pin_role);
                const uartWarning = needsPayload && !hasUartPins;

                return (
                  <div
                    key={step.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-card)',
                      padding: 9,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        className="tag mono"
                        style={{
                          fontSize: 10.5,
                          color: 'var(--accent)',
                          borderColor: 'var(--accent)',
                        }}
                      >
                        Step #{idx + 1}
                      </span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          title="Move step up"
                          disabled={idx === 0}
                          onClick={() => moveStep(idx, -1)}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          title="Move step down"
                          disabled={idx === steps.length - 1}
                          onClick={() => moveStep(idx, 1)}
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          title="Delete step"
                          style={{ color: 'var(--rose)' }}
                          onClick={() => removeStep(idx)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                        gap: 7,
                      }}
                    >
                      <div className="field" style={{ gap: 3 }}>
                        <label style={{ fontSize: 10.5 }}>When (Trigger)</label>
                        <select
                          className="select"
                          style={{ fontSize: 11.5 }}
                          value={step.trigger}
                          onChange={(e) => {
                            const nextTrig = e.target.value as HandshakeTrigger;
                            updateStep(idx, {
                              trigger: nextTrig,
                              trigger_pin_role:
                                nextTrig === 'on_pin_trigger'
                                  ? step.trigger_pin_role ?? digitalInPins[0]?.role ?? null
                                  : null,
                              trigger_edge:
                                nextTrig === 'on_pin_trigger'
                                  ? step.trigger_edge ?? 'rising'
                                  : null,
                            });
                          }}
                        >
                          {(Object.keys(TRIGGER_LABELS) as HandshakeTrigger[]).map((k) => (
                            <option key={k} value={k}>
                              {TRIGGER_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="field" style={{ gap: 3 }}>
                        <label style={{ fontSize: 10.5 }}>Action</label>
                        <select
                          className="select"
                          style={{ fontSize: 11.5 }}
                          value={step.action}
                          onChange={(e) => {
                            const nextAct = e.target.value as HandshakeAction;
                            const nextNeedsPin = actionNeedsPin(nextAct);
                            const nextNeedsDur = actionNeedsDuration(nextAct);
                            const nextNeedsPayload = actionNeedsPayload(nextAct);
                            updateStep(idx, {
                              action: nextAct,
                              pin_role: nextNeedsPin
                                ? step.pin_role || pins[0]?.role || null
                                : null,
                              duration_ms: nextNeedsDur
                                ? step.duration_ms ?? (nextAct === 'uart_expect' ? 300 : 50)
                                : null,
                              payload: nextNeedsPayload ? step.payload ?? '' : null,
                            });
                          }}
                        >
                          {(Object.keys(ACTION_LABELS) as HandshakeAction[]).map((k) => (
                            <option key={k} value={k}>
                              {ACTION_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </div>

                      {needsPin && (
                        <div className="field" style={{ gap: 3 }}>
                          <label style={{ fontSize: 10.5 }}>Target Pin Role</label>
                          <select
                            className="select mono"
                            style={{
                              fontSize: 11.5,
                              borderColor: pinUnbound ? 'var(--rose)' : undefined,
                            }}
                            value={step.pin_role ?? ''}
                            onChange={(e) =>
                              updateStep(idx, { pin_role: e.target.value || null })
                            }
                          >
                            <option value="">-- select bound pin --</option>
                            {pins.map((p) => (
                              <option key={`${p.role}-${p.gpio}`} value={p.role}>
                                {p.role} (GP{p.gpio} · {p.mode})
                              </option>
                            ))}
                            {pinUnbound && step.pin_role && (
                              <option value={step.pin_role}>
                                {step.pin_role} (unbound!)
                              </option>
                            )}
                          </select>
                        </div>
                      )}

                      {needsDur && (
                        <div className="field" style={{ gap: 3 }}>
                          <label style={{ fontSize: 10.5 }}>
                            {step.action.startsWith('wait_') || step.action === 'uart_expect'
                              ? 'Timeout (ms, max 2000)'
                              : 'Duration (ms, max 2000)'}
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={2000}
                            className="input mono"
                            style={{ fontSize: 11.5 }}
                            value={step.duration_ms ?? 50}
                            onChange={(e) =>
                              updateStep(idx, {
                                duration_ms: Math.min(
                                  2000,
                                  Math.max(1, Number(e.target.value) || 50),
                                ),
                              })
                            }
                          />
                        </div>
                      )}
                    </div>

                    {step.trigger === 'on_pin_trigger' && (
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: 7,
                        }}
                      >
                        <div className="field" style={{ gap: 3 }}>
                          <label style={{ fontSize: 10.5 }}>Trigger Input Pin</label>
                          <select
                            className="select mono"
                            style={{ fontSize: 11.5 }}
                            value={step.trigger_pin_role ?? ''}
                            onChange={(e) =>
                              updateStep(idx, {
                                trigger_pin_role: e.target.value || null,
                              })
                            }
                          >
                            <option value="">Any bound digital_in pin</option>
                            {digitalInPins.map((p) => (
                              <option key={`trig-${p.role}-${p.gpio}`} value={p.role}>
                                {p.role} (GP{p.gpio})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field" style={{ gap: 3 }}>
                          <label style={{ fontSize: 10.5 }}>Trigger Edge</label>
                          <select
                            className="select"
                            style={{ fontSize: 11.5 }}
                            value={step.trigger_edge ?? 'rising'}
                            onChange={(e) =>
                              updateStep(idx, {
                                trigger_edge: e.target.value as HandshakeEdge,
                              })
                            }
                          >
                            <option value="rising">Rising Edge (LOW → HIGH)</option>
                            <option value="falling">Falling Edge (HIGH → LOW)</option>
                            <option value="any">Any Change (Both Edges)</option>
                          </select>
                        </div>
                      </div>
                    )}

                    {needsPayload && (
                      <div className="field" style={{ gap: 3 }}>
                        <label style={{ fontSize: 10.5 }}>
                          Payload (ASCII escapes like <code>\r\n</code>, <code>\x06</code>, or hex bytes like <code>hex:06 0D 0A</code>)
                        </label>
                        <input
                          className="input mono"
                          style={{ fontSize: 11.5 }}
                          value={step.payload ?? ''}
                          onChange={(e) =>
                            updateStep(idx, { payload: e.target.value })
                          }
                          placeholder="e.g. *IDN?\n  or  hex:06 0D 0A"
                        />
                      </div>
                    )}

                    <div className="field" style={{ gap: 3 }}>
                      <label style={{ fontSize: 10.5 }}>Step Notes (optional)</label>
                      <input
                        className="input"
                        style={{ fontSize: 11.5 }}
                        value={step.notes ?? ''}
                        onChange={(e) => updateStep(idx, { notes: e.target.value })}
                        placeholder="Describe what this handshake step does on your board"
                      />
                    </div>

                    {pinUnbound && (
                      <div style={{ fontSize: 11, color: 'var(--rose)' }}>
                        Pin role <code className="mono">{step.pin_role}</code> is not currently assigned in GPIO Pin Assignments above — add or select a bound pin.
                      </div>
                    )}
                    {uartWarning && (
                      <div style={{ fontSize: 11, color: 'var(--amber-text)' }}>
                        Note: No <code>uart_tx</code> / <code>uart_rx</code> pin is assigned on this component yet. Add UART pins above so UART handshake steps can run.
                      </div>
                    )}
                    {step.trigger === 'on_pin_trigger' && digitalInPins.length === 0 && (
                      <div style={{ fontSize: 11, color: 'var(--amber-text)' }}>
                        Note: Add at least one <code>digital_in</code> pin in GPIO Pin Assignments above to fire pin-triggered steps.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
