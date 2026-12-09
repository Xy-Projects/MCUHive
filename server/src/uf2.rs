use crate::models::LocalUsbDrive;
use std::path::PathBuf;

const UF2_MAGIC_START0: u32 = 0x0A32465E;
const UF2_MAGIC_START1: u32 = 0x9E5D5157;
const UF2_MAGIC_END: u32 = 0x0AB16F30;
const UF2_FLAG_FAMILY_ID_PRESENT: u32 = 0x00002000;

const RP2040_FAMILY_ID: u32 = 0xE48BFF56;
const RP2350_ARM_S_FAMILY_ID: u32 = 0xE48BFF59;

const RP2040_CFG_FLASH_ADDR: u32 = 0x101FF000;
const RP2350_CFG_FLASH_ADDR: u32 = 0x103FF000;
const MCUHIVE_CFG_MAGIC: &[u8] = b"MCUHIVE_CFG1\0";

fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

/// Generates a valid Microsoft UF2 binary containing MCUHive's `config.json` targeted at the
/// reserved top 4 KB flash sector (`0x101FF000` on Pico W, `0x103FF000` on Pico 2 W).
/// Can be flashed directly as a config overlay or appended onto a base MicroPython `.uf2`.
pub fn build_config_uf2_overlay(board_type: &str, config_json: &str) -> Result<Vec<u8>, String> {
    let json_bytes = config_json.as_bytes();
    if json_bytes.len() > 3800 {
        return Err("Config JSON exceeds 3800-byte flash sector limit".to_string());
    }

    let (base_addr, family_id) = if board_type == "pico_2_w" {
        (RP2350_CFG_FLASH_ADDR, RP2350_ARM_S_FAMILY_ID)
    } else {
        (RP2040_CFG_FLASH_ADDR, RP2040_FAMILY_ID)
    };

    // Pack header: magic(13) + len(u32 LE) + crc32(u32 LE) + payload, zero-padded to 256-byte chunks
    let mut raw = Vec::with_capacity(21 + json_bytes.len());
    raw.extend_from_slice(MCUHIVE_CFG_MAGIC);
    raw.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    raw.extend_from_slice(&crc32(json_bytes).to_le_bytes());
    raw.extend_from_slice(json_bytes);

    let chunk_size = 256usize;
    let num_blocks = raw.len().div_ceil(chunk_size);
    let mut out = Vec::with_capacity(num_blocks * 512);

    for block_no in 0..num_blocks {
        let start = block_no * chunk_size;
        let end = (start + chunk_size).min(raw.len());
        let slice = &raw[start..end];

        let mut block = [0u8; 512];
        block[0..4].copy_from_slice(&UF2_MAGIC_START0.to_le_bytes());
        block[4..8].copy_from_slice(&UF2_MAGIC_START1.to_le_bytes());
        block[8..12].copy_from_slice(&UF2_FLAG_FAMILY_ID_PRESENT.to_le_bytes());
        block[12..16].copy_from_slice(&(base_addr + (block_no as u32) * 256).to_le_bytes());
        block[16..20].copy_from_slice(&(256u32).to_le_bytes());
        block[20..24].copy_from_slice(&(block_no as u32).to_le_bytes());
        block[24..28].copy_from_slice(&(num_blocks as u32).to_le_bytes());
        block[28..32].copy_from_slice(&family_id.to_le_bytes());
        block[32..32 + slice.len()].copy_from_slice(slice);
        block[508..512].copy_from_slice(&UF2_MAGIC_END.to_le_bytes());
        out.extend_from_slice(&block);
    }

    Ok(out)
}

/// Appends the MCUHive config UF2 blocks onto a base MicroPython `.uf2` image and re-indexes
/// `blockNo` / `numBlocks` so the single combined `.uf2` flashes both firmware and site config.
pub fn patch_base_uf2(
    base_uf2: &[u8],
    board_type: &str,
    config_json: &str,
) -> Result<Vec<u8>, String> {
    if base_uf2.is_empty() || base_uf2.len() % 512 != 0 {
        return Err("Base UF2 file length must be a non-zero multiple of 512 bytes".to_string());
    }
    let overlay = build_config_uf2_overlay(board_type, config_json)?;
    let mut combined = Vec::with_capacity(base_uf2.len() + overlay.len());
    combined.extend_from_slice(base_uf2);
    combined.extend_from_slice(&overlay);

    let total_blocks = (combined.len() / 512) as u32;
    for i in 0..total_blocks {
        let off = (i as usize) * 512;
        combined[off + 20..off + 24].copy_from_slice(&i.to_le_bytes());
        combined[off + 24..off + 28].copy_from_slice(&total_blocks.to_le_bytes());
    }
    Ok(combined)
}

#[cfg(target_os = "windows")]
mod win_drives {
    unsafe extern "system" {
        fn GetLogicalDrives() -> u32;
        fn GetDriveTypeW(lp_root_path_name: *const u16) -> u32;
    }

    const DRIVE_REMOVABLE: u32 = 2;

    /// Returns only locally attached removable USB drive roots (never blocks on offline network shares).
    pub fn removable_drive_roots() -> Vec<std::path::PathBuf> {
        let mut out = Vec::new();
        let mask = unsafe { GetLogicalDrives() };
        for bit in 0..26u8 {
            if (mask & (1u32 << bit)) == 0 {
                continue;
            }
            let letter = (b'A' + bit) as char;
            if letter == 'A' || letter == 'B' || letter == 'C' {
                continue;
            }
            let wide: [u16; 4] = [letter as u16, ':' as u16, '\\' as u16, 0];
            let dtype = unsafe { GetDriveTypeW(wide.as_ptr()) };
            if dtype == DRIVE_REMOVABLE {
                out.push(std::path::PathBuf::from(format!("{}:\\", letter)));
            }
        }
        out
    }
}

/// Scans locally mounted removable drives on the MCUHive host for Raspberry Pi Pico boards in BOOTSEL mode
/// by checking for the standard `INFO_UF2.TXT` bootloader file.
pub fn detect_local_bootsel_drives() -> Vec<LocalUsbDrive> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "windows")]
    {
        candidates.extend(win_drives::removable_drive_roots());
    }

    #[cfg(not(target_os = "windows"))]
    {
        for base in ["/Volumes", "/media", "/mnt", "/run/media"] {
            let bp = PathBuf::from(base);
            if let Ok(entries) = std::fs::read_dir(&bp) {
                for e in entries.flatten() {
                    let p = e.path();
                    if p.is_dir() {
                        candidates.push(p.clone());
                        if let Ok(sub) = std::fs::read_dir(&p) {
                            for se in sub.flatten() {
                                if se.path().is_dir() {
                                    candidates.push(se.path());
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut found = Vec::new();
    for dir in candidates {
        let info_path = dir.join("INFO_UF2.TXT");
        if let Ok(contents) = std::fs::read_to_string(&info_path) {
            let lower = contents.to_lowercase();
            let (label, board_hint) = if lower.contains("rp2350") || lower.contains("pico 2") {
                ("RP2350".to_string(), "pico_2_w".to_string())
            } else if lower.contains("rpi-rp2") || lower.contains("rp2040") || lower.contains("pico") {
                ("RPI-RP2".to_string(), "pico_w".to_string())
            } else {
                continue;
            };
            found.push(LocalUsbDrive {
                path: dir.to_string_lossy().to_string(),
                label,
                board_hint,
            });
        }
    }
    found
}
