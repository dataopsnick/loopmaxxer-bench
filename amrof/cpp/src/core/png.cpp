#include "polyforge/core/png.hpp"

#include <cstdint>
#include <vector>

namespace pf {
namespace {

uint32_t crc_table[256];
bool crc_ok = false;
void crc_init() {
  if (crc_ok) return;
  for (uint32_t i = 0; i < 256; ++i) {
    uint32_t c = i;
    for (int k = 0; k < 8; ++k) c = (c & 1) ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
    crc_table[i] = c;
  }
  crc_ok = true;
}
uint32_t crc32f(const uint8_t* d, size_t n) {
  crc_init();
  uint32_t c = 0xFFFFFFFFu;
  for (size_t i = 0; i < n; ++i) c = crc_table[(c ^ d[i]) & 0xFF] ^ (c >> 8);
  return c ^ 0xFFFFFFFFu;
}

struct BufWR {
  std::vector<uint8_t> b;
  uint64_t bitbuf = 0;
  int bitcnt = 0;
  void push(uint8_t v) { b.push_back(v); }
  void bits(uint32_t code, int n) {
    bitbuf |= static_cast<uint64_t>(code) << bitcnt;
    bitcnt += n;
    while (bitcnt >= 8) {
      b.push_back(static_cast<uint8_t>(bitbuf & 0xFF));
      bitbuf >>= 8;
      bitcnt -= 8;
    }
  }
  void flush() {
    if (bitcnt > 0) { b.push_back(static_cast<uint8_t>(bitbuf & 0xFF)); bitbuf = 0; bitcnt = 0; }
  }
};

void emit_len(BufWR& wr, uint32_t len) {
  static const uint32_t extra[29] = {0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0};
  static const uint32_t base[29] = {3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258};
  for (uint32_t c = 0; c < 29; ++c) {
    uint32_t span = 1u << extra[c];
    if (len >= base[c] && len < base[c] + span) {
      uint32_t code = 257 + c;
      if (code <= 279) wr.bits(code, 7);
      else wr.bits(0xC0u + (code - 280), 8);
      if (extra[c]) wr.bits(len - base[c], static_cast<int>(extra[c]));
      return;
    }
  }
}

void emit_dist(BufWR& wr, uint32_t dist) {
  static const uint32_t extra[30] = {0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13};
  static const uint32_t base[30] = {1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577};
  for (uint32_t c = 0; c < 30; ++c) {
    uint32_t span = 1u << extra[c];
    if (dist >= base[c] && dist < base[c] + span) {
      wr.bits(c, 5);
      if (extra[c]) wr.bits(dist - base[c], static_cast<int>(extra[c]));
      return;
    }
  }
}

void emit_literal(BufWR& wr, uint32_t sym) {
  if (sym < 144) wr.bits(0x30u + sym, 8);
  else wr.bits(0x190u + (sym - 144), 9);
}

uint32_t adler32f(const uint8_t* d, size_t n) {
  uint32_t a = 1, b = 0;
  for (size_t i = 0; i < n; ++i) { a = (a + d[i]) % 65521u; b = (b + a) % 65521u; }
  return (b << 16) | a;
}

}  // namespace

std::vector<uint8_t> encode_png_rgb(int w, int h, const std::vector<uint8_t>& rgb) {
  const int stride = w * 3 + 1;
  std::vector<uint8_t> raw(static_cast<size_t>(stride * h));
  for (int y = 0; y < h; ++y) {
    raw[static_cast<size_t>(y * stride)] = 0;
    for (int x = 0; x < w * 3; ++x)
      raw[static_cast<size_t>(y * stride + 1 + x)] = rgb[static_cast<size_t>(y * w * 3 + x)];
  }

  BufWR wr;
  wr.push(0x78);  // zlib header
  wr.push(0x01);
  size_t i = 0;
  const size_t n = raw.size();
  while (i < n) {
    size_t best_len = 0;
    uint32_t best_dist = 0;
    if (i + 2 < n && raw[i] == raw[i + 1] && raw[i + 1] == raw[i + 2]) {
      size_t l = 3;
      while (i + l < n && raw[i + l] == raw[i] && l < 258) ++l;
      best_len = l;
      best_dist = 1;
    }
    if (i >= static_cast<size_t>(stride)) {
      size_t l = 0;
      while (i + l < n && raw[i + l] == raw[i + l - static_cast<size_t>(stride)] && l < 258) ++l;
      if (l > best_len) { best_len = l; best_dist = static_cast<uint32_t>(stride); }
    }
    if (best_len >= 3) {
      emit_len(wr, static_cast<uint32_t>(best_len));
      emit_dist(wr, best_dist);
      i += best_len;
    } else {
      emit_literal(wr, raw[i]);
      ++i;
    }
  }
  emit_literal(wr, 256);
  wr.flush();
  uint32_t ad = adler32f(raw.data(), raw.size());
  wr.push(static_cast<uint8_t>((ad >> 24) & 0xFF));
  wr.push(static_cast<uint8_t>((ad >> 16) & 0xFF));
  wr.push(static_cast<uint8_t>((ad >> 8) & 0xFF));
  wr.push(static_cast<uint8_t>(ad & 0xFF));

  std::vector<uint8_t> out;
  const uint8_t sig[8] = {0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
  out.insert(out.end(), sig, sig + 8);
  auto chunk = [&](const char* type, const std::vector<uint8_t>& data) {
    uint32_t len = static_cast<uint32_t>(data.size());
    for (int s = 24; s >= 0; s -= 8) out.push_back(static_cast<uint8_t>((len >> s) & 0xFF));
    std::vector<uint8_t> td;
    for (const char* p = type; *p; ++p) td.push_back(static_cast<uint8_t>(*p));
    td.insert(td.end(), data.begin(), data.end());
    out.insert(out.end(), td.begin(), td.end());
    uint32_t c = crc32f(td.data(), td.size());
    for (int s = 24; s >= 0; s -= 8) out.push_back(static_cast<uint8_t>((c >> s) & 0xFF));
  };
  std::vector<uint8_t> ihdr;
  for (int s = 24; s >= 0; s -= 8) ihdr.push_back(static_cast<uint8_t>((static_cast<uint32_t>(w) >> s) & 0xFF));
  for (int s = 24; s >= 0; s -= 8) ihdr.push_back(static_cast<uint8_t>((static_cast<uint32_t>(h) >> s) & 0xFF));
  ihdr.push_back(8);  // bit depth
  ihdr.push_back(2);  // RGB
  ihdr.push_back(0);
  ihdr.push_back(0);
  ihdr.push_back(0);
  chunk("IHDR", ihdr);
  chunk("IDAT", wr.b);
  chunk("IEND", {});
  return out;
}

}  // namespace pf