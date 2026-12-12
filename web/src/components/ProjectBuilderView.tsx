import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileUp,
  Flame,
  Link2,
  MessageSquarePlus,
  Plus,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Usb,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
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
import { generateTargetBoardSpiSlaveCode } from '../handshakeCodeImporter';
import {
  ADOPTABLE_BOARDS,
  formatBoardGpioLabel,
  getBoardProfile,
  hasBrowserFlashMethod,
  isStandaloneBoard,
  STANDALONE_BOARDS,
} from '../mcuBoards';
import {
  analyzeBaseCodeProject,
  buildProjectDeviceBlueprint,
  remapProjectPartsForBoard,
  type DetectedProjectPart,
  type ProjectCodeAnalysis,
} from '../projectCodeImporter';
import type {
  CatalogHardware,
  CommunitySubmission,
  DeviceBlueprint,
  ModulePinGuide,
  ProjectAnnotation,
  ProjectAnnotationKind,
} from '../types';
import { CustomCatalogModal } from './CustomCatalogModal';
import { VisualWiringDiagram } from './VisualWiringDiagram';

interface ProjectBuilderViewProps {
  validGpios: number[];
  initialSubmission?: CommunitySubmission | null;
  onRefreshCatalog: () => void;
  onCloneToProvision?: (bp: DeviceBlueprint) => void;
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

function loadInitialSubmissionState(sub?: CommunitySubmission | null): {
  title: string;
  summary: string;
  category: string;
  tagsText: string;
  boardId: string;
  companionMcuId: string;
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
      companionMcuId: '',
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
  const parts: DetectedProjectPart[] = (bp?.components ?? []).map((c, idx) => ({
    id: `subp-${idx}`,
    name: c.name,
    hardwareLabel: c.hardware_label,
    kind: c.kind,
    catalogIdHint: c.catalog_id ?? null,
    catalogQuery: c.hardware_label,
    bus: c.config?.spi_slave?.enabled ? 'spi_slave' : 'gpio',
    pins: c.pins ?? [],
    config: c.config,
    inlineComponents: c.inline_components ?? [],
    confidence: 'high',
    evidence: 'Loaded from Community Project',
    customPart: c.catalog_id ? customById.get(c.catalog_id) ?? null : null,
  }));
  return {
    title: sub.title || bp?.name || '',
    summary: sub.summary || '',
    category: sub.category || 'Community Builds',
    tagsText: (sub.tags ?? []).join(', '),
    boardId: sub.board_type || bp?.board_type || 'pico_w',
    companionMcuId: typeof sub.payload?.companion_mcu_id === 'string' ? sub.payload.companion_mcu_id : '',
    code: typeof sub.payload?.source_code === 'string' ? sub.payload.source_code : '',
    filename: typeof sub.payload?.source_filename === 'string' ? sub.payload.source_filename : '',
    parts,
    annotations,
    customParts,
  };
}

export const ProjectBuilderView: React.FC<ProjectBuilderViewProps> = ({
  validGpios,
  initialSubmission,
  onRefreshCatalog,
  onCloneToProvision,
  onInspectCatalogPart,
}) => {
  const init = useMemo(() => loadInitialSubmissionState(initialSubmission), [initialSubmission]);

  const [sourceBoardId, setSourceBoardId] = useState<string>(init.boardId);
  const [previewBoardId, setPreviewBoardId] = useState<string>(init.boardId);
  const [companionMcuId, setCompanionMcuId] = useState<string>(init.companionMcuId);

  const [code, setCode] = useState<string>(init.code);
  const [filename, setFilename] = useState<string>(init.filename);
  const [analysis, setAnalysis] = useState<ProjectCodeAnalysis | null>(null);

  const [parts, setParts] = useState<DetectedProjectPart[]>(init.parts);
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

  // Inline Catalog Linker state
  const [linkingPartId, setLinkingPartId] = useState<string | null>(null);
  const [catalogSearchQ, setCatalogSearchQ] = useState<string>('');
  const [catalogResults, setCatalogResults] = useState<CatalogHardware[]>([]);
  const [catalogSearching, setCatalogSearching] = useState<boolean>(false);

  // Inline Custom Part Modal
  const [customModalOpen, setCustomModalOpen] = useState<boolean>(false);
  const [customModalTargetPartId, setCustomModalTargetPartId] = useState<string | null>(null);

  // New annotation draft
  const [newAnnKind, setNewAnnKind] = useState<ProjectAnnotationKind>('warning');
  const [newAnnTitle, setNewAnnTitle] = useState<string>('');
  const [newAnnBody, setNewAnnBody] = useState<string>('');
  const [newAnnTarget, setNewAnnTarget] = useState<string>('');

  // Standalone flasher state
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
  const binFileRef = useRef<HTMLInputElement | null>(null);

  const sourceBoard = useMemo(() => getBoardProfile(sourceBoardId), [sourceBoardId]);
  const previewBoard = useMemo(() => getBoardProfile(previewBoardId), [previewBoardId]);
  const flashGuide = useMemo(
    () => getBoardFlashInstructions(previewBoard, (title || 'mcuhive_project').toLowerCase().replace(/[^a-z0-9]+/g, '_')),
    [previewBoard, title],
  );

  // Cross-board remapped parts for live schematic & export
  const remapped = useMemo(
    () => remapProjectPartsForBoard(parts, previewBoardId),
    [parts, previewBoardId],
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
    if (!combinedSchematic.spiSlave?.enabled) return null;
    const spiPart = remapped.remappedParts.find((pt) => pt.config.spi_slave?.enabled);
    return generateTargetBoardSpiSlaveCode(
      combinedSchematic.spiSlave,
      spiPart?.pins ?? [],
      previewBoardId,
    );
  }, [combinedSchematic.spiSlave, remapped.remappedParts, previewBoardId]);

