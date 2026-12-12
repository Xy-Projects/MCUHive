import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  FileCode2,
  Play,
  Plus,
  Repeat,
  Settings2,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  HandshakeAction,
  HandshakeCondition,
  HandshakeCrcMode,
  HandshakeEdge,
  HandshakeOnFail,
  HandshakeSerialConfig,
  HandshakeStep,
  HandshakeTestResult,
  HandshakeTrigger,
  PinBinding,
  SpiSlaveConfig,
} from '../types';
import { HandshakeCodeImportModal } from './HandshakeCodeImportModal';
import { SpiSlaveResponderPanel } from './SpiSlaveResponderPanel';

interface HandshakeSequenceEditorProps {
  steps: HandshakeStep[];
  pins: PinBinding[];
  serial?: HandshakeSerialConfig | null;
  spiSlave?: SpiSlaveConfig | null;
  boardType?: string;
  occupiedGpios?: Set<number>;
  onChangeSteps: (next: HandshakeStep[]) => void;
  onChangeSerial?: (next: HandshakeSerialConfig | null) => void;
  onChangeSpiSlave?: (next: SpiSlaveConfig | null) => void;
  onEnsurePins: (
    reqs: Array<{ role: string; mode: string; pull?: PinBinding['pull']; preferredGpio?: number }>,
  ) => void;
  onApplyImportedCode?: (payload: {
    pins: PinBinding[];
    steps: HandshakeStep[];
    serial: HandshakeSerialConfig | null;
    spiSlave: SpiSlaveConfig | null;
  }) => void;
  canRunTest?: boolean;
  deviceOnline?: boolean;
  onRunTest?: (opts: { trigger: string; group?: string | null }) => Promise<HandshakeTestResult>;
}

const TRIGGER_LABELS: Record<HandshakeTrigger, string> = {
  on_init: 'On Boot / Init',
  before_poll: 'Before Each Poll',
  after_poll: 'After Each Poll',
  before_command: 'Before Setpoint Cmd',
  after_command: 'After Setpoint Cmd',
  periodic: 'Periodic Keepalive',
  on_pin_trigger: 'On Pin Trigger (Edge/Level)',
  on_uart_rx: 'On UART RX Match',
  manual: 'Manual / Test Only',
};

const TRIGGER_SHORT: Record<HandshakeTrigger, string> = {
  on_init: 'INIT',
  before_poll: 'PRE-POLL',
  after_poll: 'POST-POLL',
  before_command: 'PRE-CMD',
  after_command: 'POST-CMD',
  periodic: 'PERIODIC',
  on_pin_trigger: 'PIN-TRIG',
  on_uart_rx: 'UART-RX',
  manual: 'MANUAL',
};

const CONDITION_LABELS: Record<HandshakeCondition, string> = {
  always: 'Always Run',
  if_prev_ok: 'Only if Previous Step OK',
  if_prev_failed: 'Only if Previous Step Failed',
  if_pin_high: 'Only if Pin is HIGH',
  if_pin_low: 'Only if Pin is LOW',
  if_adc_above: 'Only if ADC >= Voltage',
  if_adc_below: 'Only if ADC <= Voltage',
};

const ON_FAIL_LABELS: Record<HandshakeOnFail, string> = {
  continue: 'Continue to Next Step',
  abort: 'Abort Remaining Steps',
  skip_poll: 'Abort & Skip Telemetry Poll',
  retry_group: 'Retry Sequence Group from Start',
};

const CRC_LABELS: Record<HandshakeCrcMode, string> = {
  none: 'None',
  modbus_crc16: 'Modbus CRC-16 (LE)',
  ccitt_crc16: 'CCITT CRC-16 (BE)',
  xor8: '8-bit XOR Checksum',
  sum8: '8-bit Sum Checksum',
};

const ACTION_GROUPS: Array<{ label: string; actions: Array<{ value: HandshakeAction; label: string }> }> = [
  {
    label: 'GPIO Drive & Mode',
    actions: [
      { value: 'pin_high', label: 'Set Pin HIGH (3.3V)' },
      { value: 'pin_low', label: 'Set Pin LOW (0V)' },
      { value: 'pin_toggle', label: 'Toggle Pin State' },
      { value: 'pin_high_z', label: 'Release Pin to High-Z / Input' },
      { value: 'pin_open_drain_low', label: 'Drive Pin Open-Drain LOW' },
      { value: 'pin_pulse_high', label: 'Pulse Pin HIGH (ms / µs)' },
      { value: 'pin_pulse_low', label: 'Pulse Pin LOW (ms / µs)' },
      { value: 'pin_clock_pulses', label: 'Send N Clock Pulses' },
    ],
  },
  {
    label: 'Wait & Timing',
    actions: [
      { value: 'wait_pin_high', label: 'Wait for Pin HIGH (timeout ms)' },
      { value: 'wait_pin_low', label: 'Wait for Pin LOW (timeout ms)' },
      { value: 'wait_adc_above', label: 'Wait for ADC >= Voltage (ms)' },
      { value: 'wait_adc_below', label: 'Wait for ADC <= Voltage (ms)' },
      { value: 'delay_ms', label: 'Delay (ms, WDT-safe up to 10s)' },
      { value: 'delay_us', label: 'Microsecond Delay (µs)' },
    ],
  },
  {
    label: 'Serial / UART / RS-485',
    actions: [
      { value: 'uart_flush', label: 'UART Flush RX Buffer' },
      { value: 'uart_send', label: 'UART Send (ASCII / hex + CRC)' },
      { value: 'uart_expect', label: 'UART Expect Reply (timeout ms)' },
      { value: 'uart_break', label: 'UART Line Break Signal' },
    ],
  },
  {
    label: 'I2C & SPI Bus',
    actions: [
      { value: 'i2c_write', label: 'I2C Write Register / Bytes' },
      { value: 'i2c_read_expect', label: 'I2C Read & Expect (optional mask)' },
      { value: 'spi_transfer', label: 'SPI Full-Duplex Transfer & Expect' },
    ],
  },
];

function makeHandshakeId(): string {
  return `hs-${Math.random().toString(36).slice(2, 10)}`;
}

export function actionNeedsPin(action: HandshakeAction): boolean {
  return (
    action === 'pin_high' ||
    action === 'pin_low' ||
    action === 'pin_toggle' ||
    action === 'pin_high_z' ||
    action === 'pin_open_drain_low' ||
    action === 'pin_pulse_high' ||
    action === 'pin_pulse_low' ||
    action === 'pin_clock_pulses' ||
    action === 'wait_pin_high' ||
    action === 'wait_pin_low' ||
    action === 'wait_adc_above' ||
    action === 'wait_adc_below' ||
    action === 'spi_transfer'
  );
}

export function actionNeedsDurationMs(action: HandshakeAction): boolean {
  return (
    action === 'pin_pulse_high' ||
    action === 'pin_pulse_low' ||
    action === 'wait_pin_high' ||
    action === 'wait_pin_low' ||
    action === 'wait_adc_above' ||
    action === 'wait_adc_below' ||
    action === 'delay_ms' ||
    action === 'uart_expect' ||
    action === 'uart_break'
  );
}

export function actionSupportsUs(action: HandshakeAction): boolean {
  return (
    action === 'delay_us' ||
    action === 'pin_pulse_high' ||
    action === 'pin_pulse_low' ||
    action === 'pin_clock_pulses'
  );
}

export function actionNeedsPayload(action: HandshakeAction): boolean {
  return (
    action === 'uart_send' ||
    action === 'uart_expect' ||
    action === 'i2c_write' ||
    action === 'i2c_read_expect' ||
    action === 'spi_transfer'
  );
}

export function actionIsUart(action: HandshakeAction): boolean {
  return action.startsWith('uart_');
}

export function actionIsI2c(action: HandshakeAction): boolean {
  return action.startsWith('i2c_');
}

export function actionIsSpi(action: HandshakeAction): boolean {
  return action === 'spi_transfer';
}

