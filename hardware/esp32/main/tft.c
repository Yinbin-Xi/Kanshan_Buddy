#include "tft.h"

#include "font5x7.h"

#include <math.h>
#include <string.h>

#include "driver/gpio.h"
#include "driver/spi_master.h"
#include "esp_attr.h"
#include "esp_err.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define TFT_SPI_HOST SPI2_HOST
#define TFT_X_OFFSET 0
#define TFT_Y_OFFSET 0
#define TFT_CHUNK_ROWS 16
#define TFT_TRANSFER_BYTES (TFT_WIDTH * TFT_CHUNK_ROWS * 2)

static const char *TAG = "BuddyTFT";
static spi_device_handle_t s_spi;
static int s_dc_gpio = -1;
static uint16_t s_frame[TFT_WIDTH * TFT_HEIGHT];
static DMA_ATTR uint8_t s_transfer[TFT_TRANSFER_BYTES];

static esp_err_t transmit(const void *data, size_t len)
{
  spi_transaction_t transaction = {
    .length = len * 8,
    .tx_buffer = data,
  };
  return spi_device_transmit(s_spi, &transaction);
}

static esp_err_t write_command(uint8_t command)
{
  gpio_set_level(s_dc_gpio, 0);
  return transmit(&command, sizeof(command));
}

static esp_err_t write_data(const uint8_t *data, size_t len)
{
  if (!len) return ESP_OK;
  gpio_set_level(s_dc_gpio, 1);
  return transmit(data, len);
}

static esp_err_t write_register(uint8_t command, const uint8_t *data, size_t len)
{
  esp_err_t err = write_command(command);
  if (err == ESP_OK && len) err = write_data(data, len);
  return err;
}

static bool initialize_controller(void)
{
  static const uint8_t power_control_b[] = {0x00, 0xC1, 0x30};
  static const uint8_t power_sequence[] = {0x64, 0x03, 0x12, 0x81};
  static const uint8_t driver_timing_a[] = {0x85, 0x00, 0x78};
  static const uint8_t power_control_a[] = {0x39, 0x2C, 0x00, 0x34, 0x02};
  static const uint8_t pump_ratio[] = {0x20};
  static const uint8_t driver_timing_b[] = {0x00, 0x00};
  static const uint8_t power_control_1[] = {0x23};
  static const uint8_t power_control_2[] = {0x10};
  static const uint8_t vcom_control_1[] = {0x3E, 0x28};
  static const uint8_t vcom_control_2[] = {0x86};
  static const uint8_t memory_access[] = {0x88};
  static const uint8_t pixel_format[] = {0x55};
  // ILI9341 normal scan: no clock division, 31 clocks per line (~60 Hz).
  static const uint8_t frame_rate[] = {0x00, 0x1F};
  static const uint8_t display_function[] = {0x08, 0x82, 0x27};
  static const uint8_t enable_3_gamma[] = {0x00};
  static const uint8_t gamma_set[] = {0x01};
  static const uint8_t positive_gamma[] = {
    0x0F, 0x31, 0x2B, 0x0C, 0x0E, 0x08, 0x4E, 0xF1,
    0x37, 0x07, 0x10, 0x03, 0x0E, 0x09, 0x00
  };
  static const uint8_t negative_gamma[] = {
    0x00, 0x0E, 0x14, 0x03, 0x11, 0x07, 0x31, 0xC1,
    0x48, 0x08, 0x0F, 0x0C, 0x31, 0x36, 0x0F
  };

  if (write_command(0x01) != ESP_OK) return false;
  vTaskDelay(pdMS_TO_TICKS(150));
  if (write_command(0x11) != ESP_OK) return false;
  vTaskDelay(pdMS_TO_TICKS(120));

  if (write_register(0xCF, power_control_b, sizeof(power_control_b)) != ESP_OK ||
      write_register(0xED, power_sequence, sizeof(power_sequence)) != ESP_OK ||
      write_register(0xE8, driver_timing_a, sizeof(driver_timing_a)) != ESP_OK ||
      write_register(0xCB, power_control_a, sizeof(power_control_a)) != ESP_OK ||
      write_register(0xF7, pump_ratio, sizeof(pump_ratio)) != ESP_OK ||
      write_register(0xEA, driver_timing_b, sizeof(driver_timing_b)) != ESP_OK ||
      write_register(0xC0, power_control_1, sizeof(power_control_1)) != ESP_OK ||
      write_register(0xC1, power_control_2, sizeof(power_control_2)) != ESP_OK ||
      write_register(0xC5, vcom_control_1, sizeof(vcom_control_1)) != ESP_OK ||
      write_register(0xC7, vcom_control_2, sizeof(vcom_control_2)) != ESP_OK ||
      write_register(0x36, memory_access, sizeof(memory_access)) != ESP_OK ||
      write_register(0x3A, pixel_format, sizeof(pixel_format)) != ESP_OK ||
      write_register(0xB1, frame_rate, sizeof(frame_rate)) != ESP_OK ||
      write_register(0xB6, display_function, sizeof(display_function)) != ESP_OK ||
      write_register(0xF2, enable_3_gamma, sizeof(enable_3_gamma)) != ESP_OK ||
      write_register(0x26, gamma_set, sizeof(gamma_set)) != ESP_OK ||
      write_register(0xE0, positive_gamma, sizeof(positive_gamma)) != ESP_OK ||
      write_register(0xE1, negative_gamma, sizeof(negative_gamma)) != ESP_OK ||
      write_command(0x21) != ESP_OK ||
      write_command(0x13) != ESP_OK ||
      write_command(0x29) != ESP_OK) {
    return false;
  }
  vTaskDelay(pdMS_TO_TICKS(20));
  return true;
}

