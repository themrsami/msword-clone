//! Password protection as Word does it: ECMA-376 agile encryption, AES-256 with SHA-512.
use aes::cipher::{block_padding::NoPadding, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use sha2::{Digest, Sha512};
use std::io::{Cursor, Read, Write};

const SPINS: u32 = 100_000;
const VERIFY: [u8; 8] = [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79];
const VALUE: [u8; 8] = [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e];
const KEY: [u8; 8] = [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6];
const MAC_KEY: [u8; 8] = [0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6];
const MAC: [u8; 8] = [0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33];
pub const WRONG: &str = "That password doesn't open this file. Check Caps Lock and try again.";

fn hash(parts: &[&[u8]]) -> Vec<u8> { let mut h = Sha512::new(); for p in parts { h.update(p); } h.finalize().to_vec() }
fn fit(mut v: Vec<u8>, n: usize) -> Vec<u8> { v.resize(n, 0x36); v }
fn pad(mut v: Vec<u8>) -> Vec<u8> { while v.len() % 16 != 0 { v.push(0); } v }
fn enc(key: &[u8], iv: &[u8], data: &[u8]) -> Vec<u8> { cbc::Encryptor::<aes::Aes256>::new_from_slices(key, &iv[..16]).unwrap().encrypt_padded_vec_mut::<NoPadding>(&pad(data.to_vec())) }
fn dec(key: &[u8], iv: &[u8], data: &[u8]) -> Option<Vec<u8>> {
    let data = &data[..data.len() / 16 * 16];
    match key.len() {
        32 => cbc::Decryptor::<aes::Aes256>::new_from_slices(key, &iv[..16]).ok()?.decrypt_padded_vec_mut::<NoPadding>(data).ok(),
        16 => cbc::Decryptor::<aes::Aes128>::new_from_slices(key, &iv[..16]).ok()?.decrypt_padded_vec_mut::<NoPadding>(data).ok(),
        _ => None,
    }
}
fn stretch(pass: &str, salt: &[u8], spins: u32) -> Vec<u8> {
    let p: Vec<u8> = pass.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut h = hash(&[salt, &p]);
    for i in 0..spins { h = hash(&[&i.to_le_bytes(), &h]); }
    h
}
fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut k = if key.len() > 128 { hash(&[key]) } else { key.to_vec() }; k.resize(128, 0);
    let x = |b: u8| k.iter().map(|v| v ^ b).collect::<Vec<u8>>();
    hash(&[&x(0x5c), &hash(&[&x(0x36), data])])
}
fn random<const N: usize>() -> Result<[u8; N], String> { let mut b = [0; N]; getrandom::fill(&mut b).map_err(|_| "Windows gave no random numbers, so the file was not locked. Try again.".to_string())?; Ok(b) }

pub fn shut(data: &[u8], pass: &str) -> Result<Vec<u8>, String> {
    let (salt, own): ([u8; 16], [u8; 16]) = (random()?, random()?);
    let (key, seed, mac): ([u8; 32], [u8; 16], [u8; 64]) = (random()?, random()?, random()?);
    let h = stretch(pass, &own, SPINS);
    let by = |b: &[u8]| fit(hash(&[&h, b]), 32);
    let mut body = (data.len() as u64).to_le_bytes().to_vec();
    for (i, c) in data.chunks(4096).enumerate() { body.extend(enc(&key, &fit(hash(&[&salt, &(i as u32).to_le_bytes()]), 16), c)); }
    let e = |b: Vec<u8>| B64.encode(b);
    let iv = |b: &[u8]| fit(hash(&[&salt, b]), 16);
    let kind = r#"saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512""#;
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><keyData {kind} saltValue="{}"/><dataIntegrity encryptedHmacKey="{}" encryptedHmacValue="{}"/><keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="{SPINS}" {kind} saltValue="{}" encryptedVerifierHashInput="{}" encryptedVerifierHashValue="{}" encryptedKeyValue="{}"/></keyEncryptor></keyEncryptors></encryption>"#,
        e(salt.to_vec()), e(enc(&key, &iv(&MAC_KEY), &mac)), e(enc(&key, &iv(&MAC), &hmac(&mac, &body))),
        e(own.to_vec()), e(enc(&by(&VERIFY), &own, &seed)), e(enc(&by(&VALUE), &own, &hash(&[&seed]))), e(enc(&by(&KEY), &own, &key)),
    );
    let bad = |e: std::io::Error| format!("The locked file could not be made: {e}");
    let mut c = cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(vec![])).map_err(bad)?;
    c.create_stream("/EncryptionInfo").and_then(|mut s| s.write_all(&[&[4, 0, 4, 0, 0x40, 0, 0, 0][..], xml.as_bytes()].concat())).map_err(bad)?;
    c.create_stream("/EncryptedPackage").and_then(|mut s| s.write_all(&body)).map_err(bad)?;
    c.flush().map_err(bad)?;
    Ok(c.into_inner().into_inner())
}