  const runCodeAnalysis = (srcCode: string, srcFile?: string, overrideBoard?: string) => {
    if (!srcCode.trim()) return;
    const res = analyzeBaseCodeProject(srcCode, {
      filename: srcFile,
      sourceBoardId: overrideBoard || undefined,
    });
    setAnalysis(res);
    if (!overrideBoard) {
      setSourceBoardId(res.detectedBoardId);
      setPreviewBoardId(res.detectedBoardId);
    }
    setParts(res.parts);
    setAnnotations(res.annotations);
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

  const openCatalogLinker = async (part: DetectedProjectPart) => {
    setLinkingPartId(part.id);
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

  const linkCatalogItemToPart = (partId: string, item: CatalogHardware) => {
    setParts((prev) =>
      prev.map((p) => {
        if (p.id !== partId) return p;
        return {
          ...p,
          name: item.name,
          hardwareLabel: item.name,
          kind: item.kind,
          catalogIdHint: item.id,
          linkedCatalogItem: item,
          inlineComponents: item.default_inline_components ?? p.inlineComponents,
          config: {
            ...p.config,
            unit: item.default_config?.unit || p.config.unit,
          },
        };
      }),
    );
    setLinkingPartId(null);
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
      setFlashLogs([{ level: 'ok', text: `Loaded Intel HEX "${file.name}" (${parsed.bytes.length} bytes @ 0x${parsed.baseAddress.toString(16)}, ${parsed.recordCount} records).` }]);
    } else {
      const buf = new Uint8Array(await file.arrayBuffer());
      setFlashFileBytes(buf);
      setFlashBaseAddr(previewBoard.family === 'stm32' ? 0x08000000 : 0);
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
    });

  const handleDownloadPatchedConfig = (format: 'uf2' | 'hex' | 'bin') => {
    const cfgPayload = {
      schema: 'mcuhive_standalone_v1',
      board: previewBoardId,
      title: title || previewBoard.short_name,
      pins: remapped.remappedParts.flatMap((pt) => pt.pins),
      handshake_steps: combinedSchematic.handshakeSteps,
      spi_slave: combinedSchematic.spiSlave,
    };
    const patched = buildPatchedStandaloneConfigBinary(cfgPayload, flashFileBytes);
    let blob: Blob;
    let outName = `${(title || previewBoard.id).toLowerCase().replace(/[^a-z0-9]+/g, '_')}_mcuhive`;
    if (format === 'uf2') {
      const fam = UF2_FAMILY_IDS[previewBoard.id] ?? 0xe48bff56;
      const base = previewBoard.family === 'pico' ? 0x101ff000 : 0x00004000;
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
      const cfgPayload = {
        schema: 'mcuhive_standalone_v1',
        board: previewBoardId,
        pins: remapped.remappedParts.flatMap((pt) => pt.pins),
        handshake_steps: combinedSchematic.handshakeSteps,
        spi_slave: combinedSchematic.spiSlave,
      };
      const image = flashFileBytes ?? buildPatchedStandaloneConfigBinary(cfgPayload).bytes;
      if (method === 'uf2') {
        const fam = UF2_FAMILY_IDS[previewBoard.id] ?? 0xe48bff56;
        const base = previewBoard.family === 'pico' ? 0x101ff000 : 0x00004000;
        const data = flashFileName.toLowerCase().endsWith('.uf2') && flashFileBytes
          ? flashFileBytes
          : encodeUf2Blocks(image, base, fam);
        await flashViaUf2OrDaplinkDrive(flashFileName || `${previewBoard.id}_mcuhive.uf2`, data, log);
      } else if (method === 'daplink_hex') {
        const hexStr = encodeIntelHex(image, flashBaseAddr);
        await flashViaUf2OrDaplinkDrive(flashFileName || 'mcuhive_microbit.hex', hexStr, log);
      } else if (method === 'webserial_stk500') {
        const baud = previewBoard.id === 'arduino_pro_mini_3v3' ? 57600 : 115200;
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

  const handlePublishProject = async (mode: 'local_and_hub' | 'local_only') => {
    if (parts.length === 0) {
      setPublishBanner({ kind: 'err', text: 'Add or extract at least one connected hardware part before sharing.' });
      return;
    }
    setPublishing(true);
    setPublishBanner(null);
    try {
      const bp = buildCurrentBlueprint();
      const allCustom = [
        ...customParts,
        ...parts.map((pt) => pt.customPart).filter((c): c is CatalogHardware => Boolean(c)),
      ];
      const dedupCustom = Array.from(new Map(allCustom.map((c) => [c.id, c])).values());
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
        companion_mcu_id: companionMcuId || undefined,
        mode,
      });
      onRefreshCatalog();
      const relayMsg = res.hub_relay?.attempted
        ? res.hub_relay.ok
          ? ` Relayed to ${res.hub_relay.hub_url}!`
          : ` Saved locally (hub relay: ${res.hub_relay.message}).`
        : ' Saved to local Community Hub.';
      setPublishBanner({
        kind: 'ok',
        text: `Shared project "${res.submission.title}" (secrets scrubbed)! ${dedupCustom.length > 0 ? `${dedupCustom.length} custom part(s) added locally & queued for global catalog promotion.` : ''}${relayMsg}`,
      });
    } catch (err) {
      setPublishBanner({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div style={{ padding: '14px 18px 36px', maxWidth: 1360, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Hero Header */}
      <div className="comp-card" style={{ gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Wrench size={18} color="var(--accent)" />
              Code-to-Project Builder &amp; Standalone MCU Studio
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Pick any adoptable or standalone (&ldquo;flash-and-forget&rdquo;) MCU, upload your existing C/C++/Arduino/Python code,
              link detected parts to the 20,000+ part catalog (or author missing parts inline), add warnings/notes, auto-slot onto
              any other board, and share to grow the global catalog.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {!isStandaloneBoard(previewBoard) && onCloneToProvision && parts.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onCloneToProvision(buildCurrentBlueprint())}
              >
                <Cpu size={13} /> Adopt &amp; Provision Live Device
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Step 1: Pick Board & Upload Base Code */}
      <div className="comp-card" style={{ gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
            <FileCode2 size={14} color="var(--accent)" /> 1. Pick Source Board &amp; Upload Base Code
          </strong>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setFilename('greenhouse_sensor_hub.ino');
                setCode(SAMPLE_ARDUINO_PROJECT);
                runCodeAnalysis(SAMPLE_ARDUINO_PROJECT, 'greenhouse_sensor_hub.ino');
              }}
            >
              Load Arduino Multi-Part Sample
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setFilename('ch32v003_spi_slave.c');
                setCode(SAMPLE_CH32V_SLAVE);
                runCodeAnalysis(SAMPLE_CH32V_SLAVE, 'ch32v003_spi_slave.c');
              }}
            >
              Load CH32V003 ($0.10) Sample
            </button>
            <input
              ref={codeFileRef}
              type="file"
              accept=".c,.cpp,.cc,.h,.hpp,.ino,.py,.txt"
              style={{ display: 'none' }}
              onChange={handleUploadCodeFile}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={() => codeFileRef.current?.click()}>
              <FileUp size={12} /> Upload Code File
            </button>
          </div>
        </div>

        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <div className="field">
            <label>Source Board (34 Supported MCUs)</label>
            <select
              className="select mono"
              value={sourceBoardId}
              onChange={(e) => {
                setSourceBoardId(e.target.value);
                setPreviewBoardId(e.target.value);
              }}
            >
              <optgroup label="Adoptable Hub Boards (Wi-Fi / USB Bridge)">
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
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              {sourceBoard.chip} · {sourceBoard.logic_voltage_v}V · Flash: {(sourceBoard.flash_methods ?? []).join(', ')}
            </span>
          </div>

          <div className="field">
            <label>Optional Standalone Companion MCU (Inline Handshake Chip)</label>
            <select
              className="select mono"
              value={companionMcuId}
              onChange={(e) => setCompanionMcuId(e.target.value)}
            >
              <option value="">None (Single MCU Project)</option>
              {STANDALONE_BOARDS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.short_name} — {b.chip} ({b.logic_voltage_v}V)
                </option>
              ))}
            </select>
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              Pair a tiny chip (e.g. $0.10 CH32V003, ATtiny85, RP2040-Zero) as an inline bridge in your wiring diagram.
            </span>
          </div>
        </div>

        <textarea
          className="input mono"
          rows={8}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Paste working firmware/sketch for Pico SDK C, Arduino .ino, ESP-IDF, STM32 HAL, CH32V ch32fun, ATtiny/AVR, PIC XC8, MSP430, STM8, 8051, Zephyr/nRF52, MicroPython, or CircuitPython..."
          style={{ fontSize: 11.5, lineHeight: 1.45, resize: 'vertical' }}
        />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
            {analysis && (
              <>
                <span className="tag" style={{ color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                  ✓ {analysis.frameworkLabel}
                </span>
                {analysis.detectedI2cAddresses.length > 0 && (
                  <span className="tag mono">I2C: {analysis.detectedI2cAddresses.join(', ')}</span>
                )}
                {analysis.detectedLibraries.slice(0, 4).map((l) => (
                  <span key={l} className="tag mono">{l}</span>
                ))}
              </>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!code.trim()}
            onClick={() => runCodeAnalysis(code, filename, sourceBoardId)}
          >
            <Sparkles size={13} /> Analyze Base Code &amp; Extract Parts
          </button>
        </div>
      </div>

      {/* Step 2: Connected Parts & Catalog Linking */}
      <div className="comp-card" style={{ gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Link2 size={14} color="var(--accent)" /> 2. Connected Parts &amp; Hardware Catalog Links ({parts.length})
          </strong>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={addManualPart}>
              <Plus size={12} /> Add Part Manually
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                setCustomModalTargetPartId(null);
                setCustomModalOpen(true);
              }}
            >
              <Plus size={12} /> Create Missing Custom Part
            </button>
          </div>
        </div>

        {parts.length === 0 ? (
          <div className="callout" style={{ fontSize: 12 }}>
            Upload or paste code above and click <strong>Analyze Base Code</strong>, or click <strong>Add Part Manually</strong> to wire up catalog items directly.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 360px), 1fr))', gap: 10 }}>
            {parts.map((pt) => {
              const linked = pt.customPart ?? pt.linkedCatalogItem;
              return (
                <div
                  key={pt.id}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: 10,
                    background: 'var(--bg-panel)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'flex-start' }}>
                    <div style={{ flex: 1 }}>
                      <input
                        className="input"
                        style={{ fontSize: 12.5, fontWeight: 700, padding: '3px 6px', width: '100%' }}
                        value={pt.name}
                        onChange={(e) =>
                          setParts((prev) => prev.map((x) => (x.id === pt.id ? { ...x, name: e.target.value } : x)))
                        }
                      />
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>{pt.evidence}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="Remove part"
                      onClick={() => setParts((prev) => prev.filter((x) => x.id !== pt.id))}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <span className="tag mono" style={{ fontSize: 10 }}>{pt.kind}</span>
                    {pt.i2cAddress && <span className="tag mono" style={{ fontSize: 10 }}>I2C {pt.i2cAddress}</span>}
                    {pt.pins.map((p, idx) => (
                      <span key={`${p.role}-${idx}`} className="pin-pill mono" style={{ fontSize: 10 }}>
                        {formatBoardGpioLabel(sourceBoard, p.gpio)} · {p.role}
                      </span>
                    ))}
                  </div>

                  {linked ? (
                    <div
                      className="callout success"
                      style={{
                        fontSize: 11,
                        padding: '5px 8px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span>
                        <strong>{pt.customPart ? 'Custom Catalog Part:' : 'Linked Catalog:'}</strong> {linked.name}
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

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-sm" onClick={() => openCatalogLinker(pt)}>
                      <Search size={11} /> {linked ? 'Change Catalog Part' : 'Link Catalog Part'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setCustomModalTargetPartId(pt.id);
                        setCustomModalOpen(true);
                      }}
                    >
                      <Plus size={11} /> Author Custom Part
                    </button>
                  </div>

                  {linkingPartId === pt.id && (
                    <div
                      style={{
                        border: '1px solid var(--accent)',
                        borderRadius: 4,
                        padding: 8,
                        background: 'var(--bg-card)',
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
                        <button type="button" className="btn btn-sm" onClick={() => setLinkingPartId(null)}>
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
                              onClick={() => linkCatalogItemToPart(pt.id, item)}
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
            })}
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
            <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Slot onto Target Board:</span>
            <select
              className="select mono"
              style={{ width: 'auto', minWidth: 230 }}
              value={previewBoardId}
              onChange={(e) => setPreviewBoardId(e.target.value)}
            >
              <optgroup label="Adoptable Hub Boards (Wi-Fi / USB Bridge)">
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
                return (
                  <span key={`${pt.id}-${pidx}`} className="pin-pill mono" style={{ fontSize: 10.5 }}>
                    {pt.name.slice(0, 14)} · {p.role}:{' '}
                    {origPin ? formatBoardGpioLabel(sourceBoard, origPin.gpio) : '?'}{' '}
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

        {combinedSchematic.pinGuide.length > 1 && (
          <VisualWiringDiagram
            title={title || `${previewBoard.short_name} Project`}
            pinGuide={combinedSchematic.pinGuide}
            activePins={combinedSchematic.activePins}
            handshakeSteps={combinedSchematic.handshakeSteps}
            spiSlave={combinedSchematic.spiSlave}
            boardType={previewBoardId}
            companionMcuId={companionMcuId || null}
            projectAnnotations={annotations}
            compact={true}
            onInspectCatalogPart={onInspectCatalogPart}
          />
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
            <div style={{ fontSize: 12 }}>
              <strong>Flash Target: {previewBoard.name}</strong>{' '}
              <span className="tag mono" style={{ fontSize: 10, marginLeft: 6 }}>
                {hasBrowserFlashMethod(previewBoard) ? 'Browser-Flashable' : 'CLI / External Probe'}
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
              <button type="button" className="btn btn-sm" onClick={() => handleDownloadPatchedConfig(UF2_FAMILY_IDS[previewBoard.id] ? 'uf2' : 'hex')}>
                <Download size={12} /> Patched {UF2_FAMILY_IDS[previewBoard.id] ? '.uf2' : '.hex'}
              </button>
              {adaptedSpiExport && (
                <button type="button" className="btn btn-sm" onClick={() => setShowAdaptedCode((v) => !v)}>
                  <Code2 size={12} /> {showAdaptedCode ? 'Hide Adapted Code' : `Adapted ${previewBoard.short_name} Code`}
                </button>
              )}
            </div>
          </div>

          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            <div><strong>Programmer:</strong> {flashGuide.programmerHardware}</div>
            <div><strong>Wiring:</strong> {flashGuide.wiringHint}</div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'var(--bg-card)', padding: '6px 8px', borderRadius: 4, border: '1px solid var(--border)' }}>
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
            <div className="mono" style={{ fontSize: 10.5, background: 'var(--bg-card)', padding: 8, borderRadius: 4, border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 2 }}>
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
            <pre className="mono" style={{ margin: 0, padding: 8, fontSize: 10.5, maxHeight: 240, overflow: 'auto', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 4 }}>
              {adaptedSpiExport.code}
            </pre>
          )}
        </div>
      </div>

      {/* Step 5: Share Finished Project & Promote Custom Parts to Global Catalog */}
      <div className="comp-card" style={{ gap: 10 }}>
        <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Share2 size={14} color="var(--accent)" /> 5. Share Finished Project &amp; Grow the Global Catalog
        </strong>

        <div className="callout success" style={{ fontSize: 12 }}>
          <ShieldCheck size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          <strong>Privacy-Safe &amp; Catalog-Expanding:</strong> Hardcoded Wi-Fi passwords, SSIDs, API keys, and tokens in
          attached code are automatically scrubbed before upload. Any <strong>custom parts</strong> you authored for this
          project are bundled and automatically promoted into the global Hardware Catalog when approved/synced!
        </div>

        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <div className="field">
            <label>Project Title</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. CH32V003 Appliance SPI Bridge" />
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
            <input className="input" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="ch32v003, spi-slave, retrofit" />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 14 }}>
            <input type="checkbox" checked={testedOnHw} onChange={(e) => setTestedOnHw(e.target.checked)} />
            Verified on real hardware
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 14 }}>
            <input type="checkbox" checked={includeSourceCode} onChange={(e) => setIncludeSourceCode(e.target.checked)} />
            Include secret-scrubbed base code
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
            Bundling <strong>{parts.length}</strong> part(s), <strong>{annotations.length}</strong> note/warning(s), and{' '}
            <strong>
              {customParts.length + parts.filter((p) => p.customPart && !customParts.some((c) => c.id === p.customPart?.id)).length}
            </strong>{' '}
            custom catalog part(s).
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={publishing}
              onClick={() => handlePublishProject('local_only')}
            >
              Save Locally Only
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={publishing}
              onClick={() => handlePublishProject('local_and_hub')}
            >
              <Share2 size={13} /> {publishing ? 'Sharing…' : 'Share Project & Promote Custom Parts'}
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
            setCustomModalTargetPartId(null);
          }}
          onSaved={(saved) => {
            if (!saved) {
              onRefreshCatalog();
              setCustomModalOpen(false);
              setCustomModalTargetPartId(null);
              return;
            }
            setCustomParts((prev) => [...prev.filter((c) => c.id !== saved.id), saved]);
            if (customModalTargetPartId) {
              setParts((prev) =>
                prev.map((pt) =>
                  pt.id === customModalTargetPartId
                    ? {
                        ...pt,
                        name: saved.name,
                        hardwareLabel: saved.name,
                        kind: saved.kind,
                        catalogIdHint: saved.id,
                        customPart: saved,
                      }
                    : pt,
                ),
              );
            } else {
              setParts((prev) => [
                ...prev,
                {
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
                },
              ]);
            }
            onRefreshCatalog();
            setCustomModalOpen(false);
            setCustomModalTargetPartId(null);
          }}
        />
      )}
    </div>
  );
};
