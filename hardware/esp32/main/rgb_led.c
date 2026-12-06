#include "rgb_led.h"

#include "driver/rmt_encoder.h"
#include "driver/rmt_tx.h"
#include "esp_err.h"
#include "esp_log.h"

#define RGB_LED_GPIO 48
#define RGB_LED_RESOLUTION_HZ 10000000
#define RGB_LED_BRIGHTNESS 32

static const char *TAG = "BuddyRGB";
static rmt_channel_handle_t s_channel;
static rmt_encoder_handle_t s_encoder;
static bool s_ready;

bool rgb_led_init(void)
{
  rmt_tx_channel_config_t channel_config = {
    .gpio_num = RGB_LED_GPIO,
    .clk_src = RMT_CLK_SRC_DEFAULT,
    .resolution_hz = RGB_LED_RESOLUTION_HZ,
    .mem_block_symbols = 64,
    .trans_queue_depth = 1,
  };
  esp_err_t err = rmt_new_tx_channel(&channel_config, &s_channel);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "RMT channel init failed: %s", esp_err_to_name(err));
    return false;
  }

  rmt_bytes_encoder_config_t encoder_config = {
    .bit0 = {.duration0 = 3, .level0 = 1, .duration1 = 9, .level1 = 0},
    .bit1 = {.duration0 = 6, .level0 = 1, .duration1 = 6, .level1 = 0},
    .flags.msb_first = 1,
  };
  err = rmt_new_bytes_encoder(&encoder_config, &s_encoder);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "RMT encoder init failed: %s", esp_err_to_name(err));
    rmt_del_channel(s_channel);
    s_channel = NULL;
    return false;
  }

  err = rmt_enable(s_channel);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "RMT channel enable failed: %s", esp_err_to_name(err));
    rmt_del_encoder(s_encoder);
    rmt_del_channel(s_channel);
    s_encoder = NULL;
    s_channel = NULL;
    return false;
  }

  s_ready = true;
  ESP_LOGI(TAG, "Single-wire RGB LED ready on GPIO%d", RGB_LED_GPIO);
  rgb_led_set(0, 0, 0);
  return true;
}

void rgb_led_set(uint8_t red, uint8_t green, uint8_t blue)
{
  if (!s_ready) return;

  uint8_t grb[] = {
    (uint8_t)((uint16_t)green * RGB_LED_BRIGHTNESS / 255),
    (uint8_t)((uint16_t)red * RGB_LED_BRIGHTNESS / 255),
    (uint8_t)((uint16_t)blue * RGB_LED_BRIGHTNESS / 255),
  };
  const rmt_transmit_config_t tx_config = {.loop_count = 0};
  esp_err_t err = rmt_transmit(s_channel, s_encoder, grb, sizeof(grb), &tx_config);
  if (err == ESP_OK) err = rmt_tx_wait_all_done(s_channel, 100);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "RGB LED update failed: %s", esp_err_to_name(err));
  }
}