bool tft_init(int mosi_gpio, int sclk_gpio, int cs_gpio, int dc_gpio,
              int rst_gpio, int blk_gpio)
{
  s_dc_gpio = dc_gpio;
  uint64_t pin_mask = (1ULL << dc_gpio) | (1ULL << rst_gpio);
  if (blk_gpio >= 0) pin_mask |= 1ULL << blk_gpio;

  gpio_config_t outputs = {
    .pin_bit_mask = pin_mask,
    .mode = GPIO_MODE_OUTPUT,
    .pull_up_en = GPIO_PULLUP_DISABLE,
    .pull_down_en = GPIO_PULLDOWN_DISABLE,
    .intr_type = GPIO_INTR_DISABLE,
  };
  esp_err_t err = gpio_config(&outputs);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "GPIO configuration failed: %s", esp_err_to_name(err));
    return false;
  }
  gpio_set_level(dc_gpio, 0);
  gpio_set_level(rst_gpio, 1);
  if (blk_gpio >= 0) gpio_set_level(blk_gpio, 1);

  spi_bus_config_t bus = {
    .mosi_io_num = mosi_gpio,
    .miso_io_num = -1,
    .sclk_io_num = sclk_gpio,
    .quadwp_io_num = -1,
    .quadhd_io_num = -1,
    .max_transfer_sz = TFT_TRANSFER_BYTES,
  };
  err = spi_bus_initialize(TFT_SPI_HOST, &bus, SPI_DMA_CH_AUTO);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "SPI bus initialization failed: %s", esp_err_to_name(err));
    return false;
  }

  spi_device_interface_config_t device = {
    .clock_speed_hz = 20000000,
    .mode = 0,
    .spics_io_num = cs_gpio,
    .queue_size = 1,
  };
  err = spi_bus_add_device(TFT_SPI_HOST, &device, &s_spi);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "SPI device initialization failed: %s", esp_err_to_name(err));
    spi_bus_free(TFT_SPI_HOST);
    return false;
  }

  gpio_set_level(rst_gpio, 0);
  vTaskDelay(pdMS_TO_TICKS(30));
  gpio_set_level(rst_gpio, 1);
  vTaskDelay(pdMS_TO_TICKS(120));
  if (!initialize_controller()) {
    ESP_LOGE(TAG, "ILI9341 initialization failed");
    spi_bus_remove_device(s_spi);
    s_spi = NULL;
    spi_bus_free(TFT_SPI_HOST);
    return false;
  }

  tft_clear(TFT_RGB565(0, 0, 0));
  tft_flush();
  ESP_LOGI(TAG, "ILI9341 ready: 240x320, MOSI=%d SCLK=%d CS=%d DC=%d RST=%d",
           mosi_gpio, sclk_gpio, cs_gpio, dc_gpio, rst_gpio);
  return true;
}

