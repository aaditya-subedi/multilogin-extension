#!/usr/bin/env node
// Niural MultiLogin — generate_icons.js
// Generates icons/icon16.png, icons/icon48.png, icons/icon128.png
// using only Node.js built-in modules (no external dependencies).
//
// Each icon is a square image containing:
//   - White background
//   - Indigo circle (#4F46E5 = rgb(79, 70, 229)) filling ~80% of the canvas

"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

// ---------------------------------------------------------------------------
// CRC-32 (for PNG chunk checksums)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// PNG building helpers
// ---------------------------------------------------------------------------

/**
 * Encode a 4-byte big-endian unsigned int into a Buffer.
 */
function uint32BE(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0, 0);
  return buf;
}

/**
 * Build a PNG chunk: length (4B) | type (4B) | data (nB) | CRC (4B)
 */
function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const dataBytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const crcInput = Buffer.concat([typeBytes, dataBytes]);
  const checksum = crc32(crcInput);
  return Buffer.concat([uint32BE(dataBytes.length), typeBytes, dataBytes, uint32BE(checksum)]);
}

/**
 * Build the IHDR chunk for a W×H true-colour (RGB) image.
 */
function makeIHDR(width, height) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8;   // bit depth
  data[9] = 2;   // colour type: RGB (truecolour)
  data[10] = 0;  // compression method
  data[11] = 0;  // filter method
  data[12] = 0;  // interlace method (none)
  return makeChunk("IHDR", data);
}

/**
 * Build the IDAT chunk from raw pixel rows (RGB, no alpha).
 * Each row is prefixed with a filter byte of 0 (None).
 *
 * @param {Uint8Array[]} rows  Array of length `height`, each Uint8Array of length `width * 3`.
 */
function makeIDAT(rows) {
  // Interleave filter byte (0x00) before each row
  const parts = rows.map((row) => {
    const filtered = Buffer.alloc(row.length + 1);
    filtered[0] = 0; // filter type: None
    filtered.set(row, 1);
    return filtered;
  });
  const raw = Buffer.concat(parts);

  // Deflate synchronously
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return makeChunk("IDAT", compressed);
}

/** Empty IEND chunk — marks end of PNG file. */
function makeIEND() {
  return makeChunk("IEND", Buffer.alloc(0));
}

/** PNG file signature (8 bytes). */
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// ---------------------------------------------------------------------------
// Icon generation
// ---------------------------------------------------------------------------

/**
 * Create a `size × size` PNG buffer.
 *
 * Design:
 *   - White background
 *   - Indigo circle (#4F46E5) centred on the canvas, radius = size * 0.40
 *
 * @param {number} size  Icon edge length in pixels.
 * @returns {Buffer}     PNG file contents.
 */
function createIconPNG(size) {
  const [bgR, bgG, bgB] = [255, 255, 255];      // white background
  const [fgR, fgG, fgB] = [79, 70, 229];         // #4F46E5 indigo

  const cx = (size - 1) / 2;  // centre x (float)
  const cy = (size - 1) / 2;  // centre y (float)
  const radius = size * 0.40; // circle radius (80 % of half-width)

  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = new Uint8Array(size * 3);
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      // Use strict less-than so edge pixels on the exact radius boundary
      // are included in the circle (distance² ≤ radius²).
      const inside = dx * dx + dy * dy <= radius * radius;
      const base = x * 3;
      row[base]     = inside ? fgR : bgR;
      row[base + 1] = inside ? fgG : bgG;
      row[base + 2] = inside ? fgB : bgB;
    }
    rows.push(row);
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    makeIHDR(size, size),
    makeIDAT(rows),
    makeIEND(),
  ]);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const SIZES = [16, 48, 128];
const OUT_DIR = path.join(__dirname, "icons");

// Create output directory if it doesn't exist
if (!fs.existsSync(OUT_DIR)) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`Created directory: ${OUT_DIR}`);
}

for (const size of SIZES) {
  const filename = `icon${size}.png`;
  const outPath = path.join(OUT_DIR, filename);
  const pngBuffer = createIconPNG(size);
  fs.writeFileSync(outPath, pngBuffer);
  console.log(`Generated ${outPath} (${size}×${size}, ${pngBuffer.length} bytes)`);
}

console.log("All icons generated successfully.");
