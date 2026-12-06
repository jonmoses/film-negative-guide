#include <libraw/libraw.h>
#include <cstdlib>
#include <cstring>
extern "C" {
struct FngRawImage { uint16_t* data; uint32_t width; uint32_t height; int32_t error; };
FngRawImage fng_raw_decode(const char* path) {
  FngRawImage out{nullptr, 0, 0, 0};
  LibRaw raw;
  auto& p = raw.imgdata.params;
  p.output_bps = 16; p.output_color = 1;        // sRGB primaries
  p.gamm[0] = 1.0 / 2.4; p.gamm[1] = 12.92;     // sRGB tone curve
  p.no_auto_bright = 1; p.use_camera_wb = 0; p.use_auto_wb = 0;  // fixed daylight balance
  p.highlight = 0; p.user_flip = 0;             // no rotation: scan coordinates are sensor coordinates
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
void fng_raw_free(uint16_t* data) { std::free(data); }
}
