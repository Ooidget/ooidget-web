// QOI ("Quite OK Image") decoding: lossless RGBA, the format the baker writes its pictures in (ooidget_ui_baker's Qoi).
// Returns { width, height, channels, colorspace, data: Uint8Array RGBA } - straight values, never premultiplied (a pixel's
// alpha may be data: an RGBE exponent, say).
export function decodeQoi (buf) {
  const b = new Uint8Array(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b[0] !== 0x71 || b[1] !== 0x6f || b[2] !== 0x69 || b[3] !== 0x66) throw new Error('not a QOI image')
  const width = dv.getUint32(4), height = dv.getUint32(8), channels = b[12], colorspace = b[13]
  const n = width * height, out = new Uint8Array(n * 4), index = new Uint8Array(256)
  let r = 0, g = 0, bl = 0, a = 255, p = 14, run = 0
  for (let i = 0; i < n; i++) {
    if (run > 0) run--
    else {
      const op = b[p++]
      if (op === 0xfe) { r = b[p++]; g = b[p++]; bl = b[p++] }
      else if (op === 0xff) { r = b[p++]; g = b[p++]; bl = b[p++]; a = b[p++] }
      else if ((op & 0xc0) === 0x00) { const k = op * 4; r = index[k]; g = index[k + 1]; bl = index[k + 2]; a = index[k + 3] }
      else if ((op & 0xc0) === 0x40) { r = (r + ((op >> 4) & 3) - 2) & 255; g = (g + ((op >> 2) & 3) - 2) & 255; bl = (bl + (op & 3) - 2) & 255 }
      else if ((op & 0xc0) === 0x80) { const d = b[p++], dg = (op & 0x3f) - 32; r = (r + dg - 8 + ((d >> 4) & 15)) & 255; g = (g + dg) & 255; bl = (bl + dg - 8 + (d & 15)) & 255 }
      else run = op & 0x3f
      const k = ((r * 3 + g * 5 + bl * 7 + a * 11) % 64) * 4; index[k] = r; index[k + 1] = g; index[k + 2] = bl; index[k + 3] = a
    }
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = bl; out[i * 4 + 3] = a
  }
  return { width, height, channels, colorspace, data: out }
}