void tft_clear(uint16_t color)
{
  for (size_t i = 0; i < TFT_WIDTH * TFT_HEIGHT; ++i) s_frame[i] = color;
}

void tft_pixel(int x, int y, uint16_t color)
{
  if (x < 0 || x >= TFT_WIDTH || y < 0 || y >= TFT_HEIGHT) return;
  s_frame[y * TFT_WIDTH + x] = color;
}

void tft_fill_rect(int x, int y, int w, int h, uint16_t color)
{
  if (w <= 0 || h <= 0) return;
  int x0 = x < 0 ? 0 : x;
  int y0 = y < 0 ? 0 : y;
  int x1 = x + w > TFT_WIDTH ? TFT_WIDTH : x + w;
  int y1 = y + h > TFT_HEIGHT ? TFT_HEIGHT : y + h;
  if (x0 >= x1 || y0 >= y1) return;
  for (int row = y0; row < y1; ++row) {
    uint16_t *dst = &s_frame[row * TFT_WIDTH + x0];
    for (int col = x0; col < x1; ++col) *dst++ = color;
  }
}

void tft_hline(int x, int y, int len, uint16_t color)
{
  tft_fill_rect(x, y, len, 1, color);
}

void tft_vline(int x, int y, int len, uint16_t color)
{
  tft_fill_rect(x, y, 1, len, color);
}

void tft_line(int x0, int y0, int x1, int y1, uint16_t color)
{
  int dx = abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  int dy = -abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  int err = dx + dy;
  for (;;) {
    tft_pixel(x0, y0, color);
    if (x0 == x1 && y0 == y1) break;
    int twice_err = 2 * err;
    if (twice_err >= dy) { err += dy; x0 += sx; }
    if (twice_err <= dx) { err += dx; y0 += sy; }
  }
}

void tft_fill_disc(int cx, int cy, int r, uint16_t color)
{
  for (int y = -r; y <= r; ++y) {
    int span = (int)sqrtf((float)(r * r - y * y));
    tft_hline(cx - span, cy + y, span * 2 + 1, color);
  }
}

void tft_bitmap(int x, int y, int w, int h, const uint8_t *bits,
                uint16_t color, uint8_t scale)
{
  if (!bits || w <= 0 || h <= 0 || scale == 0) return;
  int bytes_per_row = (w + 7) / 8;
  for (int ry = 0; ry < h; ++ry) {
    for (int rx = 0; rx < w; ++rx) {
      if (bits[ry * bytes_per_row + (rx >> 3)] & (1u << (7 - (rx & 7)))) {
        tft_fill_rect(x + rx * scale, y + ry * scale, scale, scale, color);
      }
    }
  }
}