pub fn open(file: &[u8], pass: &str) -> Result<Vec<u8>, String> {
    let bad = || "This locked file is damaged or uses an older kind of lock. Open it in Word and save it again.".to_string();
    let mut c = cfb::CompoundFile::open(Cursor::new(file)).map_err(|_| bad())?;
    let (mut info, mut body) = (vec![], vec![]);
    c.open_stream("/EncryptionInfo").and_then(|mut s| s.read_to_end(&mut info)).map_err(|_| bad())?;
    c.open_stream("/EncryptedPackage").and_then(|mut s| s.read_to_end(&mut body)).map_err(|_| bad())?;
    if info.len() < 8 || info[0] != 4 || body.len() < 8 { return Err(bad()) }
    let x = String::from_utf8_lossy(&info[8..]).into_owned();
    let tag = |n: &str| { let a = x.find(&format!("{n} "))?; Some(&x[a..a + x[a..].find('>')?]) };
    let at = |t: &str, n: &str| { let a = t.find(&format!(" {n}=\""))? + n.len() + 3; Some(t[a..a + t[a..].find('"')?].to_string()) };
    let (kd, ek) = (tag("<keyData").ok_or_else(bad)?, tag("encryptedKey").ok_or_else(bad)?);
    let b = |t: &str, n: &str| at(t, n).and_then(|v| B64.decode(v).ok()).ok_or_else(bad);
    if at(ek, "hashAlgorithm").as_deref() != Some("SHA512") { return Err(bad()) }
    let bits = |t: &str| at(t, "keyBits").and_then(|v| v.parse::<usize>().ok()).filter(|v| *v == 128 || *v == 256).map(|v| v / 8).ok_or_else(bad);
    let (salt, own) = (b(kd, "saltValue")?, b(ek, "saltValue")?);
    if own.len() < 16 { return Err(bad()) }
    let spins = at(ek, "spinCount").and_then(|v| v.parse().ok()).filter(|v| *v <= 10_000_000).ok_or_else(bad)?;
    let h = stretch(pass, &own, spins);
    let n = bits(ek)?;
    let by = |k: &[u8], v: &str| -> Result<Vec<u8>, String> { dec(&fit(hash(&[&h, k]), n), &own, &b(ek, v)?).ok_or_else(bad) };
    let (seed, check) = (by(&VERIFY, "encryptedVerifierHashInput")?, by(&VALUE, "encryptedVerifierHashValue")?);
    if seed.len() < 16 || check.len() < 64 || hash(&[&seed[..16]]) != check[..64] { return Err(WRONG.into()) }
    let key = by(&KEY, "encryptedKeyValue")?;
    let key = key.get(..bits(kd)?).ok_or_else(bad)?;
    let len = u64::from_le_bytes(body[..8].try_into().unwrap()) as usize;
    let mut out = Vec::with_capacity(body.len());
    for (i, c) in body[8..].chunks(4096).enumerate() { out.extend(dec(key, &fit(hash(&[&salt, &(i as u32).to_le_bytes()]), 16), c).ok_or_else(bad)?); }
    if out.len() < len { return Err(bad()) }
    out.truncate(len);
    Ok(out)
}

/* ---------- Restrict Editing ---------- */