export function formatHandshakeStepSummary(step: HandshakeStep): string {
  let trig = TRIGGER_SHORT[step.trigger] ?? step.trigger.toUpperCase();
  if (step.trigger === 'on_pin_trigger') {
    const ed =
      step.trigger_edge === 'rising'
        ? '↑'
        : step.trigger_edge === 'falling'
          ? '↓'
          : step.trigger_edge === 'high'
            ? '=HI'
            : step.trigger_edge === 'low'
              ? '=LO'
              : '↕';
    trig = `TRIG(${step.trigger_pin_role || 'any'}${ed})`;
  } else if (step.trigger === 'on_uart_rx') {
    trig = `RX(${step.trigger_payload || 'any'})`;
  } else if (step.trigger === 'periodic') {
    trig = `EVERY ${step.interval_ms ?? 5000}ms`;
  }

  const grp = step.group ? `[${step.group}] ` : '';
  const cond =
    step.condition && step.condition !== 'always'
      ? `if:${step.condition.replace(/^if_/, '')} → `
      : '';
  const role = step.pin_role || 'pin';
  const durStr =
    step.duration_us && step.duration_us > 0
      ? `${step.duration_us}µs`
      : `${step.duration_ms ?? 50}ms`;
  const payload = step.payload ?? '';

  let body: string;
  switch (step.action) {
    case 'pin_high':
      body = `${role} ← HIGH`;
      break;
    case 'pin_low':
      body = `${role} ← LOW`;
      break;
    case 'pin_toggle':
      body = `toggle ${role}`;
      break;
    case 'pin_high_z':
      body = `${role} ← Hi-Z (${step.pin_pull || 'none'})`;
      break;
    case 'pin_open_drain_low':
      body = `${role} ← OD LOW`;
      break;
    case 'pin_pulse_high':
      body = `pulse ${role} HIGH (${durStr})`;
      break;
    case 'pin_pulse_low':
      body = `pulse ${role} LOW (${durStr})`;
      break;
    case 'pin_clock_pulses':
      body = `${step.repeat_count ?? 8}× clk on ${role} (${durStr})`;
      break;
    case 'wait_pin_high':
      body = `wait ${role} HIGH (${step.duration_ms ?? 250}ms)`;
      break;
    case 'wait_pin_low':
      body = `wait ${role} LOW (${step.duration_ms ?? 250}ms)`;
      break;
    case 'wait_adc_above':
      body = `wait ${role} >= ${step.condition_threshold ?? 2.5}V (${step.duration_ms ?? 500}ms)`;
      break;
    case 'wait_adc_below':
      body = `wait ${role} <= ${step.condition_threshold ?? 0.5}V (${step.duration_ms ?? 500}ms)`;
      break;
    case 'delay_ms':
      body = `delay ${step.duration_ms ?? 100}ms`;
      break;
    case 'delay_us':
      body = `delay ${step.duration_us ?? 500}µs`;
      break;
    case 'uart_flush':
      body = 'UART flush RX';
      break;
    case 'uart_send':
      body = `UART TX "${payload}"${step.append_crc && step.append_crc !== 'none' ? ` +${step.append_crc}` : ''}`;
      break;
    case 'uart_expect':
      body = `UART RX "${payload || 'any'}" (${step.duration_ms ?? 300}ms)`;
      break;
    case 'uart_break':
      body = `UART BREAK (${step.duration_ms ?? 10}ms)`;
      break;
    case 'i2c_write':
      body = `I2C W ${step.bus_addr || '0x00'}${step.bus_reg ? `[${step.bus_reg}]` : ''} ${payload}`;
      break;
    case 'i2c_read_expect':
      body = `I2C R ${step.bus_addr || '0x00'}${step.bus_reg ? `[${step.bus_reg}]` : ''} == ${payload || 'any'}${step.bus_mask ? ` & ${step.bus_mask}` : ''}`;
      break;
    case 'spi_transfer':
      body = `SPI M${step.bus_addr || '0'} TX ${payload || '0x00'}${step.expect_payload ? ` == ${step.expect_payload}` : ''}`;
      break;
    default:
      body = step.action;
  }

  const tail: string[] = [];
  if ((step.retry_count ?? 0) > 0) tail.push(`retry×${step.retry_count}`);
  if (step.on_fail && step.on_fail !== 'continue') tail.push(step.on_fail);
  return `${grp}${trig}: ${cond}${body}${tail.length ? ` [${tail.join(', ')}]` : ''}`;
}

interface ProtocolPreset {
  id: string;
  label: string;
  desc: string;
  pins: Array<{ role: string; mode: string; pull?: PinBinding['pull'] }>;
  serialPatch?: Partial<HandshakeSerialConfig>;
  steps: Array<Omit<HandshakeStep, 'id'>>;
}

