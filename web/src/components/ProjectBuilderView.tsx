import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileUp,
  Flame,
  FolderOpen,
  Globe,
  HardDrive,
  Layers,
  Link2,
  MessageSquarePlus,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Usb,
  Wrench,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  getDefaultRetrofitSelection,
  isMonitorAdcOption,
  supportsDualPathRetrofit,
  type ControlOption,
  type MonitorOption,
} from '../applianceRetrofit';
import {
  getBundledBusProfile,
  getDefaultBundledBusSelection,
  type BundledBusSelection,
} from '../bundledBus';
import {
  buildPatchedStandaloneConfigBinary,
  encodeIntelHex,
  encodeUf2Blocks,
  flashViaUf2OrDaplinkDrive,
  flashViaWebSerialStk500,
  flashViaWebSerialStm32An3155,
  flashViaWebSerialUpdi,
  flashViaWebUsbDfu,
  getBoardFlashInstructions,
  parseIntelHex,
  UF2_FAMILY_IDS,
  type FlashLogEntry,
} from '../browserFlashers';
import {
  generateTargetBoardSpiSlaveCode,
  type ParserHints,
  type ParserRoleHint,
} from '../handshakeCodeImporter';
import {
  ADOPTABLE_BOARDS,
  formatBoardGpioLabel,
  getBoardProfile,
  hasBrowserFlashMethod,
  isStandaloneBoard,
  STANDALONE_BOARDS,
} from '../mcuBoards';
import {
  addCustomPinToTargetPart,
  analyzeBaseCodeProject,
  analyzeCompanionConsolidation,
  applyCatalogInterfaceOptionToPart,
  buildAutoConnectionsToTarget,
  buildProjectDeviceBlueprint,
  consolidateCompanionIntoPrimary,
  createPartFromCatalogItem,
  getCatalogInterfaceKind,
  getNodeSelectablePins,
  inferBusFromPins,
  inferSavedCatalogSelections,
  reconcileProjectConnections,
  refreshAutoConnectionsForTargetPart,
  remapProjectPartsForBoard,
  renameTargetPinOnPartAndConnections,
  rewireConnectionsAfterConsolidation,
  signalFromModeOrPin,
  type CompanionBoardDraft,
  type CompanionLinkBus,
  type DetectedProjectPart,
  type ProjectCodeAnalysis,
} from '../projectCodeImporter';
import type {
  CatalogHardware,
  CommunitySubmission,
  Device,
  DeviceBlueprint,
  ModulePinGuide,
  ProjectAnnotation,
  ProjectAnnotationKind,
  ProjectConnection,
  ProjectWireSignal,
} from '../types';
import { ApplianceOptionGroups } from './ApplianceOptionGroups';
import { BundledBusConfigurator } from './BundledBusConfigurator';
import { CustomCatalogModal } from './CustomCatalogModal';
import { ProjectTopologyDiagram } from './ProjectTopologyDiagram';
import { VisualWiringDiagram } from './VisualWiringDiagram';

interface ProjectBuilderViewProps {
  validGpios: number[];
  devices?: Device[];
  initialSubmission?: CommunitySubmission | null;
  onRefreshCatalog: () => void;
  onCloneToProvision?: (bp: DeviceBlueprint) => void;
  onApplyToAdoptedMcu?: (opts: {
    blueprint: DeviceBlueprint;
    customParts: CatalogHardware[];
    submission?: CommunitySubmission | null;
  }) => void;
  onLoadSubmission?: (sub: CommunitySubmission) => void;
  onInspectCatalogPart?: (catalogId: string, label?: string) => void;
}

const SAMPLE_ARDUINO_PROJECT = `#include <Wire.h>
#include <Adafruit_BME280.h>
#include <Adafruit_SSD1306.h>
#include <Servo.h>

#define PIN_RELAY 7
#define PIN_BTN   8
#define PIN_ADC   A0

Adafruit_BME280 bme;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
Servo ventServo;

void setup() {
  Serial.begin(115200);
  Wire.begin();
  bme.begin(0x76);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  ventServo.attach(9);
  pinMode(PIN_RELAY, OUTPUT);
  pinMode(PIN_BTN, INPUT_PULLUP);
  digitalWrite(PIN_RELAY, LOW);
  delay(20);
  digitalWrite(PIN_RELAY, HIGH);
}

void loop() {
  int raw = analogRead(PIN_ADC);
  delay(500);
}
`;

const SAMPLE_CH32V_SLAVE = `#include "ch32fun.h"
// Standalone $0.10 CH32V003 SPI Slave Handshake Implant (5V or 3.3V native!)
#define PIN_MOSI PC6
#define PIN_MISO PC7
#define PIN_SCK  PC5
#define PIN_CS   PC1
#define CMD_STATUS 0xD7
#define RESPONSE_STATUS 0x8C

void SPI1_IRQHandler(void) __attribute__((interrupt("WCH-Interrupt-fast")));
void SPI1_IRQHandler(void) {
  if (SPI1->STATR & SPI_STATR_RXNE) {
    uint8_t command = SPI1->DATAR;
    if (command == CMD_STATUS) {
      SPI1->DATAR = RESPONSE_STATUS;
    }
  }
}
`;

const SAMPLE_RPI_MAIN = `import time
import serial

# Main Raspberry Pi controller connected via 2-pin Hardware UART (GPIO14 TX / GPIO15 RX)
ser = serial.Serial('/dev/serial0', 115200, timeout=1)

def poll_controller():
    ser.write(b'STATUS\\r\\n')
    line = ser.readline()
    return line
`;

const SAMPLE_ATTINY85_HELPER = `#include <avr/io.h>
#include <avr/interrupt.h>

// ATtiny85 USI SPI Slave Handshake Helper with High-Z (Tri-State) MISO when CS is idle!
// PB0 = DI (MOSI), PB1 = DO (MISO, floated High-Z when CS is HIGH), PB2 = USCK (SCK), PB3 = CS
#define PIN_MOSI PB0
#define PIN_MISO PB1
#define PIN_SCK  PB2
#define PIN_CS   PB3

#define CMD_STATUS 0xD7
#define RESPONSE_STATUS 0x8C

ISR(USI_OVF_vect) {
  uint8_t cmd = USIDR;
  USISR = (1 << USIOIF);
  if (cmd == CMD_STATUS) {
    USIDR = RESPONSE_STATUS;
  } else {
    USIDR = 0x00;
  }
}

int main(void) {
  // MISO starts as INPUT (High-Z) so it does not contend on the shared SPI bus
  DDRB &= ~((1 << PIN_MOSI) | (1 << PIN_MISO) | (1 << PIN_SCK) | (1 << PIN_CS));
  PORTB |= (1 << PIN_CS);
  USICR = (1 << USIOIE) | (1 << USIWM0) | (1 << USICS1);
  sei();
  while (1) {
    if (!(PINB & (1 << PIN_CS))) {
      DDRB |= (1 << PIN_MISO);   // Drive MISO only while CS is active LOW
    } else {
      DDRB &= ~(1 << PIN_MISO);  // Float MISO High-Z while CS is HIGH
      USIDR = 0x00;
    }
  }
}
`;

const PIN_ROLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'spi_mosi', label: 'SPI MOSI (DI)' },
  { value: 'spi_miso', label: 'SPI MISO (DO)' },
  { value: 'spi_sck', label: 'SPI SCK (USCK)' },
  { value: 'spi_cs', label: 'SPI CS / SS' },
  { value: 'uart_tx', label: 'UART TX' },
  { value: 'uart_rx', label: 'UART RX' },
  { value: 'i2c_sda', label: 'I2C SDA' },
  { value: 'i2c_scl', label: 'I2C SCL' },
  { value: 'digital_out', label: 'Digital Output' },
  { value: 'digital_in', label: 'Digital Input' },
  { value: 'adc', label: 'Analog ADC' },
  { value: 'pwm', label: 'PWM Output' },
  { value: 'ignore', label: 'Ignore Pin' },
];

function makeCompanionId(): string {
  return `comp-${Math.random().toString(36).slice(2, 8)}`;
}

function loadInitialSubmissionState(sub?: CommunitySubmission | null): {
  title: string;
  summary: string;
  category: string;
  tagsText: string;
  boardId: string;
  companions: CompanionBoardDraft[];
  connections: ProjectConnection[];
  code: string;
  filename: string;
  parts: DetectedProjectPart[];
  annotations: ProjectAnnotation[];
  customParts: CatalogHardware[];
} {
  if (!sub) {
    return {
      title: '',
      summary: '',
      category: 'Community Builds',
      tagsText: '',
      boardId: 'pico_w',
      companions: [],
      connections: [],
      code: '',
      filename: '',
      parts: [],
      annotations: [],
      customParts: [],
    };
  }
  const bp = sub.payload?.device_blueprint as DeviceBlueprint | undefined;
  const customParts = Array.isArray(sub.payload?.custom_parts)
    ? (sub.payload.custom_parts as CatalogHardware[])
    : [];
  const customById = new Map(customParts.map((c) => [c.id, c]));
  const annotations = Array.isArray(sub.payload?.annotations)
    ? (sub.payload.annotations as ProjectAnnotation[])
    : [];
  const boardId = sub.board_type || bp?.board_type || 'pico_w';
  const rawMetaList = Array.isArray(sub.payload?.builder_parts_meta)
    ? (sub.payload.builder_parts_meta as Array<Record<string, unknown>>)
    : [];
  const metaByName = new Map<string, Record<string, unknown>>();
  for (const m of rawMetaList) {
    if (typeof m.name === 'string') metaByName.set(m.name.trim().toLowerCase(), m);
  }
  const bpComponents = bp?.components ?? [];

  const parts: DetectedProjectPart[] = bpComponents.map((c, idx) => {
    const meta =
      metaByName.get((c.name || '').trim().toLowerCase()) ??
      (rawMetaList.length === bpComponents.length ? rawMetaList[idx] : null) ??
      null;
    const savedId = typeof meta?.id === 'string' && meta.id ? meta.id : `subp-${idx}`;
    const inferredBus =
      (typeof meta?.bus === 'string' ? (meta.bus as DetectedProjectPart['bus']) : null) ??
      inferBusFromPins(c.pins ?? [], c.config);
    const savedGuide = Array.isArray(meta?.activePinGuide)
      ? (meta!.activePinGuide as ModulePinGuide[])
      : Array.isArray(c.config?.pin_guide) && c.config.pin_guide.length > 0
        ? c.config.pin_guide
        : undefined;
    const isCatDev =
      typeof meta?.isCatalogDevice === 'boolean'
        ? meta.isCatalogDevice
        : Boolean(c.catalog_id || (c.catalog_id && customById.has(c.catalog_id)));
    return {
      id: savedId,
      name: c.name,
      hardwareLabel: c.hardware_label,
      kind: c.kind,
      catalogIdHint: c.catalog_id ?? null,
      catalogQuery: c.hardware_label,
      bus: inferredBus,
      pins: c.pins ?? [],
      config: c.config,
      inlineComponents: c.inline_components ?? [],
      confidence: 'high',
      evidence:
        typeof meta?.interfaceLabel === 'string' && meta.interfaceLabel
          ? `Interface: ${meta.interfaceLabel}`
          : 'Loaded from Saved Project',
      customPart: c.catalog_id ? customById.get(c.catalog_id) ?? null : null,
      originBoardId: boardId,
      isCatalogDevice: isCatDev,
      activePinGuide: savedGuide,
      bundledBusSelection: (meta?.bundledBusSelection as BundledBusSelection | null | undefined) ?? undefined,
      retrofitSelection:
        (meta?.retrofitSelection as { control: ControlOption; monitor: MonitorOption } | null | undefined) ??
        undefined,
      interfaceLabel: typeof meta?.interfaceLabel === 'string' ? meta.interfaceLabel : undefined,
      formulaHint: typeof meta?.formulaHint === 'string' ? meta.formulaHint : undefined,
      wiringHint: typeof meta?.wiringHint === 'string' ? meta.wiringHint : undefined,
    };
  });

  const rawCompanions = Array.isArray(sub.payload?.companion_boards)
    ? (sub.payload.companion_boards as Array<Record<string, unknown>>)
    : [];
  const companions: CompanionBoardDraft[] = rawCompanions.map((rc, idx) => {
    const cid = typeof rc.board_id === 'string' ? rc.board_id : 'attiny85';
    const ccode = typeof rc.source_code === 'string' ? rc.source_code : '';
    const cfile = typeof rc.source_filename === 'string' ? rc.source_filename : '';
    const analysis = ccode.trim()
      ? analyzeBaseCodeProject(ccode, { filename: cfile || undefined, sourceBoardId: cid })
      : null;
    return {
      id: makeCompanionId(),
      label: typeof rc.label === 'string' && rc.label ? rc.label : `Companion ${idx + 1}`,
      boardId: cid,
      linkBus: (typeof rc.link_bus === 'string' ? rc.link_bus : 'gpio') as CompanionLinkBus,
      code: ccode,
      filename: cfile,
      analysis,
      parts: analysis ? analysis.parts : [],
    };
  });
  if (companions.length === 0 && typeof sub.payload?.companion_mcu_id === 'string' && sub.payload.companion_mcu_id) {
    companions.push({
      id: makeCompanionId(),
      label: `${getBoardProfile(sub.payload.companion_mcu_id).short_name} Companion`,
      boardId: sub.payload.companion_mcu_id,
      linkBus: 'spi',
      code: '',
      filename: '',
      analysis: null,
      parts: [],
    });
  }

  const rawConnections = Array.isArray(sub.payload?.connections)
    ? (sub.payload.connections as ProjectConnection[])
    : [];
  const reconciledConnections = reconcileProjectConnections({
    connections: rawConnections,
    parts,
    companions,
    pruneUnresolved: false,
  });

  return {
    title: sub.title || bp?.name || '',
    summary: sub.summary || '',
    category: sub.category || 'Community Builds',
    tagsText: (sub.tags ?? []).join(', '),
    boardId,
    companions,
    connections: reconciledConnections,
    code: typeof sub.payload?.source_code === 'string' ? sub.payload.source_code : '',
    filename: typeof sub.payload?.source_filename === 'string' ? sub.payload.source_filename : '',
    parts,
    annotations,
    customParts,
  };
}

interface ConsolidationUndoSnapshot {
  companion: CompanionBoardDraft;
  prevParts: DetectedProjectPart[];
  prevAnnotations: ProjectAnnotation[];
  prevConnections: ProjectConnection[];
  targetBoardShortName: string;
  absorbedSummary: string;
}