void tft_blend_image_rgb565(int x, int y, int w, int h,
                            const uint16_t *pixels, const uint8_t *alpha)
{
  if (!pixels || !alpha || w <= 0 || h <= 0) return;
  for (int iy = 0; iy < h; ++iy) {
    int dy = y + iy;
    if (dy < 0 || dy >= TFT_HEIGHT) continue;
    for (int ix = 0; ix < w; ++ix) {
      int dx = x + ix;
      if (dx < 0 || dx >= TFT_WIDTH) continue;
      size_t src = (size_t)iy * w + ix;
      uint8_t a = alpha[src];
      if (a == 0) continue;
      uint16_t fg = pixels[src];
      if (a == 255) {
        s_frame[(size_t)dy * TFT_WIDTH + dx] = fg;
        continue;
      }
      uint16_t *dst = &s_frame[(size_t)dy * TFT_WIDTH + dx];
      uint16_t bg = *dst;
      uint32_t inv = 255U - a;
      uint32_t r = ((((fg >> 11) & 0x1F) * a) + (((bg >> 11) & 0x1F) * inv)) / 255U;
      uint32_t g = ((((fg >> 5) & 0x3F) * a) + (((bg >> 5) & 0x3F) * inv)) / 255U;
      uint32_t b = (((fg & 0x1F) * a) + ((bg & 0x1F) * inv)) / 255U;
      *dst = (uint16_t)((r << 11) | (g << 5) | b);
    }
  }
}

void tft_blend_image_rgb565_pose(int x, int y, int src_w, int src_h,
                                   int dst_w, int dst_h,
                                   const uint16_t *pixels,
                                   const uint8_t *alpha, bool mirror)
{
  if (!pixels || !alpha || src_w <= 0 || src_h <= 0 ||
      dst_w <= 0 || dst_h <= 0) return;

  for (int iy = 0; iy < dst_h; ++iy) {
    int dy = y + iy;
    if (dy < 0 || dy >= TFT_HEIGHT) continue;
    int sy = (int)((int32_t)iy * src_h / dst_h);
    for (int ix = 0; ix < dst_w; ++ix) {
      int dx = x + ix;
      if (dx < 0 || dx >= TFT_WIDTH) continue;
      int sx = (int)((int32_t)ix * src_w / dst_w);
      if (mirror) sx = src_w - 1 - sx;
      size_t src = (size_t)sy * (size_t)src_w + (size_t)sx;
      uint8_t a = alpha[src];
      if (a == 0) continue;

      uint16_t fg = pixels[src];
      uint16_t *dst = &s_frame[(size_t)dy * TFT_WIDTH + dx];
      if (a == 255) {
        *dst = fg;
        continue;
      }

      uint16_t bg = *dst;
      uint32_t inv = 255U - a;
      uint32_t r = ((((fg >> 11) & 0x1F) * a) +
                    (((bg >> 11) & 0x1F) * inv)) / 255U;
      uint32_t g = ((((fg >> 5) & 0x3F) * a) +
                    (((bg >> 5) & 0x3F) * inv)) / 255U;
      uint32_t b = (((fg & 0x1F) * a) +
                    ((bg & 0x1F) * inv)) / 255U;
      *dst = (uint16_t)((r << 11) | (g << 5) | b);
    }
  }
}

void tft_blend_image_rgb565_scaled(int x, int y, int src_w, int src_h,
                                   int dst_w, int dst_h, const uint16_t *pixels,
                                   const uint8_t *alpha) {
  tft_blend_image_rgb565_pose(x,y,src_w,src_h,dst_w,dst_h,pixels,alpha,false);
}

void tft_draw_image_rgb565_scaled_region(
    int x, int y, int src_w, int src_h, int dst_w, int dst_h,
    const uint16_t *pixels, int clip_x, int clip_y, int clip_w, int clip_h)
{
  if (!pixels || src_w <= 0 || src_h <= 0 ||
      dst_w <= 0 || dst_h <= 0 || clip_w <= 0 || clip_h <= 0) return;

  int first_x = clip_x - x;
  int first_y = clip_y - y;
  int last_x = clip_x + clip_w - x;
  int last_y = clip_y + clip_h - y;
  if (first_x < 0) first_x = 0;
  if (first_y < 0) first_y = 0;
  if (last_x > dst_w) last_x = dst_w;
  if (last_y > dst_h) last_y = dst_h;
  if (first_x >= last_x || first_y >= last_y) return;

  for (int iy = first_y; iy < last_y; ++iy) {
    int dy = y + iy;
    if (dy < 0 || dy >= TFT_HEIGHT) continue;
    int sy = (int)((int64_t)iy * src_h / dst_h);
    uint16_t *dst = &s_frame[(size_t)dy * TFT_WIDTH + x + first_x];
    for (int ix = first_x; ix < last_x; ++ix) {
      int sx = (int)((int64_t)ix * src_w / dst_w);
      *dst++ = pixels[(size_t)sy * (size_t)src_w + (size_t)sx];
    }
  }
}

