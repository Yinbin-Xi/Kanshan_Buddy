#pragma once
#include <stdint.h>
#include <stdbool.h>

#define OLED_W 128
#define OLED_H 64

bool oled_init(int sda_gpio, int scl_gpio, uint8_t addr);
void oled_clear(void);
void oled_flush(void);

void oled_pixel(int x, int y, bool on);
void oled_hline(int x, int y, int len);
void oled_vline(int x, int y, int len);
void oled_line(int x0, int y0, int x1, int y1);
void oled_frame(int x, int y, int w, int h);
void oled_fill_disc(int cx, int cy, int r, bool on);

// 位图格式与 tools/make-frames.py 输出一致：逐行、每行字节 MSB 在前。
void oled_bitmap(int x, int y, int w, int h, const uint8_t *bits);

// x,y 为左上角，字符高 7 像素、步进 6 像素
void oled_text(int x, int y, const char *str);