export const ProjectBuilderView: React.FC<ProjectBuilderViewProps> = ({
  validGpios,
  devices = [],
  initialSubmission,
  onRefreshCatalog,
  onCloneToProvision,
  onApplyToAdoptedMcu,
  onLoadSubmission,
  onInspectCatalogPart,
}) => {
  const init = useMemo(() => loadInitialSubmissionState(initialSubmission), [initialSubmission]);

  // Saved Local & Community Projects Library drawer state
  const [libraryOpen, setLibraryOpen] = useState<boolean>(false);
  const [libraryTab, setLibraryTab] = useState<'local' | 'community'>('local');
  const [librarySearch, setLibrarySearch] = useState<string>('');
  const [localProjects, setLocalProjects] = useState<CommunitySubmission[]>([]);
  const [communityProjects, setCommunityProjects] = useState<CommunitySubmission[]>([]);
  const [libraryHubUrl, setLibraryHubUrl] = useState<string>('https://mcuhive.net');
  const [libraryRemoteErr, setLibraryRemoteErr] = useState<string | null>(null);
  const [loadingLibrary, setLoadingLibrary] = useState<boolean>(false);

  const loadProjectLibrary = useCallback(async (qOverride?: string) => {
    setLoadingLibrary(true);
    setLibraryRemoteErr(null);
    const q = (qOverride !== undefined ? qOverride : librarySearch).trim();
    try {
      const [locals, comm] = await Promise.all([
        api.listLocalProjects(q || undefined).catch(() => [] as CommunitySubmission[]),
        api
          .browseCommunityFeed({ kind: 'project', q: q || undefined })
          .catch((e) => ({
            hub_url: 'https://mcuhive.net',
            remote_ok: false,
            remote_error: e instanceof Error ? e.message : 'Unable to reach community hub',
            count: 0,
            items: [] as CommunitySubmission[],
          })),
      ]);
      setLocalProjects(locals);
      setCommunityProjects(comm.items.filter((i) => i.submission_kind === 'project'));
      setLibraryHubUrl(comm.hub_url || 'https://mcuhive.net');
      if (!comm.remote_ok && comm.remote_error) {
        setLibraryRemoteErr(comm.remote_error);
      }
    } finally {
      setLoadingLibrary(false);
    }
  }, [librarySearch]);

  useEffect(() => {
    api
      .listLocalProjects()
      .then((rows) => setLocalProjects(rows))
      .catch(() => {});
  }, []);

  const handleDeleteSavedProject = async (id: string) => {
    if (!window.confirm('Delete this locally saved project from this server?')) return;
    try {
      await api.deleteLocalProject(id);
      setLocalProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (e) {
      setPublishBanner({ kind: 'err', text: e instanceof Error ? e.message : 'Failed to delete project' });
    }
  };

  const [sourceBoardId, setSourceBoardId] = useState<string>(init.boardId);
  const [previewBoardId, setPreviewBoardId] = useState<string>(init.boardId);

  const [code, setCode] = useState<string>(init.code);
  const [filename, setFilename] = useState<string>(init.filename);
  const [analysis, setAnalysis] = useState<ProjectCodeAnalysis | null>(null);
  const [primaryHints, setPrimaryHints] = useState<ParserHints>({ roleHint: 'auto' });
  const [assistOpenIds, setAssistOpenIds] = useState<Record<string, boolean>>({});
  const [newRuleDrafts, setNewRuleDrafts] = useState<Record<string, { cmd: string; resp: string; dummy: number }>>({});

  const [parts, setParts] = useState<DetectedProjectPart[]>(init.parts);
  const [companions, setCompanions] = useState<CompanionBoardDraft[]>(init.companions);
  const [connections, setConnections] = useState<ProjectConnection[]>(init.connections ?? []);
  const [consolidationUndo, setConsolidationUndo] = useState<ConsolidationUndoSnapshot | null>(null);

  // Add Device directly from the 20,000+ Hardware Catalog
  const [addCatalogOpen, setAddCatalogOpen] = useState<boolean>(false);
  const [addCatalogQ, setAddCatalogQ] = useState<string>('');
  const [addCatalogResults, setAddCatalogResults] = useState<CatalogHardware[]>([]);
  const [addCatalogSearching, setAddCatalogSearching] = useState<boolean>(false);

  // Explicit Inter-Board / Inter-Part Connection Builder & Inline Editor state
  const [connFromNode, setConnFromNode] = useState<string>('primary');
  const [connFromPin, setConnFromPin] = useState<string>('');
  const [connToNode, setConnToNode] = useState<string>('');
  const [connToPin, setConnToPin] = useState<string>('');
  const [connSignal, setConnSignal] = useState<ProjectWireSignal>('uart');
  const [connInlineNote, setConnInlineNote] = useState<string>('');
  const [editingWireId, setEditingWireId] = useState<string | null>(null);
  const [ifacePanelOpen, setIfacePanelOpen] = useState<Record<string, boolean>>({});
  const [pinEditorOpen, setPinEditorOpen] = useState<Record<string, boolean>>({});
  const [calibEditorOpen, setCalibEditorOpen] = useState<Record<string, boolean>>({});
  const [pinRenameDrafts, setPinRenameDrafts] = useState<Record<string, string>>({});
  const [newTargetPinDrafts, setNewTargetPinDrafts] = useState<Record<string, string>>({});
  const [showSingleBoardPinout, setShowSingleBoardPinout] = useState<boolean>(false);

  const [annotations, setAnnotations] = useState<ProjectAnnotation[]>(init.annotations);
  const [customParts, setCustomParts] = useState<CatalogHardware[]>(init.customParts);

  // Project metadata & sharing
  const [title, setTitle] = useState<string>(init.title);
  const [summary, setSummary] = useState<string>(init.summary);
  const [category, setCategory] = useState<string>(init.category);
  const [tagsText, setTagsText] = useState<string>(init.tagsText);
  const [contributor, setContributor] = useState<string>('');
  const [testedOnHw, setTestedOnHw] = useState<boolean>(true);
  const [includeSourceCode, setIncludeSourceCode] = useState<boolean>(true);

  // Inline Catalog Linker state (supports linking either primary or companion parts!)
  const [linkingTarget, setLinkingTarget] = useState<{ scope: 'primary' | string; partId: string } | null>(null);
  const [catalogSearchQ, setCatalogSearchQ] = useState<string>('');
  const [catalogResults, setCatalogResults] = useState<CatalogHardware[]>([]);
  const [catalogSearching, setCatalogSearching] = useState<boolean>(false);

  // Inline Custom Part Modal
  const [customModalOpen, setCustomModalOpen] = useState<boolean>(false);
  const [customModalTarget, setCustomModalTarget] = useState<{ scope: 'primary' | string; partId: string } | null>(null);

  // New annotation draft
  const [newAnnKind, setNewAnnKind] = useState<ProjectAnnotationKind>('warning');
  const [newAnnTitle, setNewAnnTitle] = useState<string>('');
  const [newAnnBody, setNewAnnBody] = useState<string>('');
  const [newAnnTarget, setNewAnnTarget] = useState<string>('');

  // Standalone flasher state (can target Main Controller OR any active Companion MCU!)
  const [flashTargetSelection, setFlashTargetSelection] = useState<string>('primary');
  const [flashFileBytes, setFlashFileBytes] = useState<Uint8Array | null>(null);
  const [flashFileName, setFlashFileName] = useState<string>('');
  const [flashBaseAddr, setFlashBaseAddr] = useState<number>(0);
  const [flashLogs, setFlashLogs] = useState<FlashLogEntry[]>([]);
  const [flashing, setFlashing] = useState<boolean>(false);
  const [copiedCli, setCopiedCli] = useState<boolean>(false);
  const [showAdaptedCode, setShowAdaptedCode] = useState<boolean>(false);

  // Community publish state
  const [publishing, setPublishing] = useState<boolean>(false);
  const [publishBanner, setPublishBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const codeFileRef = useRef<HTMLInputElement | null>(null);
  const compFileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const binFileRef = useRef<HTMLInputElement | null>(null);

  const sourceBoard = useMemo(() => getBoardProfile(sourceBoardId), [sourceBoardId]);
  const previewBoard = useMemo(() => getBoardProfile(previewBoardId), [previewBoardId]);

  const activeFlashCompanion = useMemo(
    () => (flashTargetSelection === 'primary' ? null : companions.find((c) => c.id === flashTargetSelection) ?? null),
    [flashTargetSelection, companions],
  );
  const flashBoard = useMemo(
    () => (activeFlashCompanion ? getBoardProfile(activeFlashCompanion.boardId) : previewBoard),
    [activeFlashCompanion, previewBoard],
  );
  const flashGuide = useMemo(
    () => getBoardFlashInstructions(flashBoard, (title || 'mcuhive_project').toLowerCase().replace(/[^a-z0-9]+/g, '_')),
    [flashBoard, title],
  );

  // Live Multi-MCU Consolidation feasibility reports for every active companion board
  const consolidationReports = useMemo(() => {
    const map = new Map<string, ReturnType<typeof analyzeCompanionConsolidation>>();
    for (const c of companions) {
      map.set(
        c.id,
        analyzeCompanionConsolidation({
          targetBoardId: previewBoardId,
          primaryParts: parts,
          companion: c,
        }),
      );
    }
    return map;
  }, [companions, parts, previewBoardId]);

  // Cross-board remapped parts for live schematic & export
  const remapped = useMemo(
    () => remapProjectPartsForBoard(parts, previewBoardId),
    [parts, previewBoardId],
  );

  const companionBoardsSummary = useMemo(
    () =>
      companions.map((c) => ({
        boardId: c.boardId,
        label: c.label,
        linkBus: c.linkBus,
        partsCount: c.parts.length,
        handshakeStepsCount:
          (c.analysis?.handshake.steps.length ?? 0) +
          c.parts.reduce((acc, p) => acc + (p.config.handshake_steps?.length ?? 0), 0),
      })),
    [companions],
  );

  // Combined pin guide & active pins for live VisualWiringDiagram
  const combinedSchematic = useMemo(() => {
    const picoRemapped = remapProjectPartsForBoard(parts, 'pico_w');
    const pinGuide: ModulePinGuide[] = [
      {
        pin: 'GND',
        target: 'Pico GND (Pin 38)',
        category: 'ground',
        notes: 'Common logic ground across MCU and all attached hardware.',
      },
    ];
    const activePins: Array<{ role: string; gpio: number; mode: string }> = [];
    const seenRoleGpio = new Set<string>();
    for (const pt of picoRemapped.remappedParts) {
      for (const p of pt.pins) {
        const key = `${p.role}:${p.gpio}`;
        if (seenRoleGpio.has(key)) continue;
        seenRoleGpio.add(key);
        activePins.push({ role: p.role, gpio: p.gpio, mode: p.mode });
        pinGuide.push({
          pin: `${pt.name.slice(0, 14)} · ${p.role.toUpperCase()}`,
          target: `Pico GP${p.gpio}`,
          category: 'gpio',
          pin_role: p.role,
          notes: `${pt.hardwareLabel} (${p.mode})`,
        });
      }
    }
    const spiSlavePart = parts.find((pt) => pt.config.spi_slave?.enabled);
    const allHandshakeSteps = parts.flatMap((pt) => pt.config.handshake_steps ?? []);
    return {
      pinGuide,
      activePins,
      spiSlave: spiSlavePart?.config.spi_slave ?? null,
      handshakeSteps: allHandshakeSteps,
    };
  }, [parts]);

  const adaptedSpiExport = useMemo(() => {
    const spiSourceParts = activeFlashCompanion ? activeFlashCompanion.parts : remapped.remappedParts;
    const spiPart = spiSourceParts.find((pt) => pt.config.spi_slave?.enabled);
    if (!spiPart?.config.spi_slave?.enabled) return null;
    return generateTargetBoardSpiSlaveCode(spiPart.config.spi_slave, spiPart.pins ?? [], flashBoard.id);
  }, [activeFlashCompanion, remapped.remappedParts, flashBoard.id]);

  const runCodeAnalysis = (srcCode: string, srcFile?: string, overrideBoard?: string, hintsOverride?: ParserHints) => {
    if (!srcCode.trim()) return;
    const activeHints = hintsOverride ?? primaryHints;
    const res = analyzeBaseCodeProject(srcCode, {
      filename: srcFile,
      sourceBoardId: overrideBoard || undefined,
      parserHints: activeHints,
    });
    const resolvedBoard = overrideBoard || res.detectedBoardId;
    const bProf = getBoardProfile(resolvedBoard);
    setAnalysis(res);
    if (!overrideBoard) {
      setSourceBoardId(res.detectedBoardId);
      setPreviewBoardId(res.detectedBoardId);
    }
    // Preserve any real catalog/custom target devices already attached to this project,
    // while dropping any unlinked `sample-target-ctrl` placeholder so stale sample wires cannot linger.
    const preservedCatalogDevices = parts.filter(
      (pt) =>
        pt.id !== 'sample-target-ctrl' &&
        (pt.isCatalogDevice || Boolean(pt.linkedCatalogItem) || Boolean(pt.customPart)),
    );
    const nextParts: DetectedProjectPart[] = [
      ...res.parts.map((pt) => ({
        ...pt,
        originBoardId: resolvedBoard,
        originBoardLabel: bProf.short_name,
      })),
      ...preservedCatalogDevices,
    ];
    setParts(nextParts);
    setConnections((prev) =>
      reconcileProjectConnections({
        connections: prev,
        parts: nextParts,
        companions,
        pruneUnresolved: true,
      }),
    );
    setAnnotations(res.annotations);
    if (res.parts.length === 0) {
      setAssistOpenIds((prev) => ({ ...prev, primary: true }));
    }
    if (!title.trim()) setTitle(res.suggestedTitle);
    if (!summary.trim()) setSummary(res.suggestedSummary);
    setCategory(res.suggestedCategory);
    setTagsText(res.suggestedTags.join(', '));
  };

  const handleUploadCodeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setFilename(file.name);
    setCode(text);
    runCodeAnalysis(text, file.name);
    e.target.value = '';
  };

  // Companion MCU actions
  const addCompanionBoard = (boardId = 'attiny85', linkBus: CompanionLinkBus = 'gpio') => {
    const prof = getBoardProfile(boardId);
    setCompanions((prev) => [
      ...prev,
      {
        id: makeCompanionId(),
        label: `${prof.short_name} Companion`,
        boardId,
        linkBus,
        code: '',
        filename: '',
        analysis: null,
        parts: [],
      },
    ]);
  };

  const updateCompanion = (id: string, patch: Partial<CompanionBoardDraft>) => {
    setCompanions((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const removeCompanion = (id: string) => {
    setCompanions((prev) => prev.filter((c) => c.id !== id));
    setConnections((prev) => prev.filter((w) => w.from_node !== id && w.to_node !== id));
    if (flashTargetSelection === id) setFlashTargetSelection('primary');
  };

  const analyzeCompanionCode = (
    compId: string,
    srcCode: string,
    srcFile?: string,
    overrideBoard?: string,
    hintsOverride?: ParserHints,
  ) => {
    if (!srcCode.trim()) return;
    const target = companions.find((c) => c.id === compId);
    const chosenBoard = overrideBoard || target?.boardId;
    const activeHints = hintsOverride ?? target?.parserHints ?? { roleHint: 'auto' };
    const res = analyzeBaseCodeProject(srcCode, {
      filename: srcFile,
      sourceBoardId: chosenBoard || undefined,
      parserHints: activeHints,
    });
    const resolvedBoard = overrideBoard || target?.boardId || res.detectedBoardId;
    const prof = getBoardProfile(resolvedBoard);
    if (res.parts.length === 0 || (res.handshake.spiSlave?.enabled && res.handshake.spiSlave.rules.length === 0)) {
      setAssistOpenIds((prev) => ({ ...prev, [compId]: true }));
    }
    updateCompanion(compId, {
      boardId: resolvedBoard,
      code: srcCode,
      filename: srcFile ?? target?.filename ?? '',
      parserHints: activeHints,
      analysis: res,
      parts: res.parts.map((pt) => ({
        ...pt,
        originBoardId: resolvedBoard,
        originBoardLabel: prof.short_name,
      })),
    });
  };

  const handleUploadCompanionCodeFile = async (compId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const target = companions.find((c) => c.id === compId);
    analyzeCompanionCode(compId, text, file.name, target?.boardId);
    e.target.value = '';
  };

  const handleConsolidateCompanion = (compId: string) => {
    const comp = companions.find((c) => c.id === compId);
    const report = consolidationReports.get(compId);
    if (!comp || !report) return;
    const result = consolidateCompanionIntoPrimary({
      targetBoardId: previewBoardId,
      primaryParts: parts,
      companion: comp,
      report,
    });
    const remainingCompanions = companions.filter((c) => c.id !== compId);
    const rewiredConns = reconcileProjectConnections({
      connections: rewireConnectionsAfterConsolidation({
        connections,
        companionId: compId,
        targetBoardId: previewBoardId,
        mergedParts: result.mergedParts,
      }),
      parts: result.mergedParts,
      companions: remainingCompanions,
      pruneUnresolved: true,
    });
    setConsolidationUndo({
      companion: comp,
      prevParts: parts,
      prevAnnotations: annotations,
      prevConnections: connections,
      targetBoardShortName: previewBoard.short_name,
      absorbedSummary: `Absorbed ${comp.parts.length} part(s) & ${report.absorbedHandshakeSteps} generalized handshake step(s) from ${report.companionBoard.short_name} onto ${previewBoard.short_name}${result.removedBridgePartCount > 0 ? ` (removed ${result.removedBridgePartCount} redundant bridge wire)` : ''}.`,
    });
    setParts(result.mergedParts);
    setConnections(rewiredConns);
    setAnnotations((prev) => [...prev, ...result.addedAnnotations]);
    setCompanions(remainingCompanions);
    if (flashTargetSelection === compId) setFlashTargetSelection('primary');
  };

  const handleUndoConsolidation = () => {
    if (!consolidationUndo) return;
    setParts(consolidationUndo.prevParts);
    setAnnotations(consolidationUndo.prevAnnotations);
    setConnections(consolidationUndo.prevConnections);
    setCompanions((prev) => [...prev, consolidationUndo.companion]);
    setConsolidationUndo(null);
  };

  const loadRpiAttinyPairSample = () => {
    setConsolidationUndo(null);
    setSourceBoardId('linux_rpi');
    setPreviewBoardId('linux_rpi');
    setFilename('rpi_controller.py');
    setCode(SAMPLE_RPI_MAIN);
    const mainRes = analyzeBaseCodeProject(SAMPLE_RPI_MAIN, {
      filename: 'rpi_controller.py',
      sourceBoardId: 'linux_rpi',
    });
    setAnalysis(mainRes);
    const sampleTarget: DetectedProjectPart = {
      id: 'sample-target-ctrl',
      name: 'Target Appliance Control Board',
      hardwareLabel: 'Appliance Control Board (UART + SPI Bus)',
      kind: 'relay_switch',
      catalogQuery: 'Appliance Control Board',
      bus: 'uart',
      pins: [],
      config: {
        unit: '',
        scale: 1,
        offset: 0,
        min_value: 0,
        max_value: 1,
        invert: false,
        handshake_steps: [],
      },
      inlineComponents: [],
      confidence: 'high',
      evidence: 'Sample target device (replace or add your own from Catalog)',
      originBoardId: 'linux_rpi',
      originBoardLabel: 'Raspberry Pi',
      isCatalogDevice: true,
    };
    const mainParts: DetectedProjectPart[] = [
      ...mainRes.parts.map((pt) => ({
        ...pt,
        originBoardId: 'linux_rpi',
        originBoardLabel: 'Raspberry Pi',
      })),
      sampleTarget,
    ];
    setParts(mainParts);
    setAnnotations(mainRes.annotations);

    const tinyRes = analyzeBaseCodeProject(SAMPLE_ATTINY85_HELPER, {
      filename: 'attiny85_handshake.c',
      sourceBoardId: 'attiny85',
    });
    const tinyComp: CompanionBoardDraft = {
      id: makeCompanionId(),
      label: 'ATtiny85 SPI Slave (High-Z MISO)',
      boardId: 'attiny85',
      linkBus: 'spi',
      code: SAMPLE_ATTINY85_HELPER,
      filename: 'attiny85_spi_slave_hiz.c',
      parserHints: { roleHint: 'auto' },
      analysis: tinyRes,
      parts: tinyRes.parts.map((pt) => ({
        ...pt,
        originBoardId: 'attiny85',
        originBoardLabel: 'ATtiny85',
      })),
    };
    setCompanions([tinyComp]);
    setConnections(
      buildAutoConnectionsToTarget({
        targetPart: sampleTarget,
        primaryBoardId: 'linux_rpi',
        primaryParts: mainParts,
        companions: [tinyComp],
        existingConnections: [],
      }),
    );
    setConnToNode(sampleTarget.id);
    setTitle('Raspberry Pi (2-Pin UART) + ATtiny85 SPI Slave (High-Z MISO)');
    setSummary('Raspberry Pi communicating over 2 UART pins paired with an ATtiny85 USI SPI Slave using High-Z MISO — switch Target Board to Pico W to consolidate both onto one board using PL022 SSPCR1.SOD High-Z MISO!');
    setCategory('Consumer Appliances & Retrofits');
    setTagsText('raspberry-pi, uart, attiny85, spi-slave, high-z-miso');
  };

  const openCatalogLinker = async (scope: 'primary' | string, part: DetectedProjectPart) => {
    setLinkingTarget({ scope, partId: part.id });
    const q = part.catalogQuery || part.name;
    setCatalogSearchQ(q);
    setCatalogSearching(true);
    try {
      const resp = await api.listCatalog({ q, limit: 8 });
      setCatalogResults(resp.items);
    } catch {
      setCatalogResults([]);
    } finally {
      setCatalogSearching(false);
    }
  };

  const searchCatalogInline = async (q: string) => {
    setCatalogSearchQ(q);
    setCatalogSearching(true);
    try {
      const resp = await api.listCatalog({ q, limit: 10 });
      setCatalogResults(resp.items);
    } catch {
      setCatalogResults([]);
    } finally {
      setCatalogSearching(false);
    }
  };

  const updatePartInScope = (
    scope: 'primary' | string,
    partId: string,
    updater: (p: DetectedProjectPart) => DetectedProjectPart,
  ) => {
    if (scope === 'primary') {
      setParts((prev) => prev.map((p) => (p.id === partId ? updater(p) : p)));
    } else {
      setCompanions((prev) =>
        prev.map((c) => (c.id === scope ? { ...c, parts: c.parts.map((p) => (p.id === partId ? updater(p) : p)) } : c)),
      );
    }
  };

  const removePartInScope = (scope: 'primary' | string, partId: string) => {
    if (scope === 'primary') {
      setParts((prev) => prev.filter((p) => p.id !== partId));
    } else {
      setCompanions((prev) =>
        prev.map((c) => (c.id === scope ? { ...c, parts: c.parts.filter((p) => p.id !== partId) } : c)),
      );
    }
    setConnections((prev) => prev.filter((w) => w.from_node !== partId && w.to_node !== partId));
  };

  const openAddCatalogDrawer = async () => {
    const nextOpen = !addCatalogOpen;
    setAddCatalogOpen(nextOpen);
    if (nextOpen && addCatalogResults.length === 0) {
      setAddCatalogSearching(true);
      try {
        const resp = await api.listCatalog({ q: addCatalogQ, limit: 12 });
        setAddCatalogResults(resp.items);
      } catch {
        setAddCatalogResults([]);
      } finally {
        setAddCatalogSearching(false);
      }
    }
  };

  const searchAddCatalog = async (q: string) => {
    setAddCatalogQ(q);
    setAddCatalogSearching(true);
    try {
      const resp = await api.listCatalog({ q, limit: 12 });
      setAddCatalogResults(resp.items);
    } catch {
      setAddCatalogResults([]);
    } finally {
      setAddCatalogSearching(false);
    }
  };

  const handleAddCatalogDevice = (item: CatalogHardware) => {
    // Replace any unlinked `sample-target-ctrl` placeholder automatically when the user picks a real catalog device!
    const hasSamplePlaceholder = parts.some(
      (p) => p.id === 'sample-target-ctrl' && !p.linkedCatalogItem && !p.customPart,
    );
    const cleanedParts = hasSamplePlaceholder
      ? parts.filter((p) => p.id !== 'sample-target-ctrl')
      : parts;
    const created = createPartFromCatalogItem(item, previewBoardId, cleanedParts);
    const nextParts = [...cleanedParts, created];
    setParts(nextParts);

    // Drop stale auto wires pointing to the placeholder `sample-target-ctrl`, and redirect any
    // user-edited/manual `sample-target-ctrl` wires cleanly to the real catalog device!
    const baseConnections = reconcileProjectConnections({
      connections: connections.filter(
        (c) =>
          !((c.from_node === 'sample-target-ctrl' || c.to_node === 'sample-target-ctrl') && c.auto === true),
      ),
      parts: nextParts,
      companions,
      redirectNodeIds: { 'sample-target-ctrl': created.id },
      pruneUnresolved: false,
    });
    const autoWires = buildAutoConnectionsToTarget({
      targetPart: created,
      primaryBoardId: previewBoardId,
      primaryParts: nextParts,
      companions,
      existingConnections: baseConnections,
    });
    setConnections([...baseConnections, ...autoWires]);
    setConnToNode(created.id);
    setAddCatalogOpen(false);
  };

  const handleAutoWireTarget = (targetPart: DetectedProjectPart) => {
    const autoWires = buildAutoConnectionsToTarget({
      targetPart,
      primaryBoardId: previewBoardId,
      primaryParts: parts,
      companions,
      existingConnections: connections,
    });
    if (autoWires.length > 0) {
      setConnections((prev) => [...prev, ...autoWires]);
    }
  };

  // All addressable nodes in the Connection Editor (Main Controller + Companion MCUs + Hardware/Catalog Parts)
  const allConnectableNodes = useMemo(() => {
    const nodes: Array<{ id: string; label: string; group: 'mcu' | 'device' }> = [
      { id: 'primary', label: `Main: ${previewBoard.short_name} (${previewBoard.logic_voltage_v}V)`, group: 'mcu' },
    ];
    companions.forEach((c, idx) => {
      const cb = getBoardProfile(c.boardId);
      nodes.push({
        id: c.id,
        label: `Companion #${idx + 1}: ${cb.short_name} (${cb.logic_voltage_v}V)`,
        group: 'mcu',
      });
    });
    for (const pt of parts) {
      nodes.push({
        id: pt.id,
        label: `${pt.isCatalogDevice || pt.linkedCatalogItem ? 'Device' : 'Part'}: ${pt.name}`,
        group: 'device',
      });
    }
    for (const c of companions) {
      for (const pt of c.parts) {
        if (pt.isCatalogDevice || pt.linkedCatalogItem) {
          nodes.push({ id: pt.id, label: `Device: ${pt.name}`, group: 'device' });
        }
      }
    }
    return nodes;
  }, [previewBoard, companions, parts]);

  const effectiveToNode = useMemo(() => {
    if (connToNode && allConnectableNodes.some((n) => n.id === connToNode)) return connToNode;
    return (
      allConnectableNodes.find((n) => n.group === 'device')?.id ??
      allConnectableNodes.find((n) => n.id !== connFromNode)?.id ??
      ''
    );
  }, [connToNode, connFromNode, allConnectableNodes]);

  const fromNodePins = useMemo(
    () => getNodeSelectablePins({ nodeId: connFromNode, boardId: previewBoardId, parts, companions, connections }),
    [connFromNode, previewBoardId, parts, companions, connections],
  );
  const toNodePins = useMemo(
    () =>
      effectiveToNode
        ? getNodeSelectablePins({ nodeId: effectiveToNode, boardId: previewBoardId, parts, companions, connections })
        : [],
    [effectiveToNode, previewBoardId, parts, companions, connections],
  );

  // Hydrate linkedCatalogItem on projects loaded from Saved Projects / Community Hub while STRICTLY
  // preserving the user's saved interfacing option, activePinGuide (custom/renamed pins), pins & inline parts!
  useEffect(() => {
    const missingIds = Array.from(
      new Set(
        parts
          .filter((p) => p.catalogIdHint && !p.linkedCatalogItem && !p.customPart)
          .map((p) => p.catalogIdHint as string),
      ),
    );
    if (missingIds.length === 0) return;
    let active = true;
    api
      .lookupCatalogBatch(missingIds)
      .then((res) => {
        if (!active || res.items.length === 0) return;
        const byId = new Map(res.items.map((it) => [it.id, it]));
        setParts((prev) =>
          prev.map((pt) => {
            if (!pt.catalogIdHint || pt.linkedCatalogItem || pt.customPart) return pt;
            const cat = byId.get(pt.catalogIdHint);
            if (!cat) return pt;
            const savedSelections = inferSavedCatalogSelections(pt, cat);
            const savedGuide =
              pt.activePinGuide && pt.activePinGuide.length > 0
                ? pt.activePinGuide
                : pt.config?.pin_guide && pt.config.pin_guide.length > 0
                  ? pt.config.pin_guide
                  : null;
            const withCat: DetectedProjectPart = {
              ...pt,
              linkedCatalogItem: cat,
              isCatalogDevice: true,
              bundledBusSelection: savedSelections.bundledBusSelection,
              retrofitSelection: savedSelections.retrofitSelection,
            };
            const hydrated = applyCatalogInterfaceOptionToPart(withCat, previewBoardId, {
              bundledBusSelection: savedSelections.bundledBusSelection,
              retrofitSelection: savedSelections.retrofitSelection,
              existingParts: prev,
            });
            return {
              ...hydrated,
              pins: pt.pins.length > 0 ? pt.pins : hydrated.pins,
              inlineComponents:
                pt.inlineComponents.length > 0 || savedSelections.bundledBusSelection?.interfaceId === 'wx_console_uart'
                  ? pt.inlineComponents
                  : hydrated.inlineComponents,
              activePinGuide: savedGuide ?? hydrated.activePinGuide,
              config: {
                ...hydrated.config,
                ...pt.config,
                interface_id: pt.config.interface_id ?? hydrated.config.interface_id,
                bus_protocol: pt.config.bus_protocol ?? hydrated.config.bus_protocol,
                bus_channels:
                  pt.config.bus_channels && pt.config.bus_channels.length > 0
                    ? pt.config.bus_channels
                    : hydrated.config.bus_channels,
                pin_guide: savedGuide ?? hydrated.config.pin_guide,
              },
            };
          }),
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [initialSubmission?.id]);

  const handleAddConnection = () => {
    const fPin = (connFromPin || fromNodePins[0]?.label || '').trim();
    const tPin = (connToPin || toNodePins[0]?.label || '').trim();
    if (!connFromNode || !effectiveToNode || connFromNode === effectiveToNode || !fPin || !tPin) return;
    setConnections((prev) => [
      ...prev,
      {
        id: `wire-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        from_node: connFromNode,
        from_pin: fPin,
        to_node: effectiveToNode,
        to_pin: tPin,
        signal: connSignal,
        inline_note: connInlineNote.trim() || null,
        auto: false,
      },
    ]);
    setConnInlineNote('');
  };

  const handleUpdateWire = (wire: ProjectConnection, patch: Partial<ProjectConnection>) => {
    if (wire.id.startsWith('synth-')) {
      const promotedId = `wire-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const promoted: ProjectConnection = {
        ...wire,
        ...patch,
        id: promotedId,
        auto: false,
      };
      setConnections((prev) => [...prev, promoted]);
      setEditingWireId(promotedId);
      return;
    }
    setConnections((prev) =>
      prev.map((w) => (w.id === wire.id ? { ...w, ...patch, auto: false } : w)),
    );
  };

  const handleDeleteWire = (wireId: string) => {
    setConnections((prev) => prev.filter((x) => x.id !== wireId));
    if (editingWireId === wireId) setEditingWireId(null);
  };

  const handleChangeBundledBusOption = (
    scope: 'primary' | string,
    part: DetectedProjectPart,
    nextSel: BundledBusSelection,
  ) => {
    const ifaceChanged = part.bundledBusSelection?.interfaceId !== nextSel.interfaceId;
    const updatedPart = applyCatalogInterfaceOptionToPart(part, previewBoardId, {
      bundledBusSelection: nextSel,
      existingParts: scope === 'primary' ? parts : companions.find((c) => c.id === scope)?.parts ?? [],
    });
    const nextPrimaryParts =
      scope === 'primary' ? parts.map((p) => (p.id === part.id ? updatedPart : p)) : parts;
    updatePartInScope(scope, part.id, () => updatedPart);
    if (ifaceChanged && scope === 'primary') {
      setConnections((prev) =>
        refreshAutoConnectionsForTargetPart({
          targetPart: updatedPart,
          primaryBoardId: previewBoardId,
          primaryParts: nextPrimaryParts,
          companions,
          existingConnections: prev,
        }),
      );
    }
  };

  const handleChangeRetrofitOption = (
    scope: 'primary' | string,
    part: DetectedProjectPart,
    nextSel: { control: ControlOption; monitor: MonitorOption },
  ) => {
    const updatedPart = applyCatalogInterfaceOptionToPart(part, previewBoardId, {
      retrofitSelection: nextSel,
      existingParts: scope === 'primary' ? parts : companions.find((c) => c.id === scope)?.parts ?? [],
    });
    const nextPrimaryParts =
      scope === 'primary' ? parts.map((p) => (p.id === part.id ? updatedPart : p)) : parts;
    updatePartInScope(scope, part.id, () => updatedPart);
    if (scope === 'primary') {
      setConnections((prev) =>
        refreshAutoConnectionsForTargetPart({
          targetPart: updatedPart,
          primaryBoardId: previewBoardId,
          primaryParts: nextPrimaryParts,
          companions,
          existingConnections: prev,
        }),
      );
    }
  };

  const handleRenameTargetPin = (
    scope: 'primary' | string,
    part: DetectedProjectPart,
    oldPinName: string,
    newPinName: string,
  ) => {
    const draftKey = `${part.id}::${oldPinName}`;
    const trimmed = newPinName.trim();
    if (!trimmed || trimmed === oldPinName.trim()) {
      setPinRenameDrafts((prev) => {
        const copy = { ...prev };
        delete copy[draftKey];
        return copy;
      });
      return;
    }
    const { updatedPart, updatedConnections } = renameTargetPinOnPartAndConnections({
      part,
      oldPinName,
      newPinName: trimmed,
      connections,
    });
    updatePartInScope(scope, part.id, () => updatedPart);
    setConnections(updatedConnections);
    setPinRenameDrafts((prev) => {
      const copy = { ...prev };
      delete copy[draftKey];
      return copy;
    });
  };

  const handleAddCustomTargetPin = (scope: 'primary' | string, part: DetectedProjectPart) => {
    const raw = (newTargetPinDrafts[part.id] ?? '').trim();
    if (!raw) return;
    updatePartInScope(scope, part.id, (cur) => addCustomPinToTargetPart(cur, { pin: raw }));
    setNewTargetPinDrafts((prev) => ({ ...prev, [part.id]: '' }));
  };

  const linkCatalogItemToPart = (scope: 'primary' | string, partId: string, item: CatalogHardware) => {
    const existingList = scope === 'primary' ? parts : companions.find((c) => c.id === scope)?.parts ?? [];
    const targetBefore = existingList.find((p) => p.id === partId);
    if (!targetBefore) {
      setLinkingTarget(null);
      return;
    }
    const useCatalogPins =
      targetBefore.evidence === 'Added manually in Project Builder' &&
      (item.pin_requirements?.length ?? 0) > 0;
    const baseLinked: DetectedProjectPart = {
      ...targetBefore,
      name: item.name,
      hardwareLabel: item.name,
      kind: item.kind,
      catalogIdHint: item.id,
      linkedCatalogItem: item,
      pins: useCatalogPins
        ? createPartFromCatalogItem(item, previewBoardId, existingList.filter((x) => x.id !== partId)).pins
        : targetBefore.pins,
      isCatalogDevice:
        targetBefore.isCatalogDevice || targetBefore.evidence === 'Added manually in Project Builder',
      inlineComponents: item.default_inline_components ?? targetBefore.inlineComponents,
      activePinGuide: (item.pin_guide ?? []).map((pg) => ({ ...pg })),
      bundledBusSelection: null,
      retrofitSelection: null,
      config: {
        ...targetBefore.config,
        unit: item.default_config?.unit || targetBefore.config.unit,
      },
    };
    const configured = applyCatalogInterfaceOptionToPart(baseLinked, previewBoardId, {
      existingParts: existingList,
    });
    const nextPrimaryParts =
      scope === 'primary' ? parts.map((p) => (p.id === partId ? configured : p)) : parts;
    updatePartInScope(scope, partId, () => configured);
    if (scope === 'primary' && configured.isCatalogDevice) {
      setConnections((prev) =>
        refreshAutoConnectionsForTargetPart({
          targetPart: configured,
          primaryBoardId: previewBoardId,
          primaryParts: nextPrimaryParts,
          companions,
          existingConnections: prev,
        }),
      );
    }
    setLinkingTarget(null);
  };

  const addManualPart = () => {
    const used = new Set(parts.flatMap((pt) => pt.pins.map((p) => p.gpio)));
    const nextGpio = sourceBoard.valid_gpios.find((g) => !used.has(g)) ?? sourceBoard.valid_gpios[0] ?? 2;
    const created: DetectedProjectPart = {
      id: `manual-${Date.now().toString(36)}`,
      name: `Custom Module ${parts.length + 1}`,
      hardwareLabel: 'Unlinked Hardware Module',
      kind: 'relay_switch',
      catalogQuery: '',
      bus: 'gpio',
      pins: [{ role: 'signal', gpio: nextGpio, mode: 'digital_out' }],
      config: {
        unit: '',
        scale: 1,
        offset: 0,
        min_value: 0,
        max_value: 100,
        invert: false,
        handshake_steps: [],
      },
      inlineComponents: [],
      confidence: 'high',
      evidence: 'Added manually in Project Builder',
      originBoardId: sourceBoardId,
      originBoardLabel: sourceBoard.short_name,
    };
    setParts((prev) => [...prev, created]);
  };

  const addAnnotation = () => {
    if (!newAnnTitle.trim() && !newAnnBody.trim()) return;
    setAnnotations((prev) => [
      ...prev,
      {
        id: `ann-${Date.now().toString(36)}`,
        kind: newAnnKind,
        title: newAnnTitle.trim() || newAnnKind.toUpperCase(),
        body: newAnnBody.trim(),
        target_ref: newAnnTarget.trim() || null,
      },
    ]);
    setNewAnnTitle('');
    setNewAnnBody('');
    setNewAnnTarget('');
  };

  const handleLoadFirmwareBinary = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFlashFileName(file.name);
    if (/\.hex$|\.ihx$/i.test(file.name)) {
      const txt = await file.text();
      const parsed = parseIntelHex(txt);
      setFlashFileBytes(parsed.bytes);
      setFlashBaseAddr(parsed.baseAddress);
      setFlashLogs([
        {
          level: 'ok',
          text: `Loaded Intel HEX "${file.name}" (${parsed.bytes.length} bytes @ 0x${parsed.baseAddress.toString(16)}, ${parsed.recordCount} records).`,
        },
      ]);
    } else {
      const buf = new Uint8Array(await file.arrayBuffer());
      setFlashFileBytes(buf);
      setFlashBaseAddr(flashBoard.family === 'stm32' ? 0x08000000 : 0);
      setFlashLogs([{ level: 'ok', text: `Loaded binary "${file.name}" (${buf.length} bytes).` }]);
    }
    e.target.value = '';
  };

  const buildCurrentBlueprint = (): DeviceBlueprint =>
    buildProjectDeviceBlueprint({
      title: title || `${previewBoard.short_name} Hardware Project`,
      summary,
      boardType: previewBoardId,
      parts: remapped.remappedParts,
      annotations,
      connections,
    });

  const activeFlashPayload = () => {
    const targetParts = activeFlashCompanion ? activeFlashCompanion.parts : remapped.remappedParts;
    const spi = targetParts.find((p) => p.config.spi_slave?.enabled)?.config.spi_slave ?? null;
    const hs = targetParts.flatMap((p) => p.config.handshake_steps ?? []);
    return {
      schema: 'mcuhive_standalone_v1',
      board: flashBoard.id,
      title: activeFlashCompanion ? activeFlashCompanion.label : title || flashBoard.short_name,
      pins: targetParts.flatMap((pt) => pt.pins),
      handshake_steps: hs,
      spi_slave: spi,
    };
  };

  const handleDownloadPatchedConfig = (format: 'uf2' | 'hex' | 'bin') => {
    const patched = buildPatchedStandaloneConfigBinary(activeFlashPayload(), flashFileBytes);
    let blob: Blob;
    let outName = `${(activeFlashCompanion ? activeFlashCompanion.label : title || flashBoard.id).toLowerCase().replace(/[^a-z0-9]+/g, '_')}_mcuhive`;
    if (format === 'uf2') {
      const fam = UF2_FAMILY_IDS[flashBoard.id] ?? 0xe48bff56;
      const base = flashBoard.family === 'pico' ? 0x101ff000 : 0x00004000;
      const uf2 = encodeUf2Blocks(patched.bytes, base, fam);
      const copy = new Uint8Array(uf2.length);
      copy.set(uf2);
      blob = new Blob([copy], { type: 'application/octet-stream' });
      outName += '.uf2';
    } else if (format === 'hex') {
      const hex = encodeIntelHex(patched.bytes, flashBaseAddr);
      blob = new Blob([hex], { type: 'text/plain' });
      outName += '.hex';
    } else {
      const copy = new Uint8Array(patched.bytes.length);
      copy.set(patched.bytes);
      blob = new Blob([copy], { type: 'application/octet-stream' });
      outName += '.bin';
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outName;
    a.click();
    URL.revokeObjectURL(url);
    setFlashLogs((prev) => [
      ...prev,
      {
        level: 'ok',
        text: `Generated ${outName} (${patched.bytes.length} B, CRC32=${patched.crc32Hex}${patched.patchedInPlace ? ', patched in-place' : ''}).`,
      },
    ]);
  };

  const handleRunBrowserFlash = async () => {
    const method = flashGuide.primaryBrowserMethod;
    if (!method) return;
    setFlashing(true);
    setFlashLogs([]);
    const log = (e: FlashLogEntry) => setFlashLogs((prev) => [...prev, e]);
    try {
      const image = flashFileBytes ?? buildPatchedStandaloneConfigBinary(activeFlashPayload()).bytes;
      if (method === 'uf2') {
        const fam = UF2_FAMILY_IDS[flashBoard.id] ?? 0xe48bff56;
        const base = flashBoard.family === 'pico' ? 0x101ff000 : 0x00004000;
        const data =
          flashFileName.toLowerCase().endsWith('.uf2') && flashFileBytes
            ? flashFileBytes
            : encodeUf2Blocks(image, base, fam);
        await flashViaUf2OrDaplinkDrive(flashFileName || `${flashBoard.id}_mcuhive.uf2`, data, log);
      } else if (method === 'daplink_hex') {
        const hexStr = encodeIntelHex(image, flashBaseAddr);
        await flashViaUf2OrDaplinkDrive(flashFileName || 'mcuhive_microbit.hex', hexStr, log);
      } else if (method === 'webserial_stk500') {
        const baud = flashBoard.id === 'arduino_pro_mini_3v3' ? 57600 : 115200;
        await flashViaWebSerialStk500(image, baud, log);
      } else if (method === 'webserial_stm32_uart') {
        await flashViaWebSerialStm32An3155(image, flashBaseAddr || 0x08000000, log);
      } else if (method === 'webserial_updi') {
        await flashViaWebSerialUpdi(image, log);
      } else if (method === 'webusb_dfu') {
        await flashViaWebUsbDfu(image, flashBaseAddr || 0x08000000, log);
      } else {
        log({ level: 'warn', text: `Use the Adopt / Provision wizard or CLI command below for ${method}.` });
      }
    } catch (err) {
      log({ level: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setFlashing(false);
    }
  };

  const totalPartsCount = parts.length + companions.reduce((sum, c) => sum + c.parts.length, 0);

  const handlePublishProject = async (mode: 'local_and_hub' | 'local_only') => {
    if (totalPartsCount === 0) {
      setPublishBanner({ kind: 'err', text: 'Add or extract at least one connected hardware part before sharing.' });
      return;
    }
    setPublishing(true);
    setPublishBanner(null);
    try {
      const bp = buildCurrentBlueprint();
      const allPartsEverywhere = [...parts, ...companions.flatMap((c) => c.parts)];
      const allCustom = [
        ...customParts,
        ...allPartsEverywhere.map((pt) => pt.customPart).filter((c): c is CatalogHardware => Boolean(c)),
      ];
      const dedupCustom = Array.from(new Map(allCustom.map((c) => [c.id, c])).values());
      const companionPayloads = companions.map((c) => ({
        board_id: c.boardId,
        label: c.label,
        link_bus: c.linkBus,
        source_filename: c.filename || undefined,
        source_framework: c.analysis?.framework,
        source_code: includeSourceCode && c.code.trim() ? c.code : undefined,
        blueprint: buildProjectDeviceBlueprint({
          title: c.label,
          summary: `${getBoardProfile(c.boardId).name} companion board (${c.linkBus.toUpperCase()} link)`,
          boardType: c.boardId,
          parts: c.parts,
          annotations: [],
        }),
      }));
      const bpNames = new Set(bp.components.map((c) => c.name.trim().toLowerCase()));
      const builderPartsMeta = remapped.remappedParts
        .filter((pt) => bpNames.has(pt.name.trim().toLowerCase()))
        .map((pt) => ({
          id: pt.id,
          name: pt.name,
          hardwareLabel: pt.hardwareLabel,
          bus: pt.bus ?? inferBusFromPins(pt.pins, pt.config),
          isCatalogDevice: Boolean(pt.isCatalogDevice),
          bundledBusSelection: pt.bundledBusSelection ?? null,
          retrofitSelection: pt.retrofitSelection ?? null,
          interfaceLabel: pt.interfaceLabel ?? null,
          formulaHint: pt.formulaHint ?? null,
          wiringHint: pt.wiringHint ?? null,
          activePinGuide: pt.activePinGuide ?? [],
        }));
      const res = await api.submitCommunity({
        submission_kind: 'project',
        title: title.trim() || bp.name,
        summary: summary.trim(),
        contributor: contributor.trim(),
        category,
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        tested_on_hardware: testedOnHw,
        project_blueprint: bp,
        custom_parts: dedupCustom,
        annotations: annotations as unknown as Array<Record<string, unknown>>,
        source_code: includeSourceCode && code.trim() ? code : undefined,
        source_framework: analysis?.framework,
        source_filename: filename || undefined,
        companion_mcu_id: companions[0]?.boardId || undefined,
        companion_boards: companionPayloads.length > 0 ? companionPayloads : undefined,
        connections: connections.length > 0 ? (connections as unknown as Array<Record<string, unknown>>) : undefined,
        builder_parts_meta: builderPartsMeta,
        mode,
      });
      onRefreshCatalog();
      api
        .listLocalProjects()
        .then((rows) => setLocalProjects(rows))
        .catch(() => {});
      if (mode === 'local_only' || res.local_only) {
        setPublishBanner({
          kind: 'ok',
          text: `Saved "${res.submission.title}" locally on this server (NOT uploaded to the Community Hub).${dedupCustom.length > 0 ? ` ${dedupCustom.length} custom part(s) added to your local catalog.` : ''} Click "Load Project" above or "Apply to Adopted MCU" anytime to use it.`,
        });
      } else {
        const relayMsg = res.hub_relay?.attempted
          ? res.hub_relay.ok
            ? ` Uploaded to Community Hub (${res.hub_relay.hub_url})!`
            : ` Saved locally (hub relay to ${res.hub_relay.hub_url}: ${res.hub_relay.message}).`
          : ' Saved locally (Community Hub relay skipped).';
        setPublishBanner({
          kind: 'ok',
          text: `Shared project "${res.submission.title}" (secrets scrubbed across all boards)!${dedupCustom.length > 0 ? ` ${dedupCustom.length} custom part(s) bundled for global catalog promotion.` : ''}${relayMsg}`,
        });
      }
    } catch (err) {
      setPublishBanner({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setPublishing(false);
    }
  };

  const renderParserAssist = (opts: {
    scopeKey: string;
    boardProf: ReturnType<typeof getBoardProfile>;
    hints: ParserHints;
    onChangeHints: (next: ParserHints) => void;
    onReanalyze: (nextHints: ParserHints) => void;
    codeAnalysis: ProjectCodeAnalysis | null;
    hasCode: boolean;
  }) => {
    const isOpen = Boolean(assistOpenIds[opts.scopeKey]);
    const h = opts.hints;
    const isSpi =
      h.roleHint === 'spi_slave' || Boolean(opts.codeAnalysis?.handshake.spiSlave?.enabled);
    const isUart =
      h.roleHint === 'uart_serial' || Boolean(opts.codeAnalysis?.handshake.serial);
    const pinList = opts.codeAnalysis?.detectedPins ?? [];

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              fontSize: 11,
              borderColor: isOpen ? 'var(--accent)' : undefined,
              color: isOpen ? 'var(--accent)' : undefined,
            }}
            onClick={() => setAssistOpenIds((p) => ({ ...p, [opts.scopeKey]: !p[opts.scopeKey] }))}
          >
            <SlidersHorizontal size={11} /> {isOpen ? 'Hide Parser Assist' : 'Guide Parser / Role & Pin Hints'}
          </button>
          {opts.codeAnalysis && opts.codeAnalysis.parserDiagnostics.length > 0 && (
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              {opts.codeAnalysis.parserDiagnostics[0]}
            </span>
          )}
        </div>

        {isOpen && (
          <div
            style={{
              border: '1px solid var(--accent-border)',
              borderRadius: 6,
              padding: '9px 10px',
              background: 'var(--bg-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              <strong>Help the parser understand custom/bit-banged firmware:</strong> describe what this board does,
              force its protocol role (e.g. <em>SPI Slave + High-Z MISO</em> or <em>2-pin UART</em>), or teach it
              which pins are MOSI/MISO/SCK/CS/TX/RX.
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 230, fontSize: 11.5 }}
                value={h.userDescription ?? ''}
                onChange={(e) => opts.onChangeHints({ ...h, userDescription: e.target.value })}
                placeholder='Plain-English hint (e.g. "ATtiny acts as SPI slave with high-z MISO" or "RPi 2-pin UART 115200")'
              />
              <select
                className="select"
                style={{ width: 'auto', fontSize: 11.5 }}
                value={h.roleHint ?? 'auto'}
                onChange={(e) => {
                  const next = { ...h, roleHint: e.target.value as ParserRoleHint };
                  opts.onChangeHints(next);
                  if (opts.hasCode) opts.onReanalyze(next);
                }}
              >
                <option value="auto">Role: Auto-detect</option>
                <option value="spi_slave">Role: SPI Slave Responder</option>
                <option value="uart_serial">Role: 2-Pin UART / Serial</option>
                <option value="i2c_device">Role: I2C Controller / Device</option>
                <option value="gpio_handshake">Role: GPIO Handshake Sequencer</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={h.misoHighZ === true || Boolean(h.misoHighZ === undefined && opts.codeAnalysis?.handshake.spiSlave?.miso_high_z)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    const next: ParserHints = {
                      ...h,
                      misoHighZ: checked,
                      roleHint: checked && (!h.roleHint || h.roleHint === 'auto') ? 'spi_slave' : h.roleHint,
                    };
                    opts.onChangeHints(next);
                    if (opts.hasCode) opts.onReanalyze(next);
                  }}
                />
                <strong>High-Z (Tri-State) MISO</strong> when CS is idle
              </label>

              {isSpi && (
                <>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    SPI Mode:
                    <select
                      className="select mono"
                      style={{ width: 'auto', fontSize: 11, padding: '2px 6px' }}
                      value={h.spiMode ?? ''}
                      onChange={(e) => {
                        const next: ParserHints = {
                          ...h,
                          spiMode: e.target.value === '' ? null : (Number(e.target.value) as 0 | 1 | 2 | 3),
                        };
                        opts.onChangeHints(next);
                        if (opts.hasCode) opts.onReanalyze(next);
                      }}
                    >
                      <option value="">Auto</option>
                      <option value="0">Mode 0</option>
                      <option value="1">Mode 1</option>
                      <option value="2">Mode 2</option>
                      <option value="3">Mode 3</option>
                    </select>
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    CS:
                    <select
                      className="select"
                      style={{ width: 'auto', fontSize: 11, padding: '2px 6px' }}
                      value={h.csActiveLow === false ? 'high' : h.csActiveLow === true ? 'low' : 'auto'}
                      onChange={(e) => {
                        const next: ParserHints = {
                          ...h,
                          csActiveLow: e.target.value === 'auto' ? null : e.target.value === 'low',
                        };
                        opts.onChangeHints(next);
                        if (opts.hasCode) opts.onReanalyze(next);
                      }}
                    >
                      <option value="auto">Auto</option>
                      <option value="low">Active LOW</option>
                      <option value="high">Active HIGH</option>
                    </select>
                  </label>
                </>
              )}

              {isUart && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  UART Baud:
                  <input
                    type="number"
                    className="input mono"
                    style={{ width: 86, fontSize: 11, padding: '2px 6px' }}
                    placeholder={String(opts.codeAnalysis?.handshake.serial?.baud_rate ?? 115200)}
                    value={h.uartBaud ?? ''}
                    onChange={(e) =>
                      opts.onChangeHints({
                        ...h,
                        uartBaud: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                  />
                </label>
              )}
            </div>

            {/* Teach Pin Roles */}
            {pinList.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--text-secondary)' }}>
                  Detected Pins — click any dropdown to correct its MCUHive role:
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {pinList.map((ep, i) => {
                    const key = ep.sourceSymbol || String(ep.sourceGpio);
                    const curVal = h.pinRoleOverrides?.[key] ?? ep.role;
                    return (
                      <div
                        key={`${key}-${i}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 6px',
                          borderRadius: 4,
                          border: '1px solid var(--border)',
                          background: 'var(--bg-panel)',
                          fontSize: 10.5,
                        }}
                      >
                        <span className="mono" style={{ fontWeight: 700 }}>
                          {ep.sourceSymbol ? `${ep.sourceSymbol} (${formatBoardGpioLabel(opts.boardProf, ep.sourceGpio)})` : formatBoardGpioLabel(opts.boardProf, ep.sourceGpio)}
                        </span>
                        <select
                          className="select mono"
                          style={{ width: 'auto', fontSize: 10.5, padding: '1px 4px' }}
                          value={curVal}
                          onChange={(e) => {
                            const next: ParserHints = {
                              ...h,
                              pinRoleOverrides: { ...(h.pinRoleOverrides ?? {}), [key]: e.target.value },
                            };
                            opts.onChangeHints(next);
                            if (opts.hasCode) opts.onReanalyze(next);
                          }}
                        >
                          {!PIN_ROLE_OPTIONS.some((o) => o.value === curVal) && (
                            <option value={curVal}>{curVal}</option>
                          )}
                          {PIN_ROLE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {opts.codeAnalysis && opts.codeAnalysis.parserDiagnostics.length > 0 && (
              <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', borderTop: '1px solid var(--border)', paddingTop: 5 }}>
                <strong>Parser Log:</strong>{' '}
                {opts.codeAnalysis.parserDiagnostics.join(' · ')}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const reset: ParserHints = { roleHint: 'auto' };
                  opts.onChangeHints(reset);
                  if (opts.hasCode) opts.onReanalyze(reset);
                }}
              >
                Reset Hints
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!opts.hasCode}
                onClick={() => opts.onReanalyze(h)}
              >
                <Sparkles size={11} /> Apply Hints &amp; Re-Analyze
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderPartCard = (
    pt: DetectedProjectPart,
    scope: 'primary' | string,
    boardProf: ReturnType<typeof getBoardProfile>,
    badgeLabel?: string,
  ) => {
    const linked = pt.customPart ?? pt.linkedCatalogItem;
    const isLinkingHere = linkingTarget?.scope === scope && linkingTarget.partId === pt.id;
    const busProfile = linked ? getBundledBusProfile(linked) : null;
    const isBundledBus = Boolean(busProfile);
    const isDualPath = Boolean(linked && !isBundledBus && supportsDualPathRetrofit(linked));
    const hasInterfaceOptions = isBundledBus || isDualPath;
    const ifaceOpen = hasInterfaceOptions && ifacePanelOpen[pt.id] !== false;
    const busSel = isBundledBus && linked
      ? (pt.bundledBusSelection ?? getDefaultBundledBusSelection(linked))
      : null;
    const retroSel = isDualPath && linked
      ? (pt.retrofitSelection ?? getDefaultRetrofitSelection(linked))
      : null;

    // Collect every target pin on this part (from activePinGuide / catalog pin_guide + any currently wired pins)
    const effectiveGuide =
      pt.activePinGuide && pt.activePinGuide.length > 0
        ? pt.activePinGuide
        : (linked?.pin_guide ?? []);
    const wiredPinNamesOnPart: string[] = [];
    for (const c of connections) {
      if (c.from_node === pt.id && !wiredPinNamesOnPart.includes(c.from_pin)) wiredPinNamesOnPart.push(c.from_pin);
      if (c.to_node === pt.id && !wiredPinNamesOnPart.includes(c.to_pin)) wiredPinNamesOnPart.push(c.to_pin);
    }
    const targetPinEntries: Array<{ pin: string; category: string; notes: string; wired: boolean }> = [];
    const seenPinKeys = new Set<string>();
    for (const pg of effectiveGuide) {
      const k = pg.pin.trim().toLowerCase();
      if (!k || seenPinKeys.has(k)) continue;
      seenPinKeys.add(k);
      targetPinEntries.push({
        pin: pg.pin,
        category: pg.category,
        notes: pg.notes || pg.target,
        wired: wiredPinNamesOnPart.some((wp) => wp.trim().toLowerCase() === k),
      });
    }
    for (const wp of wiredPinNamesOnPart) {
      const k = wp.trim().toLowerCase();
      if (!k || seenPinKeys.has(k)) continue;
      seenPinKeys.add(k);
      targetPinEntries.push({
        pin: wp,
        category: signalFromModeOrPin(wp),
        notes: 'Currently wired in topology',
        wired: true,
      });
    }
    const showTargetPinTools =
      Boolean(pt.isCatalogDevice || linked || targetPinEntries.length > 0);
    const pinsOpen = Boolean(pinEditorOpen[pt.id]);
    const calibOpen = Boolean(calibEditorOpen[pt.id]);

    return (
      <div
        key={`${scope}-${pt.id}`}
        style={{
          gridColumn: ifaceOpen ? '1 / -1' : undefined,
          border: hasInterfaceOptions ? '1px solid var(--accent-border)' : '1px solid var(--border)',
          borderRadius: 'var(--radius-sm)',
          padding: 10,
          background: 'var(--bg-panel)',
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <input
              className="input"
              style={{ fontSize: 12.5, fontWeight: 700, padding: '3px 6px', width: '100%' }}
              value={pt.name}
              onChange={(e) => updatePartInScope(scope, pt.id, (x) => ({ ...x, name: e.target.value }))}
            />
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>{pt.evidence}</div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            title="Remove part"
            onClick={() => removePartInScope(scope, pt.id)}
          >
            <Trash2 size={12} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {badgeLabel && (
            <span
              className="tag mono"
              style={{
                fontSize: 9.5,
                color: pt.consolidatedFromBoardId ? 'var(--emerald)' : 'var(--accent)',
                borderColor: pt.consolidatedFromBoardId ? 'var(--emerald)' : 'var(--accent-border)',
              }}
            >
              {badgeLabel}
            </span>
          )}
          <span className="tag mono" style={{ fontSize: 10 }}>{pt.kind}</span>
          {pt.i2cAddress && <span className="tag mono" style={{ fontSize: 10 }}>I2C {pt.i2cAddress}</span>}
          {(pt.config.handshake_steps?.length ?? 0) > 0 && (
            <span className="tag mono" style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
              {pt.config.handshake_steps!.length} handshake step(s)
            </span>
          )}
          {pt.config.spi_slave?.enabled && (
            <span className="tag mono" style={{ fontSize: 10, color: 'var(--violet)', borderColor: 'var(--violet)' }}>
              SPI Slave Mode {pt.config.spi_slave.spi_mode} ({pt.config.spi_slave.rules.length} rules
              {pt.config.spi_slave.miso_high_z ? ' · High-Z MISO' : ''})
            </span>
          )}
          {pt.pins.map((p, idx) => (
            <span key={`${p.role}-${idx}`} className="pin-pill mono" style={{ fontSize: 10 }}>
              {formatBoardGpioLabel(boardProf, p.gpio)} · {p.role}
            </span>
          ))}
        </div>

        {/* Inline SPI Slave Quick Controls (High-Z MISO toggle + Add/Inspect Command Rules) */}
        {pt.config.spi_slave?.enabled && (() => {
          const spiCfg = pt.config.spi_slave;
          const draftKey = `${scope}:${pt.id}`;
          const draft = newRuleDrafts[draftKey] ?? { cmd: '0xD7', resp: '0x8C', dummy: 0 };
          return (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 4,
                padding: '7px 8px',
                background: 'var(--bg-surface)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                fontSize: 11,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(spiCfg.miso_high_z)}
                    onChange={(e) =>
                      updatePartInScope(scope, pt.id, (x) => ({
                        ...x,
                        config: {
                          ...x.config,
                          spi_slave: x.config.spi_slave ? { ...x.config.spi_slave, miso_high_z: e.target.checked } : null,
                        },
                      }))
                    }
                  />
                  High-Z (Tri-State) MISO when CS idle
                </label>
                <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  CS {spiCfg.cs_active_low ? 'Active LOW' : 'Active HIGH'} · Mode {spiCfg.spi_mode}
                </span>
              </div>

              {spiCfg.rules.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {spiCfg.rules.map((r) => (
                    <div
                      key={r.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                        padding: '3px 6px',
                        background: 'var(--bg-panel)',
                        borderRadius: 4,
                        fontSize: 10.5,
                      }}
                    >
                      <span className="mono">
                        <strong>{r.command_hex}</strong> ({r.name}) →{' '}
                        {r.response_mode === 'lut_random'
                          ? `LUT ${r.total_length ?? 128}B`
                          : r.response_hex || '0x00'}
                        {r.dummy_bytes > 0 ? ` (+${r.dummy_bytes} dummy)` : ''}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ padding: '1px 4px' }}
                        title="Remove SPI rule"
                        onClick={() =>
                          updatePartInScope(scope, pt.id, (x) => ({
                            ...x,
                            config: {
                              ...x.config,
                              spi_slave: x.config.spi_slave
                                ? { ...x.config.spi_slave, rules: x.config.spi_slave.rules.filter((rr) => rr.id !== r.id) }
                                : null,
                            },
                          }))
                        }
                      >
                        <Trash2 size={10} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 10.5, color: 'var(--amber-text)' }}>
                  No command opcodes auto-detected — add your command → response rule below:
                </div>
              )}

              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  className="input mono"
                  style={{ width: 64, padding: '2px 5px', fontSize: 10.5 }}
                  value={draft.cmd}
                  onChange={(e) => setNewRuleDrafts((p) => ({ ...p, [draftKey]: { ...draft, cmd: e.target.value } }))}
                  placeholder="0xD7"
                  title="Command opcode hex"
                />
                <span style={{ fontSize: 10.5 }}>→</span>
                <input
                  className="input mono"
                  style={{ flex: 1, minWidth: 90, padding: '2px 5px', fontSize: 10.5 }}
                  value={draft.resp}
                  onChange={(e) => setNewRuleDrafts((p) => ({ ...p, [draftKey]: { ...draft, resp: e.target.value } }))}
                  placeholder="0x8C (or space-separated bytes)"
                  title="Response bytes hex"
                />
                <input
                  type="number"
                  min={0}
                  max={64}
                  className="input mono"
                  style={{ width: 52, padding: '2px 5px', fontSize: 10.5 }}
                  value={draft.dummy}
                  onChange={(e) => setNewRuleDrafts((p) => ({ ...p, [draftKey]: { ...draft, dummy: Number(e.target.value) || 0 } }))}
                  title="Dummy lead-in bytes"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '2px 7px', fontSize: 10.5 }}
                  onClick={() => {
                    const cmd = draft.cmd.trim() || '0x00';
                    const resp = draft.resp.trim() || '0x00';
                    updatePartInScope(scope, pt.id, (x) => ({
                      ...x,
                      config: {
                        ...x.config,
                        spi_slave: x.config.spi_slave
                          ? {
                              ...x.config.spi_slave,
                              rules: [
                                ...x.config.spi_slave.rules,
                                {
                                  id: `spis-${Date.now().toString(36)}`,
                                  enabled: true,
                                  name: `CMD_${cmd.replace(/^0x/i, '').toUpperCase()}`,
                                  command_hex: cmd.startsWith('0x') ? cmd : `0x${cmd}`,
                                  dummy_bytes: Math.max(0, draft.dummy),
                                  dummy_fill_hex: null,
                                  response_mode: 'static',
                                  response_hex: resp,
                                  notes: 'Added in Project Builder',
                                },
                              ],
                            }
                          : null,
                      },
                    }));
                  }}
                >
                  <Plus size={10} /> Add Rule
                </button>
              </div>
            </div>
          );
        })()}

        {linked ? (
          <div
            className="callout success"
            style={{
              fontSize: 11,
              padding: '5px 8px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 6,
            }}
          >
            <span>
              <strong>{pt.customPart ? 'Custom Catalog Part:' : 'Linked Catalog:'}</strong> {linked.name}
              {pt.interfaceLabel && (
                <span className="tag mono" style={{ fontSize: 9.5, marginLeft: 6, color: '#38bdf8', borderColor: '#38bdf8' }}>
                  {pt.interfaceLabel}
                </span>
              )}
            </span>
            {onInspectCatalogPart && !pt.customPart && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ fontSize: 10, padding: '1px 5px' }}
                onClick={() => onInspectCatalogPart(linked.id, linked.name)}
              >
                View ↗
              </button>
            )}
          </div>
        ) : (
          <div style={{ fontSize: 11, color: 'var(--amber-text)' }}>
            Not linked to a catalog entry yet — connect below or author a custom part.
          </div>
        )}

        {/* Catalog Interfacing Option Switcher (Bundled Bus OR Dual-Path / Domain Retrofit) */}
        {hasInterfaceOptions && linked && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ padding: '2px 5px', fontSize: 11, fontWeight: 700, color: '#38bdf8' }}
                onClick={() => setIfacePanelOpen((prev) => ({ ...prev, [pt.id]: !ifaceOpen }))}
              >
                {ifaceOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                Catalog Interfacing Options
                {isBundledBus && busProfile ? ` (${busProfile.interfaces.length} modes)` : ' (Control & Monitor Paths)'}
              </button>
              <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                Switching updates target pins, expected data format &amp; calibrations
              </span>
            </div>

            {ifaceOpen && isBundledBus && busSel && (
              <BundledBusConfigurator
                item={linked}
                selection={busSel}
                allowAddressEdit={true}
                compact={true}
                onChange={(nextSel) => handleChangeBundledBusOption(scope, pt, nextSel)}
              />
            )}

            {ifaceOpen && isDualPath && retroSel && (
              <ApplianceOptionGroups
                item={linked}
                compact={true}
                control={retroSel.control}
                monitor={retroSel.monitor}
                controlGpio={pt.pins[0]?.gpio ?? 14}
                monitorGpio={
                  isMonitorAdcOption(retroSel.monitor)
                    ? (boardProf.adc_gpios[0] ?? 26)
                    : (pt.pins[1]?.gpio ?? 16)
                }
                onChangeControl={(nextCtrl) =>
                  handleChangeRetrofitOption(scope, pt, { control: nextCtrl, monitor: retroSel.monitor })
                }
                onChangeMonitor={(nextMon) =>
                  handleChangeRetrofitOption(scope, pt, { control: retroSel.control, monitor: nextMon })
                }
              />
            )}
          </div>
        )}

        {/* Expected Data Format & Calibration Summary + Quick Inline Override */}
        {(linked || pt.isCatalogDevice || pt.formulaHint || pt.config.bus_protocol || pt.config.unit) && (
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 5,
              padding: '6px 8px',
              background: 'var(--bg-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
              fontSize: 11,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                <strong style={{ fontSize: 10.8, color: 'var(--text-secondary)' }}>Data Format &amp; Calibration:</strong>
                {pt.config.bus_protocol && (
                  <span className="tag mono" style={{ fontSize: 9.8, color: '#38bdf8', borderColor: '#38bdf8' }}>
                    protocol: {pt.config.bus_protocol}
                  </span>
                )}
                {pt.config.unit && (
                  <span className="tag mono" style={{ fontSize: 9.8 }}>unit: {pt.config.unit}</span>
                )}
                <span className="tag mono" style={{ fontSize: 9.8 }}>
                  scale: {pt.config.scale} · offset: {pt.config.offset}
                </span>
                {(pt.config.bus_channels?.filter((c) => c.enabled).length ?? 0) > 0 && (
                  <span className="tag mono" style={{ fontSize: 9.8, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                    {pt.config.bus_channels!.filter((c) => c.enabled).length} bus channel(s)
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ padding: '1px 6px', fontSize: 10.2 }}
                onClick={() => setCalibEditorOpen((prev) => ({ ...prev, [pt.id]: !calibOpen }))}
              >
                <SlidersHorizontal size={10} /> {calibOpen ? 'Hide' : 'Edit Format'}
              </button>
            </div>
            {(pt.formulaHint || linked?.formula_description) && (
              <div className="mono" style={{ fontSize: 10.3, color: 'var(--amber-text)' }}>
                {pt.formulaHint || linked?.formula_description}
              </div>
            )}
            {calibOpen && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: 6, paddingTop: 4, borderTop: '1px dashed var(--border)' }}>
                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10 }}>Bus Protocol</label>
                  <input
                    className="input mono"
                    style={{ fontSize: 10.5, padding: '3px 6px' }}
                    value={pt.config.bus_protocol ?? ''}
                    placeholder="e.g. davis_loop, modbus_rtu"
                    onChange={(e) =>
                      updatePartInScope(scope, pt.id, (x) => ({
                        ...x,
                        config: { ...x.config, bus_protocol: e.target.value.trim() || null },
                      }))
                    }
                  />
                </div>
                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10 }}>Unit</label>
                  <input
                    className="input mono"
                    style={{ fontSize: 10.5, padding: '3px 6px' }}
                    value={pt.config.unit}
                    placeholder="°F, mph, sccm"
                    onChange={(e) =>
                      updatePartInScope(scope, pt.id, (x) => ({
                        ...x,
                        config: { ...x.config, unit: e.target.value },
                      }))
                    }
                  />
                </div>
                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10 }}>Scale</label>
                  <input
                    type="number"
                    step="any"
                    className="input mono"
                    style={{ fontSize: 10.5, padding: '3px 6px' }}
                    value={pt.config.scale}
                    onChange={(e) =>
                      updatePartInScope(scope, pt.id, (x) => ({
                        ...x,
                        config: { ...x.config, scale: Number(e.target.value) || 0 },
                      }))
                    }
                  />
                </div>
                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10 }}>Offset</label>
                  <input
                    type="number"
                    step="any"
                    className="input mono"
                    style={{ fontSize: 10.5, padding: '3px 6px' }}
                    value={pt.config.offset}
                    onChange={(e) =>
                      updatePartInScope(scope, pt.id, (x) => ({
                        ...x,
                        config: { ...x.config, offset: Number(e.target.value) || 0 },
                      }))
                    }
                  />
                </div>
                <div className="field" style={{ gap: 2, gridColumn: '1 / -1' }}>
                  <label style={{ fontSize: 10 }}>Expected Data Format / Calibration Formula Note</label>
                  <input
                    className="input mono"
                    style={{ fontSize: 10.5, padding: '3px 6px' }}
                    value={pt.formulaHint ?? linked?.formula_description ?? ''}
                    placeholder="e.g. 19200 8N1 LOOP2 binary frames · Temp = raw × 0.1 °F"
                    onChange={(e) =>
                      updatePartInScope(scope, pt.id, (x) => ({
                        ...x,
                        formulaHint: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Target Device Pins & Rename Labels Editor */}
        {showTargetPinTools && (
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 5,
              padding: '6px 8px',
              background: 'var(--bg-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ padding: '1px 4px', fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' }}
                onClick={() => setPinEditorOpen((prev) => ({ ...prev, [pt.id]: !pinsOpen }))}
              >
                {pinsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <Tag size={11} color="var(--emerald)" />
                Target Pins &amp; Rename Labels ({targetPinEntries.length})
              </button>
              <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                Rename pins for clarity or add extra terminals — syncs wires &amp; diagram live
              </span>
            </div>

            {pinsOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {targetPinEntries.map((entry, idx) => {
                  const dKey = `${pt.id}::${entry.pin}`;
                  const draftVal = pinRenameDrafts[dKey] ?? entry.pin;
                  const dirty = draftVal.trim() !== '' && draftVal.trim() !== entry.pin;
                  return (
                    <div
                      key={`${entry.pin}-${idx}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        flexWrap: 'wrap',
                        padding: '3px 6px',
                        borderRadius: 4,
                        background: 'var(--bg-panel)',
                        border: entry.wired ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid var(--border)',
                        fontSize: 10.5,
                      }}
                    >
                      <span className="tag mono" style={{ fontSize: 9.2, textTransform: 'uppercase' }}>
                        {entry.category}
                      </span>
                      <input
                        className="input mono"
                        style={{ flex: 1, minWidth: 165, padding: '2px 6px', fontSize: 10.8 }}
                        value={draftVal}
                        onChange={(e) =>
                          setPinRenameDrafts((prev) => ({ ...prev, [dKey]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleRenameTargetPin(scope, pt, entry.pin, draftVal);
                          }
                        }}
                        title="Type a clearer pin name and press Enter or click Rename"
                      />
                      {entry.wired ? (
                        <span className="tag mono" style={{ fontSize: 9.2, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                          wired
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ padding: '2px 7px', fontSize: 10 }}
                          title={`Add a new wire connected to ${pt.name} · ${entry.pin}`}
                          onClick={() => {
                            const sig = signalFromModeOrPin(entry.pin);
                            const defaultFrom =
                              getNodeSelectablePins({
                                nodeId: 'primary',
                                boardId: previewBoardId,
                                parts,
                                companions,
                                connections,
                              })[0]?.label ?? formatBoardGpioLabel(previewBoard, previewBoard.valid_gpios[0] ?? 0);
                            const newWireId = `wire-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
                            setConnections((prev) => [
                              ...prev,
                              {
                                id: newWireId,
                                from_node: 'primary',
                                from_pin: defaultFrom,
                                to_node: pt.id,
                                to_pin: entry.pin,
                                signal: sig,
                                inline_note: null,
                                auto: false,
                              },
                            ]);
                            setConnToNode(pt.id);
                            setConnToPin(entry.pin);
                            setEditingWireId(newWireId);
                          }}
                        >
                          <Plus size={10} /> Wire Pin
                        </button>
                      )}
                      {dirty && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          style={{ padding: '2px 7px', fontSize: 10 }}
                          onClick={() => handleRenameTargetPin(scope, pt, entry.pin, draftVal)}
                        >
                          <Check size={10} /> Rename
                        </button>
                      )}
                    </div>
                  );
                })}

                <div style={{ display: 'flex', gap: 5, alignItems: 'center', marginTop: 2 }}>
                  <input
                    className="input mono"
                    style={{ flex: 1, fontSize: 10.8, padding: '3px 7px' }}
                    value={newTargetPinDrafts[pt.id] ?? ''}
                    onChange={(e) =>
                      setNewTargetPinDrafts((prev) => ({ ...prev, [pt.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomTargetPin(scope, pt);
                      }
                    }}
                    placeholder='Add target pin (e.g. "Console Pin 1 (SPI MOSI)" or "Logger CS")...'
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ fontSize: 10.5, padding: '3px 8px' }}
                    onClick={() => handleAddCustomTargetPin(scope, pt)}
                  >
                    <Plus size={11} /> Add Pin
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={() => openCatalogLinker(scope, pt)}>
            <Search size={11} /> {linked ? 'Change Catalog Part' : 'Link Catalog Part'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setCustomModalTarget({ scope, partId: pt.id });
              setCustomModalOpen(true);
            }}
          >
            <Plus size={11} /> Author Custom Part
          </button>
        </div>

        {isLinkingHere && (
          <div
            style={{
              border: '1px solid var(--accent)',
              borderRadius: 4,
              padding: 8,
              background: 'var(--bg-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ fontSize: 11.5, flex: 1 }}
                value={catalogSearchQ}
                onChange={(e) => searchCatalogInline(e.target.value)}
                placeholder="Search 20,000+ catalog parts..."
              />
              <button type="button" className="btn btn-sm" onClick={() => setLinkingTarget(null)}>
                Close
              </button>
            </div>
            {catalogSearching ? (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Searching catalog…</div>
            ) : catalogResults.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                No catalog matches — click <strong>Author Custom Part</strong> to add it!
              </div>
            ) : (
              <div style={{ maxHeight: 150, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {catalogResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="btn btn-sm"
                    style={{ justifyContent: 'space-between', textAlign: 'left', fontSize: 11 }}
                    onClick={() => linkCatalogItemToPart(scope, pt.id, item)}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.name}
                    </span>
                    <span className="mono" style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                      {item.source}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="builder-page">
      <div className="builder-page-inner">
        {/* Hero Header */}
        <div className="comp-card" style={{ gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Wrench size={18} color="var(--accent)" />
                Code-to-Project Builder &amp; Multi-MCU Studio
              </h2>
              <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Import working code for a single MCU — or pair a Main Controller (e.g. Raspberry Pi / Pico W) with one or
                more Companion MCUs (e.g. ATtiny85, CH32V003) using separate code boxes. MCUHive automatically checks
                whether companion boards can be eliminated by absorbing their generalized handshake logic onto free main-controller pins!
              </p>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm ${libraryOpen ? 'btn-primary' : ''}`}
                onClick={() => {
                  const next = !libraryOpen;
                  setLibraryOpen(next);
                  if (next) loadProjectLibrary();
                }}
              >
                <FolderOpen size={13} /> Load Project ({localProjects.length} Local)
              </button>
              {onApplyToAdoptedMcu && parts.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-emerald"
                  onClick={() => {
                    const allPartsEverywhere = [...parts, ...companions.flatMap((c) => c.parts)];
                    const allCustom = [
                      ...customParts,
                      ...allPartsEverywhere
                        .map((pt) => pt.customPart)
                        .filter((c): c is CatalogHardware => Boolean(c)),
                    ];
                    const dedupCustom = Array.from(new Map(allCustom.map((c) => [c.id, c])).values());
                    onApplyToAdoptedMcu({
                      blueprint: buildCurrentBlueprint(),
                      customParts: dedupCustom,
                      submission: initialSubmission ?? null,
                    });
                  }}
                >
                  <Zap size={13} /> Apply to Adopted MCU{devices.length > 0 ? ` (${devices.length})` : ''}
                </button>
              )}
              {!isStandaloneBoard(previewBoard) && onCloneToProvision && parts.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onCloneToProvision(buildCurrentBlueprint())}
                >
                  <Cpu size={13} /> Adopt &amp; Provision New MCU
                </button>
              )}
            </div>
          </div>

          {/* Saved Local & Community Projects Library Drawer */}
          {libraryOpen && (
            <div
              style={{
                borderTop: '1px solid var(--border)',
                paddingTop: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div className="window-pills">
                  <button
                    type="button"
                    className={`window-pill ${libraryTab === 'local' ? 'active' : ''}`}
                    onClick={() => setLibraryTab('local')}
                  >
                    <HardDrive size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                    Saved Local Projects ({localProjects.length})
                  </button>
                  <button
                    type="button"
                    className={`window-pill ${libraryTab === 'community' ? 'active' : ''}`}
                    onClick={() => setLibraryTab('community')}
                  >
                    <Globe size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                    Community Hub ({communityProjects.length})
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 200, maxWidth: 340 }}>
                  <input
                    className="input"
                    style={{ flex: 1, fontSize: 11.5 }}
                    placeholder="Filter saved or community projects..."
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') loadProjectLibrary(e.currentTarget.value);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={loadingLibrary}
                    onClick={() => loadProjectLibrary()}
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>

              {libraryTab === 'community' && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Community Registry: <code className="mono">{libraryHubUrl}</code>
                  {libraryRemoteErr && (
                    <span style={{ color: 'var(--amber-text)', marginLeft: 8 }}>
                      ({libraryRemoteErr})
                    </span>
                  )}
                </div>
              )}

              {loadingLibrary ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '12px 0' }}>
                  Loading projects…
                </div>
              ) : (libraryTab === 'local' ? localProjects : communityProjects).length === 0 ? (
                <div className="callout" style={{ fontSize: 11.5 }}>
                  {libraryTab === 'local'
                    ? 'No locally saved projects yet. Build a project below and click "Save Locally (This Server Only)" in Step 5.'
                    : 'No community projects matched your search yet.'}
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 310px), 1fr))', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
                  {(libraryTab === 'local' ? localProjects : communityProjects).map((sub) => {
                    const bp = sub.payload?.device_blueprint as DeviceBlueprint | undefined;
                    const cParts = Array.isArray(sub.payload?.custom_parts)
                      ? (sub.payload.custom_parts as CatalogHardware[])
                      : [];
                    return (
                      <div
                        key={sub.id}
                        style={{
                          border: '1px solid var(--border)',
                          borderRadius: 'var(--radius-sm)',
                          padding: 9,
                          background: 'var(--bg-surface)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 700 }}>{sub.title}</div>
                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              <span className="mono">{getBoardProfile(sub.board_type).short_name}</span> ·{' '}
                              {bp?.components?.length ?? 0} part(s) · {sub.category}
                            </div>
                          </div>
                          <span
                            className="tag mono"
                            style={{
                              fontSize: 9.2,
                              color: sub.status === 'local' ? 'var(--accent)' : 'var(--emerald)',
                              borderColor: sub.status === 'local' ? 'var(--accent-border)' : 'var(--emerald)',
                            }}
                          >
                            {sub.status === 'local' ? 'LOCAL ONLY' : sub.status.toUpperCase()}
                          </span>
                        </div>
                        {sub.summary && (
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                            {sub.summary.slice(0, 120)}{sub.summary.length > 120 ? '…' : ''}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 'auto' }}>
                          {onLoadSubmission && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                onLoadSubmission(sub);
                                setLibraryOpen(false);
                              }}
                            >
                              <FolderOpen size={11} /> Open in Builder
                            </button>
                          )}
                          {bp && onApplyToAdoptedMcu && (
                            <button
                              type="button"
                              className="btn btn-sm btn-emerald"
                              onClick={() =>
                                onApplyToAdoptedMcu({
                                  blueprint: bp,
                                  customParts: cParts,
                                  submission: sub,
                                })
                              }
                            >
                              <Zap size={11} /> Apply to MCU
                            </button>
                          )}
                          {libraryTab === 'local' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              title="Delete locally saved project"
                              onClick={() => handleDeleteSavedProject(sub.id)}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 1: Pick Main Controller & Companion MCU(s) + Separate Code Import Boxes */}
        <div className="comp-card" style={{ gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <FileCode2 size={14} color="var(--accent)" /> 1. Main Controller &amp; Companion MCU Code Import
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sm" onClick={loadRpiAttinyPairSample}>
                <Layers size={12} /> Load RPi (UART) + ATtiny85 (SPI High-Z) Sample
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setCompanions([]);
                  setConsolidationUndo(null);
                  setFilename('greenhouse_sensor_hub.ino');
                  setCode(SAMPLE_ARDUINO_PROJECT);
                  runCodeAnalysis(SAMPLE_ARDUINO_PROJECT, 'greenhouse_sensor_hub.ino');
                }}
              >
                Arduino Sample
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setCompanions([]);
                  setConsolidationUndo(null);
                  setFilename('ch32v003_spi_slave.c');
                  setCode(SAMPLE_CH32V_SLAVE);
                  runCodeAnalysis(SAMPLE_CH32V_SLAVE, 'ch32v003_spi_slave.c');
                }}
              >
                CH32V003 ($0.10) Sample
              </button>
            </div>
          </div>

          {/* Primary / Main Controller Code Box */}
          <div
            style={{
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-sm)',
              padding: 12,
              background: 'var(--bg-panel)',
              display: 'flex',
              flexDirection: 'column',
              gap: 9,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="tag" style={{ color: 'var(--accent)', borderColor: 'var(--accent-border)' }}>
                  MAIN CONTROLLER
                </span>
                <select
                  className="select mono"
                  style={{ width: 'auto', minWidth: 250 }}
                  value={sourceBoardId}
                  onChange={(e) => {
                    setSourceBoardId(e.target.value);
                    setPreviewBoardId(e.target.value);
                  }}
                >
                  <optgroup label="Adoptable Hub Boards (Wi-Fi / Linux Pi / USB Bridge)">
                    {ADOPTABLE_BOARDS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.logic_voltage_v}V)
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label='Standalone ("Flash-and-Forget") MCUs'>
                    {STANDALONE_BOARDS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.logic_voltage_v}V)
                      </option>
                    ))}
                  </optgroup>
                </select>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {sourceBoard.chip} · {sourceBoard.logic_voltage_v}V · {sourceBoard.valid_gpios.length} GPIOs ·{' '}
                  {sourceBoard.adc_gpios.length} ADC
                </span>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  ref={codeFileRef}
                  type="file"
                  accept=".c,.cpp,.cc,.h,.hpp,.ino,.py,.txt"
                  style={{ display: 'none' }}
                  onChange={handleUploadCodeFile}
                />
                <button type="button" className="btn btn-sm" onClick={() => codeFileRef.current?.click()}>
                  <FileUp size={12} /> {filename ? `File: ${filename}` : 'Upload Main Code'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!code.trim()}
                  onClick={() => runCodeAnalysis(code, filename, sourceBoardId)}
                >
                  <Sparkles size={12} /> Analyze Main Code
                </button>
              </div>
            </div>

            <textarea
              className="input mono"
              rows={7}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={`Paste ${sourceBoard.short_name} firmware/script (Python RPi.GPIO/MicroPython, Pico SDK C, Arduino .ino, ESP-IDF, STM32 HAL, CH32V, AVR, etc.)...`}
              style={{ fontSize: 11.5, lineHeight: 1.45, resize: 'vertical' }}
            />

            {analysis && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                <span className="tag" style={{ color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                  ✓ {analysis.frameworkLabel}
                </span>
                <span className="tag mono">{parts.length} part(s)</span>
                {analysis.handshake.serial && (
                  <span className="tag mono" style={{ color: 'var(--accent)', borderColor: 'var(--accent-border)' }}>
                    UART {analysis.handshake.serial.baud_rate} bps
                  </span>
                )}
                {analysis.handshake.spiSlave?.enabled && (
                  <span className="tag mono" style={{ color: 'var(--violet)', borderColor: 'var(--violet)' }}>
                    SPI Slave ({analysis.handshake.spiSlave.rules.length} rules
                    {analysis.handshake.spiSlave.miso_high_z ? ' · High-Z MISO' : ''})
                  </span>
                )}
                {analysis.detectedI2cAddresses.length > 0 && (
                  <span className="tag mono">I2C: {analysis.detectedI2cAddresses.join(', ')}</span>
                )}
                {analysis.detectedLibraries.slice(0, 4).map((l) => (
                  <span key={l} className="tag mono">{l}</span>
                ))}
              </div>
            )}

            {renderParserAssist({
              scopeKey: 'primary',
              boardProf: sourceBoard,
              hints: primaryHints,
              onChangeHints: setPrimaryHints,
              onReanalyze: (nextH) => runCodeAnalysis(code, filename, sourceBoardId, nextH),
              codeAnalysis: analysis,
              hasCode: Boolean(code.trim()),
            })}
          </div>

          {/* Undo Consolidation Banner (when a companion MCU was just absorbed into Main Controller!) */}
          {consolidationUndo && (
            <div
              className="callout success"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                fontSize: 12,
              }}
            >
              <div>
                <strong>
                  <Zap size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Consolidated into {consolidationUndo.targetBoardShortName}:
                </strong>{' '}
                {consolidationUndo.absorbedSummary}
              </div>
              <button type="button" className="btn btn-sm" onClick={handleUndoConsolidation}>
                <RotateCcw size={12} /> Undo &amp; Restore {getBoardProfile(consolidationUndo.companion.boardId).short_name}
              </button>
            </div>
          )}

          {/* Companion / Secondary MCU Code Boxes */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              <strong>Connected Companion / Secondary MCUs ({companions.length}):</strong>{' '}
              Add a separate code box for an ATtiny85, ATtiny1616, CH32V003, Pro Mini, or RP2040-Zero connected to your main board.
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sm" onClick={() => addCompanionBoard('attiny85', 'gpio')}>
                <Plus size={12} /> Add ATtiny85
              </button>
              <button type="button" className="btn btn-sm" onClick={() => addCompanionBoard('ch32v003', 'spi')}>
                <Plus size={12} /> Add Companion MCU
              </button>
            </div>
          </div>

          {companions.map((comp, idx) => {
            const compBoard = getBoardProfile(comp.boardId);
            const report = consolidationReports.get(comp.id);
            const verdictBorder =
              report?.verdict === 'can_consolidate'
                ? 'var(--emerald)'
                : report?.verdict === 'conditional'
                  ? 'var(--amber)'
                  : report?.verdict === 'keep_companion'
                    ? 'var(--rose)'
                    : 'var(--border)';

            return (
              <div
                key={comp.id}
                style={{
                  border: '1px solid var(--accent-border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: 12,
                  background: 'var(--bg-panel)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span className="tag" style={{ color: 'var(--violet)', borderColor: 'var(--violet)' }}>
                      COMPANION MCU #{idx + 1}
                    </span>
                    <select
                      className="select mono"
                      style={{ width: 'auto', minWidth: 220 }}
                      value={comp.boardId}
                      onChange={(e) => {
                        const nb = getBoardProfile(e.target.value);
                        updateCompanion(comp.id, { boardId: nb.id, label: `${nb.short_name} Companion` });
                        if (comp.code.trim()) {
                          analyzeCompanionCode(comp.id, comp.code, comp.filename, nb.id);
                        }
                      }}
                    >
                      <optgroup label='Standalone ("Flash-and-Forget") MCUs'>
                        {STANDALONE_BOARDS.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.logic_voltage_v}V)
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Adoptable Boards (Used as Secondary Helper)">
                        {ADOPTABLE_BOARDS.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.logic_voltage_v}V)
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <select
                      className="select mono"
                      style={{ width: 'auto' }}
                      value={comp.linkBus}
                      title="How this companion MCU connects to the Main Controller"
                      onChange={(e) => updateCompanion(comp.id, { linkBus: e.target.value as CompanionLinkBus })}
                    >
                      <option value="gpio">Link: GPIO Trigger</option>
                      <option value="spi">Link: SPI Bus</option>
                      <option value="i2c">Link: I2C Bus</option>
                      <option value="uart">Link: UART Serial</option>
                      <option value="independent">Link: Independent</option>
                    </select>
                    <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {compBoard.chip} · {compBoard.logic_voltage_v}V
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      ref={(el) => {
                        compFileInputRefs.current[comp.id] = el;
                      }}
                      type="file"
                      accept=".c,.cpp,.cc,.h,.hpp,.ino,.py,.txt"
                      style={{ display: 'none' }}
                      onChange={(e) => handleUploadCompanionCodeFile(comp.id, e)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => compFileInputRefs.current[comp.id]?.click()}
                    >
                      <FileUp size={12} /> {comp.filename ? `File: ${comp.filename}` : `Upload ${compBoard.short_name} Code`}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!comp.code.trim()}
                      onClick={() => analyzeCompanionCode(comp.id, comp.code, comp.filename, comp.boardId)}
                    >
                      <Sparkles size={12} /> Analyze {compBoard.short_name} Code
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="Remove companion MCU"
                      onClick={() => removeCompanion(comp.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <textarea
                  className="input mono"
                  rows={6}
                  value={comp.code}
                  onChange={(e) => updateCompanion(comp.id, { code: e.target.value })}
                  placeholder={`Paste ${compBoard.short_name} firmware/sketch (e.g. AVR DDRB/PORTB/PINB, Arduino .ino, ch32fun, SPI slave handler, or wake/handshake timing loop)...`}
                  style={{ fontSize: 11.5, lineHeight: 1.45, resize: 'vertical' }}
                />

                {comp.analysis && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                    <span className="tag" style={{ color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                      ✓ {comp.analysis.frameworkLabel}
                    </span>
                    <span className="tag mono">{comp.parts.length} part(s)</span>
                    {comp.analysis.handshake.steps.length > 0 && (
                      <span className="tag mono" style={{ color: 'var(--accent)', borderColor: 'var(--accent-border)' }}>
                        {comp.analysis.handshake.steps.length} generalized handshake step(s)
                      </span>
                    )}
                    {comp.analysis.handshake.spiSlave?.enabled && (
                      <span className="tag mono" style={{ color: 'var(--violet)', borderColor: 'var(--violet)' }}>
                        SPI Slave ({comp.analysis.handshake.spiSlave.rules.length} rules
                        {comp.analysis.handshake.spiSlave.miso_high_z ? ' · High-Z MISO' : ''})
                      </span>
                    )}
                  </div>
                )}

                {renderParserAssist({
                  scopeKey: comp.id,
                  boardProf: compBoard,
                  hints: comp.parserHints ?? { roleHint: 'auto' },
                  onChangeHints: (nextH) => updateCompanion(comp.id, { parserHints: nextH }),
                  onReanalyze: (nextH) => analyzeCompanionCode(comp.id, comp.code, comp.filename, comp.boardId, nextH),
                  codeAnalysis: comp.analysis,
                  hasCode: Boolean(comp.code.trim()),
                })}

                {/* Live Multi-MCU Consolidation Advisor */}
                {report && (
                  <div
                    style={{
                      border: `1px solid ${verdictBorder}`,
                      borderRadius: 'var(--radius-sm)',
                      padding: '9px 11px',
                      background:
                        report.verdict === 'can_consolidate'
                          ? 'var(--emerald-soft)'
                          : report.verdict === 'conditional'
                            ? 'var(--amber-soft)'
                            : report.verdict === 'keep_companion'
                              ? 'var(--rose-soft)'
                              : 'var(--bg-surface)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Zap size={13} color={verdictBorder} />
                        <span>{report.headline}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        {report.verdict !== 'needs_code' && (
                          <span className="tag mono" style={{ fontSize: 10 }}>
                            Pins: +{report.neededGpios} GPIO ({report.freeGpios} free)
                            {report.neededAdcs > 0 ? ` · +${report.neededAdcs} ADC (${report.freeAdcs} free)` : ''}
                          </span>
                        )}
                        {(report.verdict === 'can_consolidate' || report.verdict === 'conditional') && (
                          <button
                            type="button"
                            className="btn btn-sm btn-emerald"
                            onClick={() => handleConsolidateCompanion(comp.id)}
                          >
                            <Zap size={12} /> Consolidate onto {previewBoard.short_name} &amp; Remove {compBoard.short_name}
                          </button>
                        )}
                      </div>
                    </div>

                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                      {report.summary}
                    </div>

                    {report.reasons.length > 0 && (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: 'var(--text-primary)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {report.reasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    )}

                    {report.cautions.length > 0 && (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: 'var(--amber-text)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {report.cautions.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    )}

                    {report.blockers.length > 0 && (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: 'var(--rose)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {report.blockers.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    )}

                    {report.suggestedBetterMainBoards.length > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                        <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          Want to drop {compBoard.short_name}? Try switching Target Main Board to:
                        </span>
                        {report.suggestedBetterMainBoards.map((bid) => {
                          const b = getBoardProfile(bid);
                          return (
                            <button
                              key={bid}
                              type="button"
                              className="btn btn-sm"
                              style={{ fontSize: 11, padding: '3px 8px' }}
                              onClick={() => setPreviewBoardId(bid)}
                            >
                              Switch to {b.short_name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Step 2: Connected Parts & Catalog Linking (Primary + Any Active Companion MCUs) */}
        <div className="comp-card" style={{ gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Link2 size={14} color="var(--accent)" /> 2. Connected Parts &amp; Hardware Catalog Links ({totalPartsCount})
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={openAddCatalogDrawer}
              >
                <Search size={12} /> {addCatalogOpen ? 'Close Catalog Picker' : '+ Add Device from Catalog'}
              </button>
              <button type="button" className="btn btn-sm" onClick={addManualPart}>
                <Plus size={12} /> Add Blank Part
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setCustomModalTarget(null);
                  setCustomModalOpen(true);
                }}
              >
                <Plus size={12} /> Create Missing Custom Part
              </button>
            </div>
          </div>

          {/* Live 20,000+ Catalog Device Picker Drawer */}
          {addCatalogOpen && (
            <div
              style={{
                border: '1px solid var(--accent)',
                borderRadius: 'var(--radius-sm)',
                padding: 10,
                background: 'var(--bg-surface)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <strong>Add a target device, appliance, sensor, or module from the 20,000+ Catalog:</strong>{' '}
                Adding a catalog device puts it directly into your Project Wiring Diagram and automatically wires matching UART / SPI / I2C / GND buses from your Main Controller &amp; Companion MCU(s)!
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1, fontSize: 12 }}
                  value={addCatalogQ}
                  onChange={(e) => searchAddCatalog(e.target.value)}
                  placeholder="Search catalog (e.g. Coffee Maker, BME280, Relay, OLED, Servo, Modbus, Appliance)..."
                  autoFocus
                />
                <button type="button" className="btn btn-sm" onClick={() => setAddCatalogOpen(false)}>
                  Close
                </button>
              </div>
              {addCatalogSearching ? (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Searching 20,000+ catalog parts…</div>
              ) : addCatalogResults.length === 0 ? (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  No catalog match for &ldquo;{addCatalogQ}&rdquo; — click <strong>Create Missing Custom Part</strong> to author it!
                </div>
              ) : (
                <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {addCatalogResults.map((item) => {
                    const ifaceKind = getCatalogInterfaceKind(item);
                    const busProf = ifaceKind === 'bundled_bus' ? getBundledBusProfile(item) : null;
                    return (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 9px',
                          borderRadius: 5,
                          border: '1px solid var(--border)',
                          background: 'var(--bg-panel)',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.name}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                            <span>{item.category}</span>
                            {item.supply_voltage && <span className="mono">{item.supply_voltage}</span>}
                            {(item.pin_guide?.length ?? 0) > 0 && (
                              <span className="mono">{item.pin_guide!.length} pins</span>
                            )}
                            {ifaceKind === 'bundled_bus' && busProf && (
                              <span className="tag mono" style={{ fontSize: 9.2, color: '#38bdf8', borderColor: '#38bdf8' }}>
                                {busProf.interfaces.length > 1
                                  ? `${busProf.interfaces.length} interface options`
                                  : 'Multi-channel bus'}
                              </span>
                            )}
                            {ifaceKind === 'dual_path' && (
                              <span className="tag mono" style={{ fontSize: 9.2, color: '#38bdf8', borderColor: '#38bdf8' }}>
                                Multi-interface options
                              </span>
                            )}
                            <span className="mono">{item.source}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-emerald"
                          onClick={() => handleAddCatalogDevice(item)}
                        >
                          <Plus size={11} /> Add &amp; Auto-Wire
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {totalPartsCount === 0 ? (
            <div className="callout" style={{ fontSize: 12 }}>
              Upload or paste code above and click <strong>Analyze</strong>, or click <strong>Add Part Manually</strong> to wire up catalog items directly.
            </div>
          ) : (
            <>
              {parts.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {companions.length > 0 && (
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)' }}>
                      Main Controller ({sourceBoard.short_name}) — {parts.length} part(s)
                    </div>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 10 }}>
                    {parts.map((pt) =>
                      renderPartCard(
                        pt,
                        'primary',
                        pt.consolidatedFromBoardId ? previewBoard : sourceBoard,
                        pt.consolidatedFromBoardId
                          ? `✓ Consolidated from ${getBoardProfile(pt.consolidatedFromBoardId).short_name}`
                          : companions.length > 0
                            ? `Main: ${sourceBoard.short_name}`
                            : undefined,
                      ),
                    )}
                  </div>
                </div>
              )}

              {companions.map((comp) => {
                if (comp.parts.length === 0) return null;
                const cb = getBoardProfile(comp.boardId);
                return (
                  <div key={comp.id} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--violet)' }}>
                      Companion MCU ({cb.short_name} · {comp.linkBus.toUpperCase()} bridge) — {comp.parts.length} part(s)
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 10 }}>
                      {comp.parts.map((pt) => renderPartCard(pt, comp.id, cb, `Companion: ${cb.short_name}`))}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Step 2B: Connections & Wiring Between Boards & Catalog Devices */}
        <div className="comp-card" style={{ gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Zap size={14} color="var(--accent)" /> 2B. Connections &amp; Wiring Between Boards &amp; Parts ({connections.length})
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {parts
                .filter((p) => p.isCatalogDevice || p.linkedCatalogItem || p.customPart)
                .map((devPart) => (
                  <button
                    key={devPart.id}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleAutoWireTarget(devPart)}
                    title={`Auto-connect Main Controller & Companion MCU buses to ${devPart.name}`}
                  >
                    <Sparkles size={11} /> Auto-Wire → {devPart.name.slice(0, 22)}
                  </button>
                ))}
            </div>
          </div>

          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            Assign explicit wires between your <strong>Main Controller</strong>, any <strong>Companion MCU</strong> (e.g. ATtiny85),
            and any <strong>Catalog / Custom Device</strong>. Every wire here renders live in the Project Wiring Diagram below (and automatically re-routes if you consolidate a companion board!).
          </div>

          {/* Orphaned / Missing Node Repair Banner (if any wire points to a removed node such as sample-target-ctrl) */}
          {(() => {
            const validIds = new Set(allConnectableNodes.map((n) => n.id));
            const orphanedCount = connections.filter(
              (w) => !validIds.has(w.from_node) || !validIds.has(w.to_node),
            ).length;
            if (orphanedCount === 0) return null;
            const realTargets = parts.filter(
              (p) => (p.isCatalogDevice || p.linkedCatalogItem || p.customPart) && p.id !== 'sample-target-ctrl',
            );
            return (
              <div
                className="callout warn"
                style={{
                  fontSize: 11.5,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <span>
                  <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  <strong>{orphanedCount} connection(s)</strong> point to a removed/placeholder node (e.g.{' '}
                  <code className="mono">sample-target-ctrl</code>). Reassign them to a real device or clean them up:
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {realTargets.map((rt) => (
                    <button
                      key={rt.id}
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        setConnections((prev) =>
                          reconcileProjectConnections({
                            connections: prev,
                            parts,
                            companions,
                            redirectNodeIds: { 'sample-target-ctrl': rt.id },
                            pruneUnresolved: false,
                          }),
                        )
                      }
                    >
                      Reassign to {rt.name.slice(0, 24)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      setConnections((prev) =>
                        prev.filter((w) => validIds.has(w.from_node) && validIds.has(w.to_node)),
                      )
                    }
                  >
                    Remove Orphaned
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Active Connections List (Directly Editable Inline!) */}
          {connections.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {connections.map((w) => {
                const fromNodeExists = allConnectableNodes.some((n) => n.id === w.from_node);
                const toNodeExists = allConnectableNodes.some((n) => n.id === w.to_node);
                const fromLabel = allConnectableNodes.find((n) => n.id === w.from_node)?.label ?? `⚠ Missing (${w.from_node})`;
                const toLabel = allConnectableNodes.find((n) => n.id === w.to_node)?.label ?? `⚠ Missing (${w.to_node})`;
                const isEditing = editingWireId === w.id;
                const rowFromPins = isEditing
                  ? getNodeSelectablePins({ nodeId: w.from_node, boardId: previewBoardId, parts, companions, connections })
                  : [];
                const rowToPins = isEditing
                  ? getNodeSelectablePins({ nodeId: w.to_node, boardId: previewBoardId, parts, companions, connections })
                  : [];
                return (
                  <div
                    key={w.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                      padding: '6px 9px',
                      borderRadius: 5,
                      border: isEditing ? '1px solid var(--accent)' : '1px solid var(--border)',
                      background: isEditing ? 'rgba(56, 189, 248, 0.06)' : 'var(--bg-panel)',
                      fontSize: 11.5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 }}>
                        <span className="tag mono" style={{ fontSize: 9.5, textTransform: 'uppercase' }}>
                          {w.signal}
                        </span>
                        <strong>{fromLabel}</strong>
                        <button
                          type="button"
                          className="pin-pill mono"
                          style={{ fontSize: 10, cursor: 'pointer', background: 'var(--bg-surface)' }}
                          title="Click to edit or rename this pin connection"
                          onClick={() => setEditingWireId(isEditing ? null : w.id)}
                        >
                          {w.from_pin}
                        </button>
                        <ArrowRight size={12} color="var(--accent)" />
                        <strong>{toLabel}</strong>
                        <button
                          type="button"
                          className="pin-pill mono"
                          style={{ fontSize: 10, cursor: 'pointer', background: 'var(--bg-surface)' }}
                          title="Click to edit or rename this target pin"
                          onClick={() => setEditingWireId(isEditing ? null : w.id)}
                        >
                          {w.to_pin}
                        </button>
                        {w.inline_note && (
                          <span className="tag mono" style={{ fontSize: 10, color: 'var(--amber-text)', borderColor: 'var(--amber)' }}>
                            {w.inline_note}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${isEditing ? 'btn-primary' : 'btn-ghost'}`}
                          style={{ padding: '2px 7px', fontSize: 10.5 }}
                          title={isEditing ? 'Finish editing wire' : 'Edit pins, endpoints, or rename target pin'}
                          onClick={() => setEditingWireId(isEditing ? null : w.id)}
                        >
                          {isEditing ? <Check size={11} /> : <Pencil size={11} />}
                          <span>{isEditing ? 'Done' : 'Edit'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: '2px 5px' }}
                          title="Swap From ↔ To direction"
                          onClick={() =>
                            handleUpdateWire(w, {
                              from_node: w.to_node,
                              from_pin: w.to_pin,
                              to_node: w.from_node,
                              to_pin: w.from_pin,
                            })
                          }
                        >
                          <ArrowLeftRight size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: '2px 5px' }}
                          title="Delete connection"
                          onClick={() => handleDeleteWire(w.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div
                        style={{
                          borderTop: '1px dashed var(--border)',
                          paddingTop: 7,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 7,
                        }}
                      >
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 7 }}>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>From Board / Part</label>
                            <select
                              className="select"
                              style={{ fontSize: 11 }}
                              value={w.from_node}
                              onChange={(e) => handleUpdateWire(w, { from_node: e.target.value })}
                            >
                              {!fromNodeExists && (
                                <option value={w.from_node}>
                                  ⚠ Missing node ({w.from_node}) — choose source…
                                </option>
                              )}
                              {allConnectableNodes.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>From Pin (pick or rename)</label>
                            <select
                              className="select mono"
                              style={{ fontSize: 10.5 }}
                              value={rowFromPins.some((p) => p.label === w.from_pin) ? w.from_pin : ''}
                              onChange={(e) => {
                                if (!e.target.value) return;
                                handleUpdateWire(w, {
                                  from_pin: e.target.value,
                                  signal: signalFromModeOrPin(e.target.value),
                                });
                              }}
                            >
                              <option value="">Pick preset pin ({rowFromPins.length})…</option>
                              {rowFromPins.map((p, i) => (
                                <option key={`${p.label}-${i}`} value={p.label}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                            <input
                              className="input mono"
                              style={{ fontSize: 10.5, padding: '2px 6px' }}
                              value={w.from_pin}
                              onChange={(e) => handleUpdateWire(w, { from_pin: e.target.value })}
                              placeholder="Type custom / clearer pin label"
                            />
                          </div>

                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>To Board / Part</label>
                            <select
                              className="select"
                              style={{ fontSize: 11 }}
                              value={w.to_node}
                              onChange={(e) => handleUpdateWire(w, { to_node: e.target.value })}
                            >
                              {!toNodeExists && (
                                <option value={w.to_node}>
                                  ⚠ Missing target ({w.to_node}) — choose device…
                                </option>
                              )}
                              {allConnectableNodes
                                .filter((n) => n.id !== w.from_node)
                                .map((n) => (
                                  <option key={n.id} value={n.id}>
                                    {n.label}
                                  </option>
                                ))}
                            </select>
                          </div>

                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>To Pin (pick or rename on target)</label>
                            <select
                              className="select mono"
                              style={{ fontSize: 10.5 }}
                              value={rowToPins.some((p) => p.label === w.to_pin) ? w.to_pin : ''}
                              onChange={(e) => {
                                if (!e.target.value) return;
                                handleUpdateWire(w, { to_pin: e.target.value });
                              }}
                            >
                              <option value="">Pick target pin ({rowToPins.length})…</option>
                              {rowToPins.map((p, i) => (
                                <option key={`${p.label}-${i}`} value={p.label}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                            <input
                              className="input mono"
                              style={{ fontSize: 10.5, padding: '2px 6px' }}
                              value={w.to_pin}
                              onChange={(e) => handleUpdateWire(w, { to_pin: e.target.value })}
                              placeholder="Type custom / clearer target pin label"
                            />
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
                          <select
                            className="select"
                            style={{ width: 'auto', fontSize: 11 }}
                            value={w.signal}
                            onChange={(e) => handleUpdateWire(w, { signal: e.target.value as ProjectWireSignal })}
                          >
                            <option value="uart">Signal: UART</option>
                            <option value="spi">Signal: SPI</option>
                            <option value="i2c">Signal: I2C</option>
                            <option value="gpio">Signal: GPIO</option>
                            <option value="power">Signal: Power (VCC)</option>
                            <option value="ground">Signal: Ground (GND)</option>
                            <option value="analog">Signal: Analog / ADC</option>
                            <option value="pwm">Signal: PWM</option>
                            <option value="onewire">Signal: 1-Wire</option>
                            <option value="custom">Signal: Custom</option>
                          </select>
                          <input
                            className="input"
                            style={{ flex: 1, minWidth: 180, fontSize: 11 }}
                            value={w.inline_note ?? ''}
                            onChange={(e) =>
                              handleUpdateWire(w, { inline_note: e.target.value.trim() ? e.target.value : null })
                            }
                            placeholder='Inline part or note on wire (e.g. "High-Z MISO", "BSS138 3.3V↔5V", "470 Ω")'
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="callout" style={{ fontSize: 11.5 }}>
              No custom inter-part wires assigned yet. Add a device from the catalog above (auto-wired immediately!) or add individual wires below.
            </div>
          )}

          {/* Add New Wire Form */}
          {allConnectableNodes.length >= 2 && (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                padding: 9,
                background: 'var(--bg-surface)',
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 7 }}>
                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10.5 }}>From Board / Part</label>
                  <select
                    className="select"
                    style={{ fontSize: 11.5 }}
                    value={connFromNode}
                    onChange={(e) => {
                      setConnFromNode(e.target.value);
                      setConnFromPin('');
                    }}
                  >
                    {allConnectableNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10.5 }}>From Pin / Terminal</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11 }}
                    value={fromNodePins.some((p) => p.label === connFromPin) ? connFromPin : ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setConnFromPin(val);
                      if (val) setConnSignal(signalFromModeOrPin(val));
                    }}
                  >
                    <option value="">Select pin ({fromNodePins.length})…</option>
                    {fromNodePins.map((p, i) => (
                      <option key={`${p.label}-${i}`} value={p.label}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input mono"
                    style={{ fontSize: 10.5, padding: '2px 6px' }}
                    value={connFromPin}
                    onChange={(e) => setConnFromPin(e.target.value)}
                    placeholder="Or type custom pin name"
                  />
                </div>

                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10.5 }}>To Board / Part</label>
                  <select
                    className="select"
                    style={{ fontSize: 11.5 }}
                    value={effectiveToNode}
                    onChange={(e) => {
                      setConnToNode(e.target.value);
                      setConnToPin('');
                    }}
                  >
                    {allConnectableNodes
                      .filter((n) => n.id !== connFromNode)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.label}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="field" style={{ gap: 2 }}>
                  <label style={{ fontSize: 10.5 }}>To Pin / Terminal</label>
                  <select
                    className="select mono"
                    style={{ fontSize: 11 }}
                    value={toNodePins.some((p) => p.label === connToPin) ? connToPin : ''}
                    onChange={(e) => setConnToPin(e.target.value)}
                  >
                    <option value="">Select pin ({toNodePins.length})…</option>
                    {toNodePins.map((p, i) => (
                      <option key={`${p.label}-${i}`} value={p.label}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input mono"
                    style={{ fontSize: 10.5, padding: '2px 6px' }}
                    value={connToPin}
                    onChange={(e) => setConnToPin(e.target.value)}
                    placeholder="Or type custom pin name"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  className="select"
                  style={{ width: 'auto', fontSize: 11.5 }}
                  value={connSignal}
                  onChange={(e) => setConnSignal(e.target.value as ProjectWireSignal)}
                >
                  <option value="uart">Signal: UART</option>
                  <option value="spi">Signal: SPI</option>
                  <option value="i2c">Signal: I2C</option>
                  <option value="gpio">Signal: GPIO</option>
                  <option value="power">Signal: Power (VCC)</option>
                  <option value="ground">Signal: Ground (GND)</option>
                  <option value="analog">Signal: Analog / ADC</option>
                  <option value="pwm">Signal: PWM</option>
                  <option value="onewire">Signal: 1-Wire</option>
                  <option value="custom">Signal: Custom</option>
                </select>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 180, fontSize: 11.5 }}
                  value={connInlineNote}
                  onChange={(e) => setConnInlineNote(e.target.value)}
                  placeholder='Inline part or note on wire (optional, e.g. "High-Z MISO", "BSS138 3.3V↔5V", "4.7 kΩ")'
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!effectiveToNode || effectiveToNode === connFromNode}
                  onClick={handleAddConnection}
                >
                  <Plus size={12} /> Add Wire
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Step 3: Comments, Pin Notes & Safety Warnings */}
        <div className="comp-card" style={{ gap: 10 }}>
          <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
            <MessageSquarePlus size={14} color="var(--accent)" /> 3. Comments, Wiring Notes &amp; Safety Warnings ({annotations.length})
          </strong>
          {annotations.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {annotations.map((ann) => (
                <div
                  key={ann.id}
                  className={ann.kind === 'warning' || ann.kind === 'caution' ? 'callout warn' : 'callout'}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, fontSize: 12 }}
                >
                  <div>
                    <span className="tag mono" style={{ fontSize: 9.5, marginRight: 6 }}>
                      {ann.kind.toUpperCase()}
                    </span>
                    <strong>{ann.title}</strong>
                    {ann.target_ref && <span className="mono" style={{ fontSize: 10.5, marginLeft: 6 }}>({ann.target_ref})</span>}
                    {ann.body && <div style={{ marginTop: 3, color: 'var(--text-secondary)' }}>{ann.body}</div>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setAnnotations((prev) => prev.filter((a) => a.id !== ann.id))}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="form-grid" style={{ gridTemplateColumns: '130px 1fr 180px' }}>
            <select className="select" value={newAnnKind} onChange={(e) => setNewAnnKind(e.target.value as ProjectAnnotationKind)}>
              <option value="warning">Warning (Safety)</option>
              <option value="caution">Caution</option>
              <option value="wiring_note">Wiring Note</option>
              <option value="tip">Tip</option>
              <option value="comment">Comment</option>
            </select>
            <input
              className="input"
              placeholder="Title (e.g. Mains Isolation Required / 5V Level Shifter on ECHO)"
              value={newAnnTitle}
              onChange={(e) => setNewAnnTitle(e.target.value)}
            />
            <input
              className="input"
              placeholder="Part or pin (optional)"
              value={newAnnTarget}
              onChange={(e) => setNewAnnTarget(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Details, resistor values, polarity caveats, or troubleshooting hints..."
              value={newAnnBody}
              onChange={(e) => setNewAnnBody(e.target.value)}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={addAnnotation}>
              <Plus size={12} /> Add Note
            </button>
          </div>
        </div>

        {/* Step 4: Cross-Board Auto-Slot Preview, Wiring Diagram & Standalone Browser Flasher */}
        <div className="comp-card" style={{ gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Flame size={14} color="var(--accent)" /> 4. Cross-Board Wiring Schematic &amp; Standalone Flasher
            </strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Slot Main Controller onto:</span>
              <select
                className="select mono"
                style={{ width: 'auto', minWidth: 230 }}
                value={previewBoardId}
                onChange={(e) => setPreviewBoardId(e.target.value)}
              >
                <optgroup label="Adoptable Hub Boards (Wi-Fi / Linux Pi / USB Bridge)">
                  {ADOPTABLE_BOARDS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.short_name} ({b.logic_voltage_v}V)
                    </option>
                  ))}
                </optgroup>
                <optgroup label='Standalone ("Flash-and-Forget") MCUs'>
                  {STANDALONE_BOARDS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.short_name} ({b.logic_voltage_v}V · Standalone)
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          {/* Cross-Board Pin Mapping Strip */}
          {parts.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {remapped.remappedParts.flatMap((pt, idx) =>
                pt.pins.map((p, pidx) => {
                  const origPin = parts[idx]?.pins[pidx];
                  const origBoard = pt.consolidatedFromBoardId ? previewBoard : sourceBoard;
                  return (
                    <span key={`${pt.id}-${pidx}`} className="pin-pill mono" style={{ fontSize: 10.5 }}>
                      {pt.name.slice(0, 14)} · {p.role}:{' '}
                      {origPin ? formatBoardGpioLabel(origBoard, origPin.gpio) : '?'}{' '}
                      <ArrowRight size={9} style={{ verticalAlign: 'middle' }} />{' '}
                      <strong>{formatBoardGpioLabel(previewBoard, p.gpio)}</strong>
                    </span>
                  );
                }),
              )}
            </div>
          )}

          {remapped.voltageNotes.map((vn, i) => (
            <div key={i} className="callout success" style={{ fontSize: 11.5, padding: '6px 9px' }}>
              <CheckCircle2 size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {vn}
            </div>
          ))}

          {/* Interactive Multi-Board / Multi-Part Project Topology Schematic */}
          {(parts.length > 0 || companions.length > 0 || connections.length > 0) && (
            <ProjectTopologyDiagram
              title={title || `${previewBoard.short_name} Project`}
              primaryBoardId={previewBoardId}
              parts={remapped.remappedParts}
              companions={companions}
              connections={connections}
              annotations={annotations}
              selectedWireId={editingWireId}
              onSelectWire={setEditingWireId}
              onUpdateWire={handleUpdateWire}
              onDeleteWire={handleDeleteWire}
              onInspectCatalogPart={onInspectCatalogPart}
            />
          )}

          {combinedSchematic.pinGuide.length > 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowSingleBoardPinout((v) => !v)}
                >
                  <Cpu size={12} />{' '}
                  {showSingleBoardPinout
                    ? 'Hide Single-Board 40-Pin Header Detail'
                    : `Show ${previewBoard.short_name} 40-Pin Header Detail`}
                </button>
              </div>
              {showSingleBoardPinout && (
                <VisualWiringDiagram
                  title={title || `${previewBoard.short_name} Project`}
                  pinGuide={combinedSchematic.pinGuide}
                  activePins={combinedSchematic.activePins}
                  handshakeSteps={combinedSchematic.handshakeSteps}
                  spiSlave={combinedSchematic.spiSlave}
                  boardType={previewBoardId}
                  companionMcuId={companions[0]?.boardId ?? null}
                  companionBoardsSummary={companionBoardsSummary}
                  projectAnnotations={annotations}
                  compact={true}
                  onInspectCatalogPart={onInspectCatalogPart}
                />
              )}
            </div>
          )}

          {/* Standalone Flashing & Adapted Code Export Box */}
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              padding: 10,
              background: 'var(--bg-panel)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
                <strong>Flash Target:</strong>
                {companions.length > 0 ? (
                  <select
                    className="select mono"
                    style={{ width: 'auto', fontSize: 11.5, padding: '3px 8px' }}
                    value={flashTargetSelection}
                    onChange={(e) => setFlashTargetSelection(e.target.value)}
                  >
                    <option value="primary">Main: {previewBoard.name}</option>
                    {companions.map((c, i) => (
                      <option key={c.id} value={c.id}>
                        Companion #{i + 1}: {getBoardProfile(c.boardId).name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{flashBoard.name}</span>
                )}
                <span className="tag mono" style={{ fontSize: 10 }}>
                  {hasBrowserFlashMethod(flashBoard) ? 'Browser-Flashable' : 'CLI / External Probe'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  ref={binFileRef}
                  type="file"
                  accept=".hex,.ihx,.bin,.uf2"
                  style={{ display: 'none' }}
                  onChange={handleLoadFirmwareBinary}
                />
                <button type="button" className="btn btn-sm" onClick={() => binFileRef.current?.click()}>
                  <FileUp size={12} /> {flashFileName ? `Binary: ${flashFileName}` : 'Load .hex/.bin/.uf2'}
                </button>
                {flashGuide.primaryBrowserMethod && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={flashing}
                    onClick={handleRunBrowserFlash}
                  >
                    <Usb size={12} /> {flashing ? 'Flashing…' : `Flash via ${flashGuide.primaryBrowserMethod}`}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleDownloadPatchedConfig(UF2_FAMILY_IDS[flashBoard.id] ? 'uf2' : 'hex')}
                >
                  <Download size={12} /> Patched {UF2_FAMILY_IDS[flashBoard.id] ? '.uf2' : '.hex'}
                </button>
                {adaptedSpiExport && (
                  <button type="button" className="btn btn-sm" onClick={() => setShowAdaptedCode((v) => !v)}>
                    <Code2 size={12} /> {showAdaptedCode ? 'Hide Adapted Code' : `Adapted ${flashBoard.short_name} Code`}
                  </button>
                )}
              </div>
            </div>

            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              <div><strong>Programmer:</strong> {flashGuide.programmerHardware}</div>
              <div><strong>Wiring:</strong> {flashGuide.wiringHint}</div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'var(--bg-surface)', padding: '6px 8px', borderRadius: 4, border: '1px solid var(--border)' }}>
              <code className="mono" style={{ fontSize: 11, flex: 1, overflowX: 'auto' }}>{flashGuide.cliCommand}</code>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  navigator.clipboard?.writeText(flashGuide.cliCommand);
                  setCopiedCli(true);
                  setTimeout(() => setCopiedCli(false), 1800);
                }}
              >
                {copiedCli ? <Check size={11} /> : <Copy size={11} />}
              </button>
            </div>

            {flashLogs.length > 0 && (
              <div className="mono" style={{ fontSize: 10.5, background: 'var(--bg-surface)', padding: 8, borderRadius: 4, border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                {flashLogs.map((l, i) => (
                  <div
                    key={i}
                    style={{
                      color:
                        l.level === 'err'
                          ? 'var(--rose)'
                          : l.level === 'ok'
                            ? 'var(--emerald)'
                            : l.level === 'warn'
                              ? 'var(--amber-text)'
                              : 'var(--text-secondary)',
                    }}
                  >
                    [{l.level.toUpperCase()}] {l.text}
                  </div>
                ))}
              </div>
            )}

            {showAdaptedCode && adaptedSpiExport && (
              <pre className="mono" style={{ margin: 0, padding: 8, fontSize: 10.5, maxHeight: 240, overflow: 'auto', background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 4 }}>
                {adaptedSpiExport.code}
              </pre>
            )}
          </div>
        </div>

        {/* Step 5: Save Locally or Share Finished Project to Community Hub (mcuhive.net) */}
        <div className="comp-card" style={{ gap: 10 }}>
          <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Save size={14} color="var(--accent)" /> 5. Save Project Locally or Share to Community Hub (mcuhive.net)
          </strong>

          <div className="callout success" style={{ fontSize: 12 }}>
            <ShieldCheck size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            <strong>Local vs. Community Sharing:</strong> Clicking <strong>Save Locally</strong> keeps your project strictly private
            on this server so you can reload it or apply it to any adopted MCU (nothing is uploaded). Clicking{' '}
            <strong>Share to Community Hub</strong> scrubs all Wi-Fi passwords, SSIDs, API keys, and tokens before submitting to{' '}
            <code className="mono">mcuhive.net</code> and promoting bundled custom parts to the global catalog.
          </div>

          <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            <div className="field">
              <label>Project Title</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Raspberry Pi + ATtiny85 Appliance Bridge" />
            </div>
            <div className="field">
              <label>Category</label>
              <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option>Community Builds</option>
                <option>Consumer Appliances &amp; Retrofits</option>
                <option>Temperature &amp; Climate</option>
                <option>Cooling &amp; Fans</option>
                <option>Industrial Process &amp; Plant Controls</option>
                <option>Scientific Detectors &amp; Photonics</option>
                <option>RF, GPS &amp; Communications</option>
                <option>Custom</option>
              </select>
            </div>
            <div className="field">
              <label>Contributor Name (optional)</label>
              <input className="input" value={contributor} onChange={(e) => setContributor(e.target.value)} placeholder="Your handle" />
            </div>
          </div>

          <div className="field">
            <label>Project Summary &amp; Build Notes</label>
            <textarea className="input" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What this project does, how it's wired, and any calibration notes..." />
          </div>

          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
            <div className="field" style={{ flex: 1, minWidth: 200 }}>
              <label>Tags (comma-separated)</label>
              <input className="input" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="raspberry-pi, attiny85, handshake" />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 14 }}>
              <input type="checkbox" checked={testedOnHw} onChange={(e) => setTestedOnHw(e.target.checked)} />
              Verified on real hardware
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 14 }}>
              <input type="checkbox" checked={includeSourceCode} onChange={(e) => setIncludeSourceCode(e.target.checked)} />
              Include secret-scrubbed code (all boards)
            </label>
          </div>

          {publishBanner && (
            <div className={publishBanner.kind === 'ok' ? 'callout success' : 'callout warn'} style={{ fontSize: 12 }}>
              {publishBanner.kind === 'err' && <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />}
              {publishBanner.text}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              Bundling <strong>{1 + companions.length}</strong> MCU board(s), <strong>{totalPartsCount}</strong> part(s),{' '}
              <strong>{annotations.length}</strong> note/warning(s), and{' '}
              <strong>
                {customParts.length +
                  [...parts, ...companions.flatMap((c) => c.parts)].filter(
                    (p) => p.customPart && !customParts.some((c) => c.id === p.customPart?.id),
                  ).length}
              </strong>{' '}
              custom catalog part(s).
            </span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={publishing}
                title="Save privately on this server only — does NOT upload to mcuhive.net"
                onClick={() => handlePublishProject('local_only')}
              >
                <Save size={12} /> {publishing ? 'Saving…' : 'Save Locally (This Server Only)'}
              </button>
              {onApplyToAdoptedMcu && parts.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-emerald"
                  disabled={publishing}
                  onClick={() => {
                    const allPartsEverywhere = [...parts, ...companions.flatMap((c) => c.parts)];
                    const allCustom = [
                      ...customParts,
                      ...allPartsEverywhere
                        .map((pt) => pt.customPart)
                        .filter((c): c is CatalogHardware => Boolean(c)),
                    ];
                    const dedupCustom = Array.from(new Map(allCustom.map((c) => [c.id, c])).values());
                    onApplyToAdoptedMcu({
                      blueprint: buildCurrentBlueprint(),
                      customParts: dedupCustom,
                      submission: initialSubmission ?? null,
                    });
                  }}
                >
                  <Zap size={12} /> Apply to Adopted MCU
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                disabled={publishing}
                title="Scrub secrets and submit to the central MCUHive Community Hub (mcuhive.net)"
                onClick={() => handlePublishProject('local_and_hub')}
              >
                <Share2 size={13} /> {publishing ? 'Sharing…' : 'Share to Community Hub (mcuhive.net)'}
              </button>
            </div>
          </div>
        </div>

        {/* Inline Missing Custom Part Authoring Modal */}
        {customModalOpen && (
          <CustomCatalogModal
            validGpios={validGpios}
            onClose={() => {
              setCustomModalOpen(false);
              setCustomModalTarget(null);
            }}
            onSaved={(saved) => {
              if (!saved) {
                onRefreshCatalog();
                setCustomModalOpen(false);
                setCustomModalTarget(null);
                return;
              }
              setCustomParts((prev) => [...prev.filter((c) => c.id !== saved.id), saved]);
              if (customModalTarget) {
                updatePartInScope(customModalTarget.scope, customModalTarget.partId, (pt) => ({
                  ...pt,
                  name: saved.name,
                  hardwareLabel: saved.name,
                  kind: saved.kind,
                  catalogIdHint: saved.id,
                  customPart: saved,
                }));
              } else {
                const createdCustom: DetectedProjectPart = {
                  id: `cust-${saved.id}`,
                  name: saved.name,
                  hardwareLabel: saved.name,
                  kind: saved.kind,
                  catalogIdHint: saved.id,
                  catalogQuery: saved.name,
                  bus: saved.default_config?.spi_slave?.enabled ? 'spi_slave' : 'gpio',
                  pins: saved.pin_requirements.map((r) => ({ role: r.role, gpio: r.recommended_gpio, mode: r.mode })),
                  config: saved.default_config,
                  inlineComponents: saved.default_inline_components ?? [],
                  confidence: 'high',
                  evidence: 'Authored inline as Custom Catalog Part',
                  customPart: saved,
                  originBoardId: sourceBoardId,
                  originBoardLabel: sourceBoard.short_name,
                  isCatalogDevice: true,
                };
                const nextParts = [...parts, createdCustom];
                setParts(nextParts);
                const autoWires = buildAutoConnectionsToTarget({
                  targetPart: createdCustom,
                  primaryBoardId: previewBoardId,
                  primaryParts: nextParts,
                  companions,
                  existingConnections: connections,
                });
                if (autoWires.length > 0) {
                  setConnections((prev) => [...prev, ...autoWires]);
                }
              }
              onRefreshCatalog();
              setCustomModalOpen(false);
              setCustomModalTarget(null);
            }}
          />
        )}
      </div>
    </div>
  );
};