const START: [u16; 15] = [0xe1f0, 0x1d0f, 0xcc9c, 0x84c0, 0x110c, 0x0e10, 0xf1ce, 0x313e, 0x1872, 0xe139, 0xd40f, 0x84f9, 0x280c, 0xa96a, 0x4ec3];
const BITS: [[u16; 7]; 15] = [
    [0xaefc, 0x4dd9, 0x9bb2, 0x2745, 0x4e8a, 0x9d14, 0x2a09], [0x7b61, 0xf6c2, 0xfda5, 0xeb6b, 0xc6f7, 0x9dcf, 0x2bbf], [0x4563, 0x8ac6, 0x05ad, 0x0b5a, 0x16b4, 0x2d68, 0x5ad0],
    [0x0375, 0x06ea, 0x0dd4, 0x1ba8, 0x3750, 0x6ea0, 0xdd40], [0xd849, 0xa0b3, 0x5147, 0xa28e, 0x553d, 0xaa7a, 0x44d5], [0x6f45, 0xde8a, 0xad35, 0x4a4b, 0x9496, 0x390d, 0x721a],
    [0xeb23, 0xc667, 0x9cef, 0x29ff, 0x53fe, 0xa7fc, 0x5fd9], [0x47d3, 0x8fa6, 0x0f6d, 0x1eda, 0x3db4, 0x7b68, 0xf6d0], [0xb861, 0x60e3, 0xc1c6, 0x93ad, 0x377b, 0x6ef6, 0xddec],
    [0x45a0, 0x8b40, 0x06a1, 0x0d42, 0x1a84, 0x3508, 0x6a10], [0xaa51, 0x4483, 0x8906, 0x022d, 0x045a, 0x08b4, 0x1168], [0x76b4, 0xed68, 0xcaf1, 0x85c3, 0x1ba7, 0x374e, 0x6e9c],
    [0x3730, 0x6e60, 0xdcc0, 0xa9a1, 0x4363, 0x86c6, 0x1dad], [0x3331, 0x6662, 0xccc4, 0x89a9, 0x0373, 0x06e6, 0x0dcc], [0x1021, 0x2042, 0x4084, 0x8108, 0x1231, 0x2462, 0x48c4]];
/// Word first reduces the password to eight hex digits, then hashes those.
fn short(pass: &str) -> String {
    let c: Vec<u8> = pass.encode_utf16().take(15).map(|u| if u & 0xff != 0 { u as u8 } else { (u >> 8) as u8 }).collect();
    if c.is_empty() { return "00000000".into() }
    let mut high = START[c.len() - 1];
    for (i, b) in c.iter().enumerate() { for (k, m) in BITS[15 - c.len() + i].iter().enumerate() { if b & (1 << k) != 0 { high ^= m; } } }
    let turn = |v: u16| ((v << 1) & 0x7fff) | (v >> 14 & 1);
    let mut low = 0u16;
    for b in c.iter().rev() { low = turn(low) ^ *b as u16; }
    low = turn(low) ^ c.len() as u16 ^ 0xce4b;
    let v = low.to_le_bytes(); let h = high.to_le_bytes();
    format!("{:02X}{:02X}{:02X}{:02X}", v[0], v[1], h[0], h[1])
}
fn guard_hash(pass: &str, salt: &[u8], spins: u32) -> Vec<u8> {
    let p: Vec<u8> = short(pass).encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut h = hash(&[salt, &p]);
    for i in 0..spins { h = hash(&[&h, &i.to_le_bytes()]); }
    h
}
/// What the file keeps in place of the password.
pub fn guard(pass: &str) -> Result<serde_json::Value, String> {
    let salt: [u8; 16] = random()?;
    Ok(serde_json::json!({ "salt": B64.encode(salt), "hash": B64.encode(guard_hash(pass, &salt, SPINS)), "spins": SPINS }))
}
pub fn passes(guard: &serde_json::Value, pass: &str) -> Result<bool, String> {
    let g = |k: &str| guard[k].as_str().and_then(|v| B64.decode(v).ok());
    let (Some(salt), Some(want)) = (g("salt"), g("hash")) else { return Ok(true) };
    if want.len() != 64 { return Err("This file uses an older kind of lock. Open it in Word to stop the protection.".into()) }
    let spins = guard["spins"].as_u64().unwrap_or(0).min(10_000_000) as u32;
    Ok(guard_hash(pass, &salt, spins) == want)
}