void tft_text(int x, int y, const char *str, uint16_t color)
{
  for (const char *p = str; *p; ++p) {
    const uint8_t *glyph = BUDDY_FONT[buddy_font_index(*p)];
    for (int col = 0; col < 5; ++col) {
      for (int row = 0; row < 7; ++row) {
        if (glyph[col] & (1u << row)) tft_pixel(x + col, y + row, color);
      }
    }
    x += 6;
  }
}

void tft_flush_rect(int x, int y, int w, int h)
{
  if (w <= 0 || h <= 0 || x >= TFT_WIDTH || y >= TFT_HEIGHT ||
      x + w <= 0 || y + h <= 0) return;
  int x0 = x < 0 ? 0 : x;
  int y0 = y < 0 ? 0 : y;
  int x1 = x + w > TFT_WIDTH ? TFT_WIDTH : x + w;
  int y1 = y + h > TFT_HEIGHT ? TFT_HEIGHT : y + h;
  if (x0 >= x1 || y0 >= y1) return;

  const uint8_t columns[] = {
    (uint8_t)((x0 + TFT_X_OFFSET) >> 8), (uint8_t)(x0 + TFT_X_OFFSET),
    (uint8_t)((x1 - 1 + TFT_X_OFFSET) >> 8), (uint8_t)(x1 - 1 + TFT_X_OFFSET)
  };
  const uint8_t rows[] = {
    (uint8_t)((y0 + TFT_Y_OFFSET) >> 8), (uint8_t)(y0 + TFT_Y_OFFSET),
    (uint8_t)((y1 - 1 + TFT_Y_OFFSET) >> 8), (uint8_t)(y1 - 1 + TFT_Y_OFFSET)
  };
  if (write_register(0x2A, columns, sizeof(columns)) != ESP_OK ||
      write_register(0x2B, rows, sizeof(rows)) != ESP_OK ||
      write_command(0x2C) != ESP_OK) {
    ESP_LOGE(TAG, "Failed to set display window");
    return;
  }

  for (int row = y0; row < y1; row += TFT_CHUNK_ROWS) {
    int rows_in_chunk = y1 - row;
    if (rows_in_chunk > TFT_CHUNK_ROWS) rows_in_chunk = TFT_CHUNK_ROWS;
    size_t pixel_count = (size_t)rows_in_chunk * (size_t)(x1 - x0);
    size_t offset = 0;
    for (int chunk_row = 0; chunk_row < rows_in_chunk; ++chunk_row) {
      size_t start = (size_t)(row + chunk_row) * TFT_WIDTH + x0;
      for (int col = x0; col < x1; ++col) {
        uint16_t pixel = s_frame[start++];
        s_transfer[offset++] = (uint8_t)(pixel >> 8);
        s_transfer[offset++] = (uint8_t)pixel;
      }
    }
    esp_err_t err = write_data(s_transfer, pixel_count * 2);
    if (err != ESP_OK) {
      ESP_LOGE(TAG, "Frame transfer failed at row %d: %s", row, esp_err_to_name(err));
      return;
    }
  }
}

void tft_flush(void)
{
  tft_flush_rect(0, 0, TFT_WIDTH, TFT_HEIGHT);
}