const PROTOCOL_PRESETS: ProtocolPreset[] = [
  {
    id: 'serial_wake_retry',
    label: 'Serial Wake + Retry ACK',
    desc: 'Flush → send wake byte → expect reply; retries whole group 3× then skips poll (Davis / AT / SCPI).',
    pins: [
      { role: 'uart_tx', mode: 'uart_tx' },
      { role: 'uart_rx', mode: 'uart_rx' },
    ],
    steps: [
      { group: 'Serial Wake', trigger: 'before_poll', action: 'uart_flush', notes: 'Clear stale RX bytes before waking board' },
      { group: 'Serial Wake', trigger: 'before_poll', action: 'uart_send', payload: '\\n', append_crc: 'none', notes: 'Send wake/attention byte' },
      {
        group: 'Serial Wake',
        trigger: 'before_poll',
        action: 'uart_expect',
        payload: '\\n\\r',
        duration_ms: 300,
        retry_count: 3,
        retry_delay_ms: 100,
        on_fail: 'retry_group',
        notes: 'Wait for wake ACK; restart Serial Wake up to 3×',
      },
    ],
  },
  {
    id: 'gpio_req_ack_4phase',
    label: '4-Phase GPIO REQ/ACK',
    desc: 'Assert REQ HIGH → wait ACK HIGH → drop REQ LOW → wait ACK LOW.',
    pins: [
      { role: 'req', mode: 'digital_out' },
      { role: 'ack', mode: 'digital_in', pull: 'pull_down' },
    ],
    steps: [
      { group: 'REQ/ACK', trigger: 'before_poll', action: 'pin_high', pin_role: 'req', notes: 'Request bus/sample from target board' },
      { group: 'REQ/ACK', trigger: 'before_poll', action: 'wait_pin_high', pin_role: 'ack', duration_ms: 300, retry_count: 2, on_fail: 'skip_poll', notes: 'Wait for target ACK HIGH' },
      { group: 'REQ/ACK', trigger: 'before_poll', action: 'pin_low', pin_role: 'req', notes: 'Release REQ line' },
      { group: 'REQ/ACK', trigger: 'before_poll', action: 'wait_pin_low', pin_role: 'ack', duration_ms: 300, on_fail: 'continue', notes: 'Wait for target ACK LOW' },
    ],
  },
  {
    id: 'wake_poll_sleep',
    label: 'Wake → Ready → Poll → Sleep',
    desc: 'Asserts WAKE before poll, waits for READY, then drops WAKE after reading.',
    pins: [
      { role: 'wake', mode: 'digital_out' },
      { role: 'ready', mode: 'digital_in', pull: 'pull_up' },
    ],
    steps: [
      { group: 'Wake Cycle', trigger: 'before_poll', action: 'pin_high', pin_role: 'wake', notes: 'Wake sleeping sensor/board' },
      { group: 'Wake Cycle', trigger: 'before_poll', action: 'delay_ms', duration_ms: 20, notes: 'Power rail settle time' },
      { group: 'Wake Cycle', trigger: 'before_poll', action: 'wait_pin_high', pin_role: 'ready', duration_ms: 500, on_fail: 'skip_poll', notes: 'Wait for DRDY/READY before polling' },
      { group: 'Sleep', trigger: 'after_poll', action: 'pin_low', pin_role: 'wake', notes: 'Put board back to low-power sleep' },
    ],
  },
  {
    id: 'reset_ready_recover',
    label: 'Reset + Wait Ready + Recovery',
    desc: 'Active-low reset pulse on boot, wait for READY, and issue hard recovery reset if timeout.',
    pins: [
      { role: 'reset', mode: 'digital_out' },
      { role: 'ready', mode: 'digital_in', pull: 'pull_up' },
    ],
    steps: [
      { group: 'Boot Reset', trigger: 'on_init', action: 'pin_pulse_low', pin_role: 'reset', duration_ms: 50, notes: 'Active-low hardware reset' },
      { group: 'Boot Reset', trigger: 'on_init', action: 'delay_ms', duration_ms: 250, notes: 'Wait for bootloader startup' },
      { group: 'Boot Reset', trigger: 'on_init', action: 'wait_pin_high', pin_role: 'ready', duration_ms: 1500, on_fail: 'continue', notes: 'Wait for READY HIGH' },
      { group: 'Boot Reset', trigger: 'on_init', condition: 'if_prev_failed', action: 'pin_pulse_low', pin_role: 'reset', duration_ms: 250, notes: 'Fallback long reset if READY timed out' },
    ],
  },
  {
    id: 'open_drain_wake',
    label: 'Open-Drain / 1-Wire Wake',
    desc: 'Pull shared bus open-drain LOW for 500 µs → release Hi-Z pull-up → wait for presence pulse.',
    pins: [{ role: 'bus_io', mode: 'digital_out', pull: 'open_drain' }],
    steps: [
      { group: 'OD Wake', trigger: 'before_poll', action: 'pin_open_drain_low', pin_role: 'bus_io', notes: 'Pull shared bus LOW safely via open-drain' },
      { group: 'OD Wake', trigger: 'before_poll', action: 'delay_us', duration_us: 500, notes: '500 µs reset/wake window' },
      { group: 'OD Wake', trigger: 'before_poll', action: 'pin_high_z', pin_role: 'bus_io', pin_pull: 'pull_up', notes: 'Release bus to High-Z input with pull-up' },
      { group: 'OD Wake', trigger: 'before_poll', action: 'wait_pin_low', pin_role: 'bus_io', duration_ms: 10, on_fail: 'skip_poll', notes: 'Detect slave presence pulse' },
    ],
  },
  {
    id: 'rs485_modbus_ping',
    label: 'RS-485 DE/RE + Modbus CRC16',
    desc: 'Configures RS-485 DE/RE direction pin and sends a CRC-16 polled query with retry.',
    pins: [
      { role: 'uart_tx', mode: 'uart_tx' },
      { role: 'uart_rx', mode: 'uart_rx' },
      { role: 'de_re', mode: 'digital_out' },
    ],
    serialPatch: { baud_rate: 9600, data_bits: 8, parity: 'none', stop_bits: 1, de_re_pin_role: 'de_re', de_re_turnaround_us: 120 },
    steps: [
      { group: 'RS-485 Query', trigger: 'before_poll', action: 'uart_flush', notes: 'Drain noise on RS-485 line' },
      { group: 'RS-485 Query', trigger: 'before_poll', action: 'uart_send', payload: 'hex:01 03 00 00 00 02', append_crc: 'modbus_crc16', notes: 'Send FC03 query with auto Modbus CRC-16' },
      { group: 'RS-485 Query', trigger: 'before_poll', action: 'uart_expect', payload: 'hex:01 03', duration_ms: 250, retry_count: 2, retry_delay_ms: 50, on_fail: 'retry_group', notes: 'Expect slave 1 FC03 reply' },
    ],
  },
  {
    id: 'i2c_init_ready',
    label: 'I2C Init + Status Bit Poll',
    desc: 'Writes config register on boot and checks a masked DRDY bit before each poll.',
    pins: [
      { role: 'sda', mode: 'i2c_sda' },
      { role: 'scl', mode: 'i2c_scl' },
    ],
    steps: [
      { group: 'I2C Init', trigger: 'on_init', action: 'i2c_write', bus_addr: '0x4C', bus_reg: '0x03', payload: 'hex:00', notes: 'Write control register on boot' },
      { group: 'I2C Ready', trigger: 'before_poll', action: 'i2c_read_expect', bus_addr: '0x4C', bus_reg: '0x02', read_len: 1, payload: 'hex:80', bus_mask: 'hex:80', retry_count: 3, retry_delay_ms: 25, on_fail: 'skip_poll', notes: 'Poll status bit 7 (0x80) until ready' },
    ],
  },
  {
    id: 'uart_rx_responder',
    label: 'UART Prompt Auto-Responder',
    desc: 'Watches unsolicited UART bytes from a consumer board and replies with ACK.',
    pins: [
      { role: 'uart_tx', mode: 'uart_tx' },
      { role: 'uart_rx', mode: 'uart_rx' },
    ],
    steps: [
      { group: 'UART Reply', trigger: 'on_uart_rx', trigger_payload: 'RDY', debounce_ms: 100, action: 'delay_ms', duration_ms: 5, notes: 'Short turnaround delay after prompt' },
      { group: 'UART Reply', trigger: 'on_uart_rx', trigger_payload: 'RDY', debounce_ms: 100, action: 'uart_send', payload: 'ACK\\r\\n', notes: 'Reply ACK to consumer board prompt' },
    ],
  },
  {
    id: 'periodic_heartbeat',
    label: 'Periodic Keepalive Ping',
    desc: 'Sends a keepalive heartbeat every 5s so watchdog-strict boards stay unlocked.',
    pins: [
      { role: 'uart_tx', mode: 'uart_tx' },
      { role: 'uart_rx', mode: 'uart_rx' },
    ],
    steps: [
      { group: 'Heartbeat', trigger: 'periodic', interval_ms: 5000, action: 'uart_send', payload: 'PING\\r\\n', notes: 'Periodic keepalive command' },
      { group: 'Heartbeat', trigger: 'periodic', interval_ms: 5000, action: 'uart_expect', payload: 'PONG', duration_ms: 250, on_fail: 'continue', notes: 'Verify board heartbeat reply' },
    ],
  },
  {
    id: 'command_latch',
    label: 'Setpoint Latch Strobe',
    desc: 'Pulses a LATCH / STROBE pin HIGH after every setpoint change.',
    pins: [{ role: 'latch', mode: 'digital_out' }],
    steps: [
      { group: 'Latch', trigger: 'after_command', action: 'pin_pulse_high', pin_role: 'latch', duration_ms: 10, notes: 'Commit updated setpoint into target latch' },
    ],
  },
];

