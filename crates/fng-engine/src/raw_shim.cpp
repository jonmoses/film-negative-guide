#include <libraw/libraw.h>
#include <cstdint>
#include <cstdlib>
#include <cstring>
// Paths: on Windows the Rust side passes UTF-16 (wchar_t) paths, because LibRaw's narrow
// open_file goes through the ANSI code page and fails on names outside it; elsewhere UTF-8 bytes.
#ifdef _WIN32
typedef wchar_t fng_char;
#else
typedef char fng_char;
#endif
extern "C" {
struct FngRawImage { uint16_t* data; uint32_t width; uint32_t height; int32_t error; };
FngRawImage fng_raw_decode(const fng_char* path, int half) {
  FngRawImage out{nullptr, 0, 0, 0};
  LibRaw raw;
  auto& p = raw.imgdata.params;
  p.output_bps = 16; p.output_color = 1;        // sRGB primaries
  p.gamm[0] = 1.0 / 2.4; p.gamm[1] = 12.92;     // sRGB tone curve
  p.no_auto_bright = 1; p.use_camera_wb = 0; p.use_auto_wb = 0;  // fixed daylight balance
  p.highlight = 0; p.user_flip = 0;             // no rotation: scan coordinates are sensor coordinates
  p.half_size = half ? 1 : 0;
  int rc = raw.open_file(path);
  if (rc == LIBRAW_SUCCESS) rc = raw.unpack();
  if (rc == LIBRAW_SUCCESS) rc = raw.dcraw_process();
  if (rc != LIBRAW_SUCCESS) { out.error = rc; return out; }
  libraw_processed_image_t* img = raw.dcraw_make_mem_image(&rc);
  if (!img) { out.error = rc ? rc : -1; return out; }
  if (img->type != LIBRAW_IMAGE_BITMAP || img->colors != 3 || img->bits != 16) { LibRaw::dcraw_clear_mem(img); out.error = -2; return out; }
  size_t n = (size_t)img->width * img->height * 3;
  out.data = (uint16_t*)std::malloc(n * sizeof(uint16_t));
  std::memcpy(out.data, img->data, n * sizeof(uint16_t));
  out.width = img->width; out.height = img->height;
  LibRaw::dcraw_clear_mem(img);
  return out;
}
struct FngRawInfo {
  int32_t error; uint32_t width; uint32_t height; char make[64]; char model[64]; char lens[128];
  float iso; float shutter; float aperture; float focal; int64_t timestamp;
};
static void fng_copy(char* dst, size_t cap, const char* src) {
  std::strncpy(dst, src, cap - 1); dst[cap - 1] = 0;
}
FngRawInfo fng_raw_info(const fng_char* path) {
  FngRawInfo out;
  std::memset(&out, 0, sizeof(out));
  LibRaw raw;
  raw.imgdata.params.user_flip = 0;             // match fng_raw_decode: sensor orientation, not EXIF
  int rc = raw.open_file(path);
  if (rc == LIBRAW_SUCCESS) rc = raw.adjust_sizes_info_only();
  if (rc != LIBRAW_SUCCESS) { out.error = rc; return out; }
  const auto& d = raw.imgdata;
  out.width = d.sizes.iwidth; out.height = d.sizes.iheight;
  fng_copy(out.make, sizeof(out.make), d.idata.make);
  fng_copy(out.model, sizeof(out.model), d.idata.model);
  fng_copy(out.lens, sizeof(out.lens), d.lens.Lens);
  out.iso = d.other.iso_speed; out.shutter = d.other.shutter;
  out.aperture = d.other.aperture; out.focal = d.other.focal_len;
  out.timestamp = (int64_t)d.other.timestamp;
  return out;
}
void fng_raw_free(uint16_t* data) { std::free(data); }
}
