#!/usr/bin/env node

// This script generates simple colored circle icons for the menu bar
// Run with: node scripts/generate-icons.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// CRC32 lookup table
const crcTable = (function() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return crc ^ 0xffffffff;
}

function createChunk(type, data) {
  const typeBuffer = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const crcData = Buffer.concat([typeBuffer, data]);
  const crc = crc32(crcData);
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc >>> 0, 0);

  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function createPNG(rgb, size = 16) {
  const width = size;
  const height = size;
  const [r, g, b] = rgb;

  // Create raw pixel data (RGBA)
  const pixels = [];
  const centerX = width / 2;
  const centerY = height / 2;
  const radius = size * 0.375; // Scale radius with size

  for (let y = 0; y < height; y++) {
    pixels.push(0); // Filter byte for each row
    for (let x = 0; x < width; x++) {
      const dx = x - centerX + 0.5;
      const dy = y - centerY + 0.5;
      const distance = Math.sqrt(dx * dx + dy * dy);

      if (distance <= radius) {
        // Inside circle - full color
        pixels.push(r, g, b, 255);
      } else if (distance <= radius + 1) {
        // Anti-aliasing edge
        const alpha = Math.round(255 * (1 - (distance - radius)));
        pixels.push(r, g, b, Math.max(0, alpha));
      } else {
        // Outside - transparent
        pixels.push(0, 0, 0, 0);
      }
    }
  }

  // Compress with zlib (deflate)
  const compressed = zlib.deflateSync(Buffer.from(pixels), { level: 9 });

  // Build PNG file
  const chunks = [];

  // PNG Signature
  chunks.push(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  // IHDR chunk
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type (RGBA)
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  chunks.push(createChunk('IHDR', ihdr));

  // IDAT chunk (compressed image data)
  chunks.push(createChunk('IDAT', compressed));

  // IEND chunk
  chunks.push(createChunk('IEND', Buffer.alloc(0)));

  return Buffer.concat(chunks);
}

function createICO(rgb) {
  // Create ICO with multiple sizes (16x16, 32x32) using PNG format
  const sizes = [16, 32];
  const pngImages = sizes.map(size => createPNG(rgb, size));

  // ICO header (ICONDIR)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);      // Reserved
  header.writeUInt16LE(1, 2);      // Type: 1 = ICO
  header.writeUInt16LE(sizes.length, 4); // Number of images

  // Calculate offsets
  let offset = 6 + (16 * sizes.length); // Header + all directory entries

  // Create directory entries (ICONDIRENTRY)
  const entries = [];
  for (let i = 0; i < sizes.length; i++) {
    const entry = Buffer.alloc(16);
    const size = sizes[i];
    const pngData = pngImages[i];

    entry.writeUInt8(size === 256 ? 0 : size, 0);  // Width
    entry.writeUInt8(size === 256 ? 0 : size, 1);  // Height
    entry.writeUInt8(0, 2);                         // Color palette
    entry.writeUInt8(0, 3);                         // Reserved
    entry.writeUInt16LE(1, 4);                      // Color planes
    entry.writeUInt16LE(32, 6);                     // Bits per pixel
    entry.writeUInt32LE(pngData.length, 8);         // Image size
    entry.writeUInt32LE(offset, 12);                // Offset to image data

    entries.push(entry);
    offset += pngData.length;
  }

  return Buffer.concat([header, ...entries, ...pngImages]);
}

// Main execution
const colors = {
  'idle': [128, 128, 128],    // Gray
  'success': [54, 179, 126],  // Green
  'failed': [255, 86, 48],    // Red
  'running': [0, 82, 204]     // Blue
};

// Write icons to assets directory
const assetsDir = path.join(__dirname, '..', 'assets');
if (!fs.existsSync(assetsDir)) {
  fs.mkdirSync(assetsDir, { recursive: true });
}

for (const [name, rgb] of Object.entries(colors)) {
  // Create PNG (for macOS)
  const pngPath = path.join(assetsDir, `icon-${name}.png`);
  fs.writeFileSync(pngPath, createPNG(rgb, 16));
  console.log(`Created ${pngPath}`);

  // Create ICO (for Windows)
  const icoPath = path.join(assetsDir, `icon-${name}.ico`);
  fs.writeFileSync(icoPath, createICO(rgb));
  console.log(`Created ${icoPath}`);
}

console.log('Icons generated successfully!');