export const HandshakeSequenceEditor: React.FC<HandshakeSequenceEditorProps> = ({
  steps,
  pins,
  serial,
  spiSlave,
  boardType = 'pico_w',
  occupiedGpios,
  onChangeSteps,
  onChangeSerial,
  onChangeSpiSlave,
  onEnsurePins,
  onApplyImportedCode,
  canRunTest = false,
  deviceOnline = false,
  onRunTest,
}) => {
  const [open, setOpen] = useState(steps.length > 0 || Boolean(spiSlave?.enabled));
  const [showPresets, setShowPresets] = useState(steps.length === 0 && !spiSlave?.enabled);
  const [showSerial, setShowSerial] = useState(Boolean(serial && Object.values(serial).some((v) => v != null && v !== false && v !== '')));
  const [showSpiSlave, setShowSpiSlave] = useState(Boolean(spiSlave?.enabled));
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [filterTrigger, setFilterTrigger] = useState<string>('all');
  const [testTrigger, setTestTrigger] = useState<string>('all');
  const [testGroup, setTestGroup] = useState<string>('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<HandshakeTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const digitalInPins = pins.filter((p) => p.mode === 'digital_in');
  const adcPins = pins.filter((p) => p.mode === 'adc' || p.mode === 'adc_ac_rms' || p.mode === 'adc_4_20ma');
  const hasUartPins = pins.some((p) => p.mode === 'uart_tx' || p.mode === 'uart_rx');
  const hasI2cPins = pins.some((p) => p.mode === 'i2c_sda') && pins.some((p) => p.mode === 'i2c_scl');
  const hasSpiPins = pins.some((p) => p.mode === 'spi_sck');

  const existingGroups = useMemo(() => {
    const set = new Set<string>();
    for (const s of steps) {
      if (s.group && s.group.trim()) set.add(s.group.trim());
    }
    return Array.from(set);
  }, [steps]);

  const appendSteps = (
    requiredPins: Array<{ role: string; mode: string; pull?: PinBinding['pull'] }>,
    newSteps: Array<Omit<HandshakeStep, 'id'>>,
    serialPatch?: Partial<HandshakeSerialConfig>,
  ) => {
    if (requiredPins.length > 0) onEnsurePins(requiredPins);
    if (serialPatch && onChangeSerial) {
      onChangeSerial({ ...(serial ?? {}), ...serialPatch });
      setShowSerial(true);
    }
    const created = newSteps.map((s) => ({ enabled: true, ...s, id: makeHandshakeId() }));
    onChangeSteps([...steps, ...created]);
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

  const duplicateStep = (idx: number) => {
    const src = steps[idx];
    if (!src) return;
    const copy: HandshakeStep = { ...src, id: makeHandshakeId() };
    const next = [...steps];
    next.splice(idx + 1, 0, copy);
    onChangeSteps(next);
  };

  const insertFollowUpStep = (idx: number) => {
    const src = steps[idx];
    if (!src) return;
    const follow: HandshakeStep = {
      id: makeHandshakeId(),
      enabled: true,
      group: src.group ?? null,
      trigger: src.trigger,
      trigger_pin_role: src.trigger === 'on_pin_trigger' ? src.trigger_pin_role ?? null : null,
      trigger_edge: src.trigger === 'on_pin_trigger' ? src.trigger_edge ?? 'rising' : null,
      trigger_payload: src.trigger === 'on_uart_rx' ? src.trigger_payload ?? null : null,
      debounce_ms: src.debounce_ms ?? null,
      interval_ms: src.trigger === 'periodic' ? src.interval_ms ?? 5000 : null,
      condition: 'always',
      action: actionIsUart(src.action) ? 'uart_expect' : 'delay_ms',
      duration_ms: actionIsUart(src.action) ? 300 : 50,
      payload: actionIsUart(src.action) ? 'OK\\r\\n' : null,
      on_fail: 'continue',
      notes: '',
    };
    const next = [...steps];
    next.splice(idx + 1, 0, follow);
    onChangeSteps(next);
  };

  const removeStep = (idx: number) => {
    onChangeSteps(steps.filter((_, i) => i !== idx));
  };

  const updateSerial = (patch: Partial<HandshakeSerialConfig>) => {
    if (!onChangeSerial) return;
    onChangeSerial({ ...(serial ?? {}), ...patch });
  };

  const setAllCollapsed = (collapsed: boolean) => {
    const next: Record<string, boolean> = {};
    for (const s of steps) next[s.id] = collapsed;
    setCollapsedIds(next);
  };

  const handleRunLiveTest = async (overrideTrigger?: string) => {
    if (!onRunTest) return;
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const trig = overrideTrigger ?? testTrigger;
      const res = await onRunTest({
        trigger: trig,
        group: trig === 'spi_slave' ? null : (testGroup || null),
      });
      setTestResult(res);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Handshake test failed');
    } finally {
      setTesting(false);
    }
  };

  const visibleEntries = steps
    .map((step, idx) => ({ step, idx }))
    .filter(({ step }) => filterTrigger === 'all' || step.trigger === filterTrigger);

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
          <span>
            Hardware Handshake &amp; Init Sequences ({steps.length}
            {spiSlave?.enabled ? ` · SPI Slave ${spiSlave.rules.length}R` : ''})
          </span>
        </button>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {open && onApplyImportedCode && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11, borderColor: 'var(--accent)', color: 'var(--accent)' }}
              onClick={() => setImportModalOpen(true)}
              title="Upload or paste Pico C, Arduino .ino, ESP-IDF, or MicroPython handshake code to auto-convert & slot pins"
            >
              <FileCode2 size={11} /> Import Code (.c/.ino/.py)
            </button>
          )}
          {open && onChangeSpiSlave && (
            <button
              type="button"
              className={`btn btn-sm ${showSpiSlave || spiSlave?.enabled ? 'btn-primary' : ''}`}
              style={{ fontSize: 11 }}
              onClick={() => setShowSpiSlave((v) => !v)}
            >
              <Cpu size={11} /> SPI Slave Responder
            </button>
          )}
          {open && onChangeSerial && (
            <button
              type="button"
              className={`btn btn-sm ${showSerial ? 'btn-primary' : ''}`}
              style={{ fontSize: 11 }}
              onClick={() => setShowSerial((v) => !v)}
            >
              <Settings2 size={11} /> Serial / RS-485 Framing
            </button>
          )}
          {open && (
            <button
              type="button"
              className={`btn btn-sm ${showPresets ? 'btn-primary' : ''}`}
              style={{ fontSize: 11 }}
              onClick={() => setShowPresets((v) => !v)}
            >
              <Sparkles size={11} /> Protocol Presets
            </button>
          )}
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
      </div>

      {!open && steps.length === 0 && (
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          Optional: chain GPIO wake/reset/open-drain/clock pulses, ADC/CTS/DRDY waits, conditional recovery steps, UART/RS-485 CRC commands, or I2C/SPI register handshakes for picky consumer &amp; industrial boards.
        </div>
      )}

      {open && (
        <>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
            Build chained MCU-local sequences with <strong>conditions</strong>, <strong>retries / group restarts</strong>,{' '}
            <strong>abort / skip-poll</strong> policies, <strong>microsecond timing</strong>, <strong>UART/RS-485 framing</strong>, and{' '}
            <strong>I2C / SPI bus ops</strong>. All delays &amp; waits feed the hardware watchdog safely (up to 10 s/step).
          </div>

          {/* Always-On Hardware SPI Slave Responder */}
          {showSpiSlave && onChangeSpiSlave && (
            <SpiSlaveResponderPanel
              value={spiSlave ?? null}
              pins={pins}
              boardType={boardType}
              onChange={onChangeSpiSlave}
              onEnsurePins={onEnsurePins}
              canRunTest={canRunTest}
              deviceOnline={deviceOnline}
              onTestSpiSlave={() => {
                setTestTrigger('spi_slave');
                void handleRunLiveTest('spi_slave');
              }}
            />
          )}

          {/* Serial / UART Framing & Flow Control Panel */}
          {showSerial && onChangeSerial && (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-card)',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                  Serial / UART Framing, RS-485 DE/RE &amp; Hardware Flow Control
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ fontSize: 10.5 }}
                  onClick={() => {
                    onChangeSerial(null);
                    setShowSerial(false);
                  }}
                >
                  Reset to Auto
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 7 }}>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>Baud Rate</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11.5 }}
                    value={serial?.baud_rate ?? ''}
                    onChange={(e) =>
                      updateSerial({ baud_rate: e.target.value ? Number(e.target.value) : null })
                    }
                  >
                    <option value="">Auto (board default)</option>
                    {[1200, 2400, 4800, 9600, 14400, 19200, 38400, 57600, 115200, 230400].map((b) => (
                      <option key={b} value={b}>
                        {b} bps
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>Data Bits</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11.5 }}
                    value={serial?.data_bits ?? 8}
                    onChange={(e) => updateSerial({ data_bits: Number(e.target.value) as 7 | 8 })}
                  >
                    <option value={8}>8 bits</option>
                    <option value={7}>7 bits</option>
                  </select>
                </div>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>Parity</label>
                  <select
                    className="select"
                    style={{ fontSize: 11.5 }}
                    value={serial?.parity ?? 'none'}
                    onChange={(e) =>
                      updateSerial({ parity: e.target.value as 'none' | 'even' | 'odd' })
                    }
                  >
                    <option value="none">None (N)</option>
                    <option value="even">Even (E)</option>
                    <option value="odd">Odd (O)</option>
                  </select>
                </div>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>Stop Bits</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11.5 }}
                    value={serial?.stop_bits ?? 1}
                    onChange={(e) => updateSerial({ stop_bits: Number(e.target.value) as 1 | 2 })}
                  >
                    <option value={1}>1 stop bit</option>
                    <option value={2}>2 stop bits</option>
                  </select>
                </div>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>RS-485 DE/RE Pin</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11.5 }}
                    value={serial?.de_re_pin_role ?? ''}
                    onChange={(e) => updateSerial({ de_re_pin_role: e.target.value || null })}
                  >
                    <option value="">None / Auto</option>
                    {pins
                      .filter((p) => p.mode === 'digital_out')
                      .map((p) => (
                        <option key={`de-${p.role}`} value={p.role}>
                          {p.role} (GP{p.gpio})
                        </option>
                      ))}
                  </select>
                </div>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>DE/RE Guard (µs)</label>
                  <input
                    type="number"
                    min={20}
                    max={5000}
                    className="input mono"
                    style={{ fontSize: 11.5 }}
                    value={serial?.de_re_turnaround_us ?? 120}
                    onChange={(e) =>
                      updateSerial({
                        de_re_turnaround_us: Math.min(5000, Math.max(20, Number(e.target.value) || 120)),
                      })
                    }
                  />
                </div>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>CTS Input Pin</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11.5 }}
                    value={serial?.cts_pin_role ?? ''}
                    onChange={(e) => updateSerial({ cts_pin_role: e.target.value || null })}
                  >
                    <option value="">None</option>
                    {digitalInPins.map((p) => (
                      <option key={`cts-${p.role}`} value={p.role}>
                        {p.role} (GP{p.gpio})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ gap: 3 }}>
                  <label style={{ fontSize: 10.5 }}>RTS Output Pin</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11.5 }}
                    value={serial?.rts_pin_role ?? ''}
                    onChange={(e) => updateSerial({ rts_pin_role: e.target.value || null })}
                  >
                    <option value="">None</option>
                    {pins
                      .filter((p) => p.mode === 'digital_out')
                      .map((p) => (
                        <option key={`rts-${p.role}`} value={p.role}>
                          {p.role} (GP{p.gpio})
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 11, color: 'var(--text-secondary)' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={serial?.cts_active_low ?? true}
                    onChange={(e) => updateSerial({ cts_active_low: e.target.checked })}
                  />
                  CTS Active-LOW
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={serial?.rts_active_low ?? true}
                    onChange={(e) => updateSerial({ rts_active_low: e.target.checked })}
                  />
                  RTS Active-LOW
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(serial?.invert_tx)}
                    onChange={(e) => updateSerial({ invert_tx: e.target.checked })}
                  />
                  Invert TX
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(serial?.invert_rx)}
                    onChange={(e) => updateSerial({ invert_rx: e.target.checked })}
                  />
                  Invert RX
                </label>
              </div>
            </div>
          )}

          {/* Multi-Step Protocol Chain Presets */}
          {showPresets && (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-card)',
                padding: 9,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                Multi-Step Protocol Chain Presets (auto-binds missing GPIOs):
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 6,
                }}
              >
                {PROTOCOL_PRESETS.map((pr) => (
                  <button
                    key={pr.id}
                    type="button"
                    className="btn btn-sm"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      textAlign: 'left',
                      gap: 2,
                      padding: '6px 8px',
                      height: 'auto',
                    }}
                    onClick={() => appendSteps(pr.pins, pr.steps, pr.serialPatch)}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)' }}>
                      + {pr.label} ({pr.steps.length} steps)
                    </span>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.3 }}>
                      {pr.desc}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Quick single-step add bar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)', marginRight: 2 }}>Quick Add:</span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps([{ role: 'enable', mode: 'digital_out' }], [
                  { trigger: 'on_init', action: 'pin_high', pin_role: 'enable', notes: 'Assert enable HIGH' },
                ])
              }
            >
              + GPIO Drive
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps([{ role: 'ready', mode: 'digital_in', pull: 'pull_up' }], [
                  { trigger: 'before_poll', action: 'wait_pin_high', pin_role: 'ready', duration_ms: 250, on_fail: 'skip_poll', notes: 'Wait for Ready / CTS / DRDY' },
                ])
              }
            >
              + Wait Pin / ADC
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps([], [
                  { trigger: 'on_init', action: 'delay_ms', duration_ms: 100, notes: 'Wait for board startup' },
                ])
              }
            >
              + Delay (ms/µs)
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps([{ role: 'clk', mode: 'digital_out' }], [
                  { trigger: 'on_init', action: 'pin_clock_pulses', pin_role: 'clk', repeat_count: 8, duration_us: 50, notes: 'Bit-banged clock burst' },
                ])
              }
            >
              + Clock Pulses
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps([], [
                  { trigger: 'on_init', action: 'uart_send', payload: '*IDN?\\n', append_crc: 'none', notes: 'Send UART command' },
                ])
              }
            >
              + UART TX
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps([], [
                  { trigger: 'on_init', action: 'uart_expect', payload: 'OK\\r\\n', duration_ms: 300, on_fail: 'abort', notes: 'Expect UART reply' },
                ])
              }
            >
              + UART Expect
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps([], [
                  { trigger: 'on_init', action: 'i2c_write', bus_addr: '0x4C', bus_reg: '0x03', payload: 'hex:00', notes: 'I2C register write' },
                ])
              }
            >
              + I2C Step
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11 }}
              onClick={() =>
                appendSteps(
                  [
                    { role: 'spi_sck', mode: 'spi_sck' },
                    { role: 'spi_mosi', mode: 'spi_mosi' },
                    { role: 'spi_miso', mode: 'spi_miso' },
                    { role: 'spi_cs', mode: 'spi_cs' },
                  ],
                  [
                    { trigger: 'on_init', action: 'spi_transfer', pin_role: 'spi_cs', bus_addr: '0', payload: 'hex:9F 00', read_len: 2, notes: 'SPI init transfer' },
                  ],
                )
              }
            >
              + SPI Transfer
            </button>
          </div>

          {/* Filter & Collapse Toolbar for long chains */}
          {steps.length > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 6,
                paddingTop: 2,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>View:</span>
                <select
                  className="select"
                  style={{ fontSize: 11, padding: '3px 7px', width: 'auto' }}
                  value={filterTrigger}
                  onChange={(e) => setFilterTrigger(e.target.value)}
                >
                  <option value="all">All Triggers ({steps.length})</option>
                  {(Object.keys(TRIGGER_LABELS) as HandshakeTrigger[])
                    .filter((k) => steps.some((s) => s.trigger === k))
                    .map((k) => (
                      <option key={k} value={k}>
                        {TRIGGER_LABELS[k]} ({steps.filter((s) => s.trigger === k).length})
                      </option>
                    ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ fontSize: 10.5 }}
                  onClick={() => setAllCollapsed(false)}
                >
                  Expand All
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ fontSize: 10.5 }}
                  onClick={() => setAllCollapsed(true)}
                >
                  Collapse All
                </button>
              </div>
            </div>
          )}

          {/* Datalist for shared sequence group names */}
          <datalist id="mcuhive-hs-groups">
            {existingGroups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>

          {steps.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '4px 0' }}>
              No handshake steps defined yet. Pick a multi-step Protocol Preset or Quick Add button above.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {visibleEntries.map(({ step, idx }) => {
                const collapsed = Boolean(collapsedIds[step.id]);
                const enabled = step.enabled !== false;
                const needsPin = actionNeedsPin(step.action);
                const needsDurMs = actionNeedsDurationMs(step.action);
                const supportsUs = actionSupportsUs(step.action);
                const useUs = step.action === 'delay_us' || (supportsUs && (step.duration_us ?? 0) > 0);
                const needsPayload = actionNeedsPayload(step.action);
                const isUart = actionIsUart(step.action);
                const isI2c = actionIsI2c(step.action);
                const isSpi = actionIsSpi(step.action);
                const needsAdc =
                  step.action === 'wait_adc_above' || step.action === 'wait_adc_below';
                const condNeedsPin =
                  step.condition === 'if_pin_high' ||
                  step.condition === 'if_pin_low' ||
                  step.condition === 'if_adc_above' ||
                  step.condition === 'if_adc_below';
                const condNeedsThreshold =
                  step.condition === 'if_adc_above' || step.condition === 'if_adc_below';

                const boundPinRoles = pins.map((p) => p.role);
                const pinUnbound =
                  needsPin &&
                  step.action !== 'spi_transfer' &&
                  step.pin_role &&
                  !boundPinRoles.includes(step.pin_role);
                const uartWarning = (isUart || step.trigger === 'on_uart_rx') && !hasUartPins;
                const i2cWarning = isI2c && !hasI2cPins;
                const spiWarning = isSpi && !hasSpiPins;

                return (
                  <div
                    key={step.id}
                    style={{
                      border: `1px ${enabled ? 'solid' : 'dashed'} var(--border)`,
                      opacity: enabled ? 1 : 0.58,
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-card)',
                      padding: 9,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    {/* Compact Step Header */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0, flex: 1 }}>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          style={{ width: 22, height: 22 }}
                          onClick={() =>
                            setCollapsedIds((prev) => ({ ...prev, [step.id]: !collapsed }))
                          }
                          title={collapsed ? 'Expand step' : 'Collapse step'}
                        >
                          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        </button>
                        <input
                          type="checkbox"
                          checked={enabled}
                          title="Enable / disable step"
                          onChange={(e) => updateStep(idx, { enabled: e.target.checked })}
                        />
                        <span
                          className="tag mono"
                          style={{
                            fontSize: 10,
                            color: 'var(--accent)',
                            borderColor: 'var(--accent)',
                          }}
                        >
                          #{idx + 1}
                        </span>
                        <span
                          className="mono"
                          style={{
                            fontSize: 11,
                            color: 'var(--text-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={formatHandshakeStepSummary(step)}
                        >
                          {formatHandshakeStepSummary(step)}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 3, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          title="Add follow-up step in this sequence"
                          onClick={() => insertFollowUpStep(idx)}
                        >
                          <Plus size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          title="Duplicate step"
                          onClick={() => duplicateStep(idx)}
                        >
                          <Copy size={11} />
                        </button>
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

                    {!collapsed && (
                      <>
                        {/* Row 1: Sequence Group, Trigger & Condition */}
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                            gap: 7,
                          }}
                        >
                          <div className="field" style={{ gap: 3 }}>
                            <label style={{ fontSize: 10.5 }}>Sequence Group (optional)</label>
                            <input
                              list="mcuhive-hs-groups"
                              className="input"
                              style={{ fontSize: 11.5 }}
                              value={step.group ?? ''}
                              onChange={(e) => updateStep(idx, { group: e.target.value || null })}
                              placeholder="e.g. Wake, Boot Init"
                            />
                          </div>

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
                                  trigger_payload:
                                    nextTrig === 'on_uart_rx' ? step.trigger_payload ?? '' : null,
                                  interval_ms:
                                    nextTrig === 'periodic' ? step.interval_ms ?? 5000 : null,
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
                            <label style={{ fontSize: 10.5 }}>Condition / Branch Guard</label>
                            <select
                              className="select"
                              style={{ fontSize: 11.5 }}
                              value={step.condition ?? 'always'}
                              onChange={(e) => {
                                const nextCond = e.target.value as HandshakeCondition;
                                updateStep(idx, {
                                  condition: nextCond,
                                  condition_pin_role:
                                    nextCond === 'if_pin_high' || nextCond === 'if_pin_low'
                                      ? step.condition_pin_role ?? digitalInPins[0]?.role ?? pins[0]?.role ?? null
                                      : nextCond === 'if_adc_above' || nextCond === 'if_adc_below'
                                        ? step.condition_pin_role ?? adcPins[0]?.role ?? pins[0]?.role ?? null
                                        : null,
                                  condition_threshold:
                                    nextCond === 'if_adc_above' || nextCond === 'if_adc_below'
                                      ? step.condition_threshold ?? 2.0
                                      : step.condition_threshold ?? null,
                                });
                              }}
                            >
                              {(Object.keys(CONDITION_LABELS) as HandshakeCondition[]).map((k) => (
                                <option key={k} value={k}>
                                  {CONDITION_LABELS[k]}
                                </option>
                              ))}
                            </select>
                          </div>

                          {condNeedsPin && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Condition Pin</label>
                              <select
                                className="select mono"
                                style={{ fontSize: 11.5 }}
                                value={step.condition_pin_role ?? ''}
                                onChange={(e) =>
                                  updateStep(idx, { condition_pin_role: e.target.value || null })
                                }
                              >
                                <option value="">-- select pin --</option>
                                {pins.map((p) => (
                                  <option key={`cond-${p.role}-${p.gpio}`} value={p.role}>
                                    {p.role} (GP{p.gpio} · {p.mode})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {condNeedsThreshold && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>ADC Threshold (V)</label>
                              <input
                                type="number"
                                step={0.05}
                                min={0}
                                max={3.3}
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.condition_threshold ?? 2.0}
                                onChange={(e) =>
                                  updateStep(idx, { condition_threshold: Number(e.target.value) || 0 })
                                }
                              />
                            </div>
                          )}
                        </div>

                        {/* Trigger-specific fields */}
                        {step.trigger === 'on_pin_trigger' && (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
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
                                  updateStep(idx, { trigger_pin_role: e.target.value || null })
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
                              <label style={{ fontSize: 10.5 }}>Edge or Level Mode</label>
                              <select
                                className="select"
                                style={{ fontSize: 11.5 }}
                                value={step.trigger_edge ?? 'rising'}
                                onChange={(e) =>
                                  updateStep(idx, { trigger_edge: e.target.value as HandshakeEdge })
                                }
                              >
                                <option value="rising">Rising Edge (LOW → HIGH)</option>
                                <option value="falling">Falling Edge (HIGH → LOW)</option>
                                <option value="any">Any Edge Change</option>
                                <option value="high">While Level HIGH</option>
                                <option value="low">While Level LOW</option>
                              </select>
                            </div>
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Debounce / Cooldown (ms)</label>
                              <input
                                type="number"
                                min={0}
                                max={60000}
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.debounce_ms ?? 0}
                                onChange={(e) =>
                                  updateStep(idx, { debounce_ms: Math.max(0, Number(e.target.value) || 0) })
                                }
                              />
                            </div>
                          </div>
                        )}

                        {step.trigger === 'on_uart_rx' && (
                          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 7 }}>
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>
                                Match Incoming UART Pattern (blank = any bytes; supports <code>\r\n</code> / <code>hex:...</code>)
                              </label>
                              <input
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.trigger_payload ?? ''}
                                onChange={(e) => updateStep(idx, { trigger_payload: e.target.value })}
                                placeholder="e.g. RDY  or  hex:AA 55"
                              />
                            </div>
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Cooldown (ms)</label>
                              <input
                                type="number"
                                min={0}
                                max={60000}
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.debounce_ms ?? 100}
                                onChange={(e) =>
                                  updateStep(idx, { debounce_ms: Math.max(0, Number(e.target.value) || 0) })
                                }
                              />
                            </div>
                          </div>
                        )}

                        {step.trigger === 'periodic' && (
                          <div className="field" style={{ gap: 3, maxWidth: 220 }}>
                            <label style={{ fontSize: 10.5 }}>Repeat Interval (ms, min 200)</label>
                            <input
                              type="number"
                              min={200}
                              max={3600000}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={step.interval_ms ?? 5000}
                              onChange={(e) =>
                                updateStep(idx, { interval_ms: Math.max(200, Number(e.target.value) || 5000) })
                              }
                            />
                          </div>
                        )}

                        {/* Row 2: Action & Action Parameters */}
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                            gap: 7,
                          }}
                        >
                          <div className="field" style={{ gap: 3 }}>
                            <label style={{ fontSize: 10.5 }}>Action</label>
                            <select
                              className="select"
                              style={{ fontSize: 11.5 }}
                              value={step.action}
                              onChange={(e) => {
                                const nextAct = e.target.value as HandshakeAction;
                                updateStep(idx, {
                                  action: nextAct,
                                  pin_role: actionNeedsPin(nextAct)
                                    ? step.pin_role ||
                                      (nextAct.startsWith('wait_adc')
                                        ? adcPins[0]?.role ?? pins[0]?.role ?? null
                                        : pins[0]?.role ?? null)
                                    : null,
                                  duration_ms: actionNeedsDurationMs(nextAct)
                                    ? step.duration_ms ?? (nextAct === 'uart_expect' ? 300 : 50)
                                    : null,
                                  duration_us:
                                    nextAct === 'delay_us'
                                      ? step.duration_us ?? 500
                                      : nextAct === 'pin_clock_pulses'
                                        ? step.duration_us ?? 50
                                        : null,
                                  repeat_count:
                                    nextAct === 'pin_clock_pulses' ? step.repeat_count ?? 8 : null,
                                  condition_threshold:
                                    nextAct === 'wait_adc_above'
                                      ? 2.5
                                      : nextAct === 'wait_adc_below'
                                        ? 0.5
                                        : step.condition_threshold ?? null,
                                  pin_pull: nextAct === 'pin_high_z' ? step.pin_pull ?? 'pull_up' : null,
                                  payload: actionNeedsPayload(nextAct) ? step.payload ?? '' : null,
                                  bus_addr:
                                    nextAct.startsWith('i2c_')
                                      ? step.bus_addr ?? '0x4C'
                                      : nextAct === 'spi_transfer'
                                        ? step.bus_addr ?? '0'
                                        : null,
                                  read_len:
                                    nextAct === 'i2c_read_expect' || nextAct === 'spi_transfer'
                                      ? step.read_len ?? 1
                                      : null,
                                });
                              }}
                            >
                              {ACTION_GROUPS.map((grp) => (
                                <optgroup key={grp.label} label={grp.label}>
                                  {grp.actions.map((a) => (
                                    <option key={a.value} value={a.value}>
                                      {a.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          </div>

                          {needsPin && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>
                                {isSpi ? 'CS Pin Role (optional)' : 'Target Pin Role'}
                              </label>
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
                                <option value="">
                                  {isSpi ? 'Auto (bound spi_cs)' : '-- select bound pin --'}
                                </option>
                                {pins.map((p) => (
                                  <option key={`${p.role}-${p.gpio}`} value={p.role}>
                                    {p.role} (GP{p.gpio} · {p.mode})
                                  </option>
                                ))}
                                {pinUnbound && step.pin_role && (
                                  <option value={step.pin_role}>{step.pin_role} (unbound!)</option>
                                )}
                              </select>
                            </div>
                          )}

                          {step.action === 'pin_high_z' && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Input Pull Resistor</label>
                              <select
                                className="select"
                                style={{ fontSize: 11.5 }}
                                value={step.pin_pull ?? 'none'}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    pin_pull: e.target.value as 'none' | 'pull_up' | 'pull_down',
                                  })
                                }
                              >
                                <option value="none">Floating (No Pull)</option>
                                <option value="pull_up">Internal Pull-Up</option>
                                <option value="pull_down">Internal Pull-Down</option>
                              </select>
                            </div>
                          )}

                          {step.action === 'pin_clock_pulses' && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Pulse Count (1–256)</label>
                              <input
                                type="number"
                                min={1}
                                max={256}
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.repeat_count ?? 8}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    repeat_count: Math.min(256, Math.max(1, Number(e.target.value) || 8)),
                                  })
                                }
                              />
                            </div>
                          )}

                          {needsAdc && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Voltage Threshold (V)</label>
                              <input
                                type="number"
                                step={0.05}
                                min={0}
                                max={3.3}
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.condition_threshold ?? 2.5}
                                onChange={(e) =>
                                  updateStep(idx, { condition_threshold: Number(e.target.value) || 0 })
                                }
                              />
                            </div>
                          )}

                          {(needsDurMs || supportsUs) && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span>
                                  {step.action.startsWith('wait_') || step.action === 'uart_expect'
                                    ? 'Timeout (ms, max 10000)'
                                    : step.action === 'pin_clock_pulses'
                                      ? `Half-Period (${useUs ? 'µs' : 'ms'})`
                                      : `Duration (${useUs ? 'µs' : 'ms'})`}
                                </span>
                                {supportsUs && step.action !== 'delay_us' && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost"
                                    style={{ fontSize: 9.5, padding: '0 4px', height: 16 }}
                                    onClick={() =>
                                      updateStep(
                                        idx,
                                        useUs
                                          ? { duration_us: null, duration_ms: Math.max(1, Math.round((step.duration_us ?? 1000) / 1000)) }
                                          : { duration_us: Math.min(50000, (step.duration_ms ?? 1) * 1000) },
                                      )
                                    }
                                  >
                                    Switch to {useUs ? 'ms' : 'µs'}
                                  </button>
                                )}
                              </label>
                              {useUs ? (
                                <input
                                  type="number"
                                  min={1}
                                  max={50000}
                                  className="input mono"
                                  style={{ fontSize: 11.5 }}
                                  value={step.duration_us ?? 500}
                                  onChange={(e) =>
                                    updateStep(idx, {
                                      duration_us: Math.min(50000, Math.max(1, Number(e.target.value) || 50)),
                                    })
                                  }
                                />
                              ) : (
                                <input
                                  type="number"
                                  min={1}
                                  max={10000}
                                  className="input mono"
                                  style={{ fontSize: 11.5 }}
                                  value={step.duration_ms ?? 50}
                                  onChange={(e) =>
                                    updateStep(idx, {
                                      duration_ms: Math.min(10000, Math.max(1, Number(e.target.value) || 50)),
                                    })
                                  }
                                />
                              )}
                            </div>
                          )}

                          {step.action === 'uart_send' && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Append Checksum / CRC</label>
                              <select
                                className="select"
                                style={{ fontSize: 11.5 }}
                                value={step.append_crc ?? 'none'}
                                onChange={(e) =>
                                  updateStep(idx, { append_crc: e.target.value as HandshakeCrcMode })
                                }
                              >
                                {(Object.keys(CRC_LABELS) as HandshakeCrcMode[]).map((k) => (
                                  <option key={k} value={k}>
                                    {CRC_LABELS[k]}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {isI2c && (
                            <>
                              <div className="field" style={{ gap: 3 }}>
                                <label style={{ fontSize: 10.5 }}>I2C Address (hex)</label>
                                <input
                                  className="input mono"
                                  style={{ fontSize: 11.5 }}
                                  value={step.bus_addr ?? '0x4C'}
                                  onChange={(e) => updateStep(idx, { bus_addr: e.target.value })}
                                  placeholder="0x4C"
                                />
                              </div>
                              <div className="field" style={{ gap: 3 }}>
                                <label style={{ fontSize: 10.5 }}>Register (optional hex)</label>
                                <input
                                  className="input mono"
                                  style={{ fontSize: 11.5 }}
                                  value={step.bus_reg ?? ''}
                                  onChange={(e) => updateStep(idx, { bus_reg: e.target.value || null })}
                                  placeholder="e.g. 0x02"
                                />
                              </div>
                            </>
                          )}

                          {isSpi && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>SPI Mode (CPOL/CPHA)</label>
                              <select
                                className="select mono"
                                style={{ fontSize: 11.5 }}
                                value={step.bus_addr ?? '0'}
                                onChange={(e) => updateStep(idx, { bus_addr: e.target.value })}
                              >
                                <option value="0">Mode 0 (CPOL=0, CPHA=0)</option>
                                <option value="1">Mode 1 (CPOL=0, CPHA=1)</option>
                                <option value="2">Mode 2 (CPOL=1, CPHA=0)</option>
                                <option value="3">Mode 3 (CPOL=1, CPHA=1)</option>
                              </select>
                            </div>
                          )}

                          {(step.action === 'i2c_read_expect' || isSpi) && (
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>Read Length (bytes)</label>
                              <input
                                type="number"
                                min={1}
                                max={64}
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.read_len ?? 1}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    read_len: Math.min(64, Math.max(1, Number(e.target.value) || 1)),
                                  })
                                }
                              />
                            </div>
                          )}
                        </div>

                        {/* Payload / Expect / Bitmask Row */}
                        {needsPayload && (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns:
                                step.action === 'uart_expect' ||
                                step.action === 'i2c_read_expect' ||
                                isSpi
                                  ? 'repeat(auto-fit, minmax(170px, 1fr))'
                                  : '1fr',
                              gap: 7,
                            }}
                          >
                            <div className="field" style={{ gap: 3 }}>
                              <label style={{ fontSize: 10.5 }}>
                                {step.action === 'uart_expect' || step.action === 'i2c_read_expect'
                                  ? 'Expected Bytes (blank = any RX; ASCII escapes or hex:06 0D)'
                                  : 'TX Payload (ASCII escapes like \\r\\n, \\x06, or hex:01 03)'}
                              </label>
                              <input
                                className="input mono"
                                style={{ fontSize: 11.5 }}
                                value={step.payload ?? ''}
                                onChange={(e) => updateStep(idx, { payload: e.target.value })}
                                placeholder={
                                  isI2c || isSpi
                                    ? 'hex:80 00'
                                    : 'e.g. *IDN?\\n  or  hex:06 0D 0A'
                                }
                              />
                            </div>
                            {isSpi && (
                              <div className="field" style={{ gap: 3 }}>
                                <label style={{ fontSize: 10.5 }}>Expected RX (optional)</label>
                                <input
                                  className="input mono"
                                  style={{ fontSize: 11.5 }}
                                  value={step.expect_payload ?? ''}
                                  onChange={(e) =>
                                    updateStep(idx, { expect_payload: e.target.value || null })
                                  }
                                  placeholder="e.g. hex:FF 12 (blank = accept any)"
                                />
                              </div>
                            )}
                            {(step.action === 'uart_expect' ||
                              step.action === 'i2c_read_expect' ||
                              isSpi) && (
                              <div className="field" style={{ gap: 3 }}>
                                <label style={{ fontSize: 10.5 }}>Bitmask (optional hex)</label>
                                <input
                                  className="input mono"
                                  style={{ fontSize: 11.5 }}
                                  value={step.bus_mask ?? ''}
                                  onChange={(e) =>
                                    updateStep(idx, { bus_mask: e.target.value || null })
                                  }
                                  placeholder="e.g. hex:80 (check bit 7 only)"
                                />
                              </div>
                            )}
                          </div>
                        )}

                        {/* Row 3: Flow Control, Retries & Notes */}
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                            gap: 7,
                          }}
                        >
                          <div className="field" style={{ gap: 3 }}>
                            <label style={{ fontSize: 10.5 }}>On Timeout / Failure</label>
                            <select
                              className="select"
                              style={{ fontSize: 11.5 }}
                              value={step.on_fail ?? 'continue'}
                              onChange={(e) => {
                                const nextFail = e.target.value as HandshakeOnFail;
                                updateStep(idx, {
                                  on_fail: nextFail,
                                  retry_count:
                                    nextFail === 'retry_group' && !(step.retry_count ?? 0)
                                      ? 3
                                      : step.retry_count ?? 0,
                                });
                              }}
                            >
                              {(Object.keys(ON_FAIL_LABELS) as HandshakeOnFail[]).map((k) => (
                                <option key={k} value={k}>
                                  {ON_FAIL_LABELS[k]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="field" style={{ gap: 3 }}>
                            <label style={{ fontSize: 10.5 }}>
                              {step.on_fail === 'retry_group' ? 'Group Retries (0–10)' : 'Step Retries (0–10)'}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={10}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={step.retry_count ?? 0}
                              onChange={(e) =>
                                updateStep(idx, {
                                  retry_count: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                                })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 3 }}>
                            <label style={{ fontSize: 10.5 }}>Retry Backoff (ms)</label>
                            <input
                              type="number"
                              min={0}
                              max={5000}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={step.retry_delay_ms ?? 50}
                              onChange={(e) =>
                                updateStep(idx, {
                                  retry_delay_ms: Math.min(5000, Math.max(0, Number(e.target.value) || 0)),
                                })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 3 }}>
                            <label style={{ fontSize: 10.5 }}>Step Notes</label>
                            <input
                              className="input"
                              style={{ fontSize: 11.5 }}
                              value={step.notes ?? ''}
                              onChange={(e) => updateStep(idx, { notes: e.target.value })}
                              placeholder="What this step does on your board"
                            />
                          </div>
                        </div>

                        {/* Inline Wiring Hints */}
                        {pinUnbound && (
                          <div style={{ fontSize: 11, color: 'var(--rose)' }}>
                            Pin role <code className="mono">{step.pin_role}</code> is not assigned in GPIO Pin Assignments above — add or select a bound pin.
                          </div>
                        )}
                        {uartWarning && (
                          <div style={{ fontSize: 11, color: 'var(--amber-text)' }}>
                            Note: No <code>uart_tx</code> / <code>uart_rx</code> pin is assigned yet. Add UART pins above so UART handshake steps can run.
                          </div>
                        )}
                        {i2cWarning && (
                          <div style={{ fontSize: 11, color: 'var(--amber-text)' }}>
                            Note: Add both <code>i2c_sda</code> and <code>i2c_scl</code> pins above to run I2C handshake steps.
                          </div>
                        )}
                        {spiWarning && (
                          <div style={{ fontSize: 11, color: 'var(--amber-text)' }}>
                            Note: Add <code>spi_sck</code> (+ <code>spi_mosi</code> / <code>spi_miso</code> / <code>spi_cs</code>) pins above to run SPI transfers.
                          </div>
                        )}
                        {step.trigger === 'on_pin_trigger' && digitalInPins.length === 0 && (
                          <div style={{ fontSize: 11, color: 'var(--amber-text)' }}>
                            Note: Add at least one <code>digital_in</code> pin above to fire pin-triggered steps.
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Interactive Live Test Runner */}
          {canRunTest && onRunTest && (steps.length > 0 || Boolean(spiSlave?.enabled)) && (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-card)',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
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
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                  Live Handshake Test Console
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <select
                    className="select"
                    style={{ fontSize: 11, padding: '3px 7px', width: 'auto' }}
                    value={testTrigger}
                    onChange={(e) => setTestTrigger(e.target.value)}
                  >
                    <option value="all">Run All Enabled Steps</option>
                    {spiSlave?.enabled && (
                      <option value="spi_slave">Inspect / Test SPI Slave Responder</option>
                    )}
                    {(Object.keys(TRIGGER_LABELS) as HandshakeTrigger[]).map((k) => (
                      <option key={`t-${k}`} value={k}>
                        {TRIGGER_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  {existingGroups.length > 0 && (
                    <select
                      className="select"
                      style={{ fontSize: 11, padding: '3px 7px', width: 'auto' }}
                      value={testGroup}
                      onChange={(e) => setTestGroup(e.target.value)}
                    >
                      <option value="">All Groups</option>
                      {existingGroups.map((g) => (
                        <option key={`g-${g}`} value={g}>
                          Group: {g}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={testing || !deviceOnline}
                    onClick={() => void handleRunLiveTest()}
                    title={
                      deviceOnline
                        ? 'Execute these draft handshake steps live on the connected board now'
                        : 'Board must be online to run a live test'
                    }
                  >
                    <Play size={11} />
                    {testing ? 'Running…' : deviceOnline ? 'Test Handshake Now' : 'Board Offline'}
                  </button>
                </div>
              </div>

              {testError && (
                <div style={{ fontSize: 11.5, color: 'var(--rose)' }}>{testError}</div>
              )}

              {testResult && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5 }}>
                    <span
                      className="tag mono"
                      style={{
                        color: testResult.ok ? 'var(--emerald)' : 'var(--rose)',
                        borderColor: testResult.ok ? 'var(--emerald)' : 'var(--rose)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      {testResult.ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                      {testResult.ok ? 'PASSED' : testResult.aborted ? 'ABORTED' : 'FAILED'} ({testResult.total_ms} ms)
                    </span>
                    {testResult.skip_poll && (
                      <span className="tag mono" style={{ color: 'var(--amber-text)', borderColor: 'var(--amber-text)' }}>
                        SKIP POLL SIGNALED
                      </span>
                    )}
                    {testResult.error && (
                      <span style={{ color: 'var(--rose)' }}>{testResult.error}</span>
                    )}
                  </div>

                  {testResult.steps.length === 0 ? (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      No enabled steps matched the selected trigger/group filter.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {testResult.steps.map((sr, i) => {
                        const statusColor =
                          sr.status === 'ok'
                            ? 'var(--emerald)'
                            : sr.status === 'skipped'
                              ? 'var(--amber-text)'
                              : 'var(--rose)';
                        return (
                          <div
                            key={`${sr.step_id}-${i}`}
                            style={{
                              border: '1px solid var(--border)',
                              borderRadius: 4,
                              padding: '5px 7px',
                              background: 'var(--bg-panel)',
                              fontSize: 11,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 3,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span className="mono" style={{ fontWeight: 600 }}>#{sr.index + 1}</span>
                                <span className="tag mono" style={{ fontSize: 9.5, color: statusColor, borderColor: statusColor }}>
                                  {sr.status.toUpperCase()}
                                </span>
                                <span className="mono">{sr.action}</span>
                                {sr.detail && <span style={{ color: 'var(--text-muted)' }}>· {sr.detail}</span>}
                              </div>
                              <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                                {sr.attempts > 1 ? `${sr.attempts} tries · ` : ''}
                                {sr.duration_ms} ms
                              </span>
                            </div>
                            {(sr.rx_ascii || sr.rx_hex) && (
                              <div
                                className="mono"
                                style={{
                                  fontSize: 10,
                                  color: 'var(--text-secondary)',
                                  background: 'var(--bg-card)',
                                  padding: '3px 6px',
                                  borderRadius: 3,
                                  overflowX: 'auto',
                                }}
                              >
                                {sr.rx_ascii && <span>RX ASCII: &quot;{sr.rx_ascii}&quot;</span>}
                                {sr.rx_ascii && sr.rx_hex && <span> · </span>}
                                {sr.rx_hex && <span>HEX: {sr.rx_hex}</span>}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {importModalOpen && onApplyImportedCode && (
        <HandshakeCodeImportModal
          mode="apply"
          defaultTargetBoardId={boardType}
          occupiedGpios={occupiedGpios}
          onClose={() => setImportModalOpen(false)}
          onApplyToComponent={({ pins: nextPins, steps: nextSteps, serial: nextSer, spiSlave: nextSlv }) => {
            onApplyImportedCode({
              pins: nextPins,
              steps: nextSteps,
              serial: nextSer,
              spiSlave: nextSlv,
            });
            setOpen(true);
            if (nextSlv?.enabled) setShowSpiSlave(true);
            if (nextSer) setShowSerial(true);
          }}
        />
      )}
    </div>
  );
};
