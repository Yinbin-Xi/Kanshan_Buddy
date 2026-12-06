// 自带 SSD1306 128x64 I2C 驱动，不依赖 U8g2 / 任何外部组件。
// 使用 ESP-IDF 5.x 的 legacy I2C 驱动（driver/i2c.h），5.0~5.4 均可编译。
#include "oled.h"
#include "font5x7.h"

#include <string.h>
#include <stdlib.h>
#include <math.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/i2c.h"
#include "driver/gpio.h"
#include "esp_err.h"

#define OLED_I2C_PORT I2C_NUM_0
#define OLED_I2C_TICK pdMS_TO_TICKS(100)

static uint8_t s_fb[OLED_W * OLED_H / 8];
static uint8_t s_addr = 0x3C;

static esp_err_t write_cmd(uint8_t c) {
  i2c_cmd_handle_t cmd = i2c_cmd_link_create();
  i2c_master_start(cmd);
  i2c_master_write_byte(cmd, (s_addr << 1) | I2C_MASTER_WRITE, true);
  i2c_master_write_byte(cmd, 0x00, true);  // 控制字节：后续全是命令
  i2c_master_write_byte(cmd, c, true);
  i2c_master_stop(cmd);
  esp_err_t err = i2c_master_cmd_begin(OLED_I2C_PORT, cmd, OLED_I2C_TICK);
  i2c_cmd_link_delete(cmd);
  return err;
}

bool oled_init(int sda_gpio, int scl_gpio, uint8_t addr) {
  s_addr = addr;
  i2c_config_t conf;
  memset(&conf, 0, sizeof(conf));
  conf.mode = I2C_MODE_MASTER;
  conf.sda_io_num = sda_gpio;
  conf.scl_io_num = scl_gpio;
  conf.sda_pullup_en = GPIO_PULLUP_ENABLE;
  conf.scl_pullup_en = GPIO_PULLUP_ENABLE;
  conf.master.clk_speed = 400000;
  if (i2c_param_config(OLED_I2C_PORT, &conf) != ESP_OK) return false;
  if (i2c_driver_install(OLED_I2C_PORT, I2C_MODE_MASTER, 0, 0, 0) != ESP_OK) return false;

  i2c_cmd_handle_t probe = i2c_cmd_link_create();
  i2c_master_start(probe);
  i2c_master_write_byte(probe, (addr << 1) | I2C_MASTER_WRITE, true);
  i2c_master_stop(probe);
  esp_err_t err = i2c_master_cmd_begin(OLED_I2C_PORT, probe, pdMS_TO_TICKS(200));
  i2c_cmd_link_delete(probe);
  if (err != ESP_OK) return false;

  static const uint8_t init_seq[] = {
    0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40,
    0x8D, 0x14, 0x20, 0x00, 0xA1, 0xC8, 0xDA, 0x12,
    0x81, 0x8F, 0xD9, 0xF1, 0xDB, 0x40, 0xA4, 0xA6, 0xAF
  };
  for (size_t i = 0; i < sizeof(init_seq); ++i) write_cmd(init_seq[i]);
  oled_clear();
  oled_flush();
  return true;
}

void oled_clear(void) { memset(s_fb, 0, sizeof(s_fb)); }

void oled_flush(void) {
  for (int page = 0; page < 8; ++page) {
    write_cmd(0xB0 | page);
    write_cmd(0x00);
    write_cmd(0x10);
    i2c_cmd_handle_t cmd = i2c_cmd_link_create();
    i2c_master_start(cmd);
    i2c_master_write_byte(cmd, (s_addr << 1) | I2C_MASTER_WRITE, true);
    i2c_master_write_byte(cmd, 0x40, true);  // 控制字节：后续全是数据
    i2c_master_write(cmd, &s_fb[page * OLED_W], OLED_W, true);
    i2c_master_stop(cmd);
    i2c_master_cmd_begin(OLED_I2C_PORT, cmd, OLED_I2C_TICK);
    i2c_cmd_link_delete(cmd);
  }
}

void oled_pixel(int x, int y, bool on) {
  if (x < 0 || x >= OLED_W || y < 0 || y >= OLED_H) return;
  uint8_t *p = &s_fb[(y >> 3) * OLED_W + x];
  if (on) *p |=  (uint8_t)(1u << (y & 7));
  else    *p &= (uint8_t)~(1u << (y & 7));
}

void oled_hline(int x, int y, int len) {
  for (int i = 0; i < len; ++i) oled_pixel(x + i, y, true);
}

void oled_vline(int x, int y, int len) {
  for (int i = 0; i < len; ++i) oled_pixel(x, y + i, true);
}

void oled_line(int x0, int y0, int x1, int y1) {
  int dx = abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  int dy = -abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  int err = dx + dy;
  while (1) {
    oled_pixel(x0, y0, true);
    if (x0 == x1 && y0 == y1) break;
    int e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

void oled_frame(int x, int y, int w, int h) {
  oled_hline(x, y, w); oled_hline(x, y + h - 1, w);
  oled_vline(x, y, h); oled_vline(x + w - 1, y, h);
}

void oled_fill_disc(int cx, int cy, int r, bool on) {
  for (int y = -r; y <= r; ++y) {
    int span = (int)sqrtf((float)(r * r - y * y));
    for (int x = -span; x <= span; ++x) oled_pixel(cx + x, cy + y, on);
  }
}

void oled_bitmap(int x, int y, int w, int h, const uint8_t *bits) {
  int bytes_per_row = (w + 7) / 8;
  for (int ry = 0; ry < h; ++ry) {
    for (int rx = 0; rx < w; ++rx) {
      if (bits[ry * bytes_per_row + (rx >> 3)] & (1u << (7 - (rx & 7))))
        oled_pixel(x + rx, y + ry, true);
    }
  }
}

void oled_text(int x, int y, const char *str) {
  for (const char *p = str; *p; ++p) {
    const uint8_t *g = BUDDY_FONT[buddy_font_index(*p)];
    for (int col = 0; col < 5; ++col)
      for (int row = 0; row < 7; ++row)
        if (g[col] & (1u << row)) oled_pixel(x + col, y + row, true);
    x += 6;
  }
}
