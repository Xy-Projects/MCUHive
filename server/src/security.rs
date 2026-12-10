use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    ChaCha20Poly1305, Nonce,
};
use rand::{rngs::OsRng, RngCore};

pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("Password hash error: {}", e))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn generate_token_hex(num_bytes: usize) -> String {
    let mut bytes = vec![0u8; num_bytes];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn generate_secret_key() -> [u8; 32] {
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    key
}

pub fn encode_key_b64(key: &[u8; 32]) -> String {
    B64.encode(key)
}

pub fn decode_key_b64(s: &str) -> Option<[u8; 32]> {
    let bytes = B64.decode(s.trim()).ok()?;
    if bytes.len() != 32 {
        return None;
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&bytes);
    Some(key)
}

/// Encrypts a sensitive string (such as a site's saved Wi-Fi password) at rest using ChaCha20-Poly1305.
pub fn encrypt_secret(key: &[u8; 32], plaintext: &str) -> Result<String, String> {
    if plaintext.is_empty() {
        return Ok(String::new());
    }
    let cipher = ChaCha20Poly1305::new(key.into());
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|e| format!("Encrypt error: {}", e))?;
    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&ciphertext);
    Ok(format!("enc:v1:{}", B64.encode(combined)))
}

/// Decrypts a secret encrypted with `encrypt_secret`. Plaintext legacy values pass through gracefully.
pub fn decrypt_secret(key: &[u8; 32], stored: &str) -> String {
    if stored.is_empty() {
        return String::new();
    }
    let Some(rest) = stored.strip_prefix("enc:v1:") else {
        return stored.to_string();
    };
    let Ok(combined) = B64.decode(rest) else {
        return String::new();
    };
    if combined.len() <= 12 {
        return String::new();
    }
    let cipher = ChaCha20Poly1305::new(key.into());
    let nonce = Nonce::from_slice(&combined[..12]);
    cipher
        .decrypt(nonce, &combined[12..])
        .ok()
        .and_then(|pt| String::from_utf8(pt).ok())
        .unwrap_or_default()
}

/// Deterministic keyed digest for high-entropy personal API keys (`mcuhive_ak_...`) using server `secret_key`.
pub fn hash_api_key(secret_key: &[u8; 32], raw_key: &str) -> String {
    let cipher = ChaCha20Poly1305::new(secret_key.into());
    let nonce = Nonce::from_slice(b"mcuhive_ak01");
    let ct = cipher
        .encrypt(nonce, raw_key.as_bytes())
        .unwrap_or_default();
    let tag_start = ct.len().saturating_sub(32);
    ct[tag_start..].iter().map(|b| format!("{:02x}", b)).collect()
}
