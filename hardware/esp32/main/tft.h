#pragma once

#include <stdbool.h>
#include <stdint.h>

#define TFT_WIDTH 240
#define TFT_HEIGHT 320
#define TFT_RGB565(r, g, b) \
  (uint16_t)((((uint16_t)(r) & 0xF8) << 8) | (((uint16_t)(g) & 0xFC) << 3) | ((uint16_t)(b) >> 3))

bool tft_init(int mosi_gpio, int sclk_gpio, int cs_gpio, int dc_gpio,
              int rst_gpio, int blk_gpio);
void tft_clear(uint16_t color);
void tft_flush(void);
void tft_flush_rect(int x, int y, int w, int h);
void tft_pixel(int x, int y, uint16_t color);
void tft_hline(int x, int y, int len, uint16_t color);
void tft_vline(int x, int y, int len, uint16_t color);
void tft_line(int x0, int y0, int x1, int y1, uint16_t color);
void tft_fill_rect(int x, int y, int w, int h, uint16_t color);
void tft_fill_disc(int cx, int cy, int r, uint16_t color);
void tft_bitmap(int x, int y, int w, int h, const uint8_t *bits,
                uint16_t color, uint8_t scale);
void tft_blend_image_rgb565(int x, int y, int w, int h,
                            const uint16_t *pixels, const uint8_t *alpha);
void tft_blend_image_rgb565_pose(int x, int y, int src_w, int src_h,
                                int dst_w, int dst_h, const uint16_t *pixels,
                                const uint8_t *alpha, bool mirror);
void tft_blend_image_rgb565_scaled(int x, int y, int src_w, int src_h,
                                   int dst_w, int dst_h,
                                   const uint16_t *pixels,
                                   const uint8_t *alpha);
void tft_draw_image_rgb565_scaled_region(
    int x, int y, int src_w, int src_h, int dst_w, int dst_h,
    const uint16_t *pixels, int clip_x, int clip_y, int clip_w, int clip_h);
void tft_text(int x, int y, const char *str, uint16_t color);
