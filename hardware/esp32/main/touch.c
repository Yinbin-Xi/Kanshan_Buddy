#include "touch.h"
#include "tft.h"

#include "driver/gpio.h"
#include "driver/i2c.h"
#include "esp_err.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define TOUCH_I2C_PORT I2C_NUM_0
#define TOUCH_I2C_HZ 100000
#define TOUCH_TIMEOUT pdMS_TO_TICKS(40)

typedef enum {
  TOUCH_IC_NONE,
  TOUCH_IC_FT6X36,
  TOUCH_IC_GT911,
  TOUCH_IC_CST816
} TouchIc;

static const char *TAG = "BuddyTouch";
static TouchIc s_ic;
static uint8_t s_address;
static bool s_ready;

static bool probe_address(uint8_t address)
{
  i2c_cmd_handle_t command = i2c_cmd_link_create();
  if (!command) return false;
  esp_err_t err = i2c_master_start(command);
  if (err == ESP_OK)
    err = i2c_master_write_byte(command,
                                (uint8_t)((address << 1) | I2C_MASTER_WRITE), true);
  if (err == ESP_OK) err = i2c_master_stop(command);
  if (err == ESP_OK)
    err = i2c_master_cmd_begin(TOUCH_I2C_PORT, command, TOUCH_TIMEOUT);
  i2c_cmd_link_delete(command);
  return err == ESP_OK;
}

static esp_err_t read_register(uint8_t address, const uint8_t *reg,
                               size_t reg_len, uint8_t *data, size_t data_len)
{
  return i2c_master_write_read_device(TOUCH_I2C_PORT, address, reg, reg_len,
                                      data, data_len, TOUCH_TIMEOUT);
}

static esp_err_t write_register(uint8_t address, const uint8_t *data, size_t len)
{
  return i2c_master_write_to_device(TOUCH_I2C_PORT, address, data, len,
                                   TOUCH_TIMEOUT);
}

static bool find_controller(void)
{
  static const struct {
    uint8_t address;
    TouchIc ic;
    const char *name;
  } candidates[] = {
    {0x38, TOUCH_IC_FT6X36, "FT6x36-compatible"},
    {0x5D, TOUCH_IC_GT911, "GT911"},
    {0x14, TOUCH_IC_GT911, "GT911"},
    {0x15, TOUCH_IC_CST816, "CST816-compatible"},
  };

  for (size_t i = 0; i < sizeof(candidates) / sizeof(candidates[0]); ++i) {
    if (probe_address(candidates[i].address)) {
      s_address = candidates[i].address;
      s_ic = candidates[i].ic;
      ESP_LOGI(TAG, "Detected %s at I2C address 0x%02X",
               candidates[i].name, s_address);
      return true;
    }
  }
  ESP_LOGW(TAG, "No supported capacitive touch controller found on I2C");
  return false;
}

bool touch_init(int sda_gpio, int scl_gpio, int rst_gpio, int int_gpio)
{
  i2c_config_t config = {
    .mode = I2C_MODE_MASTER,
    .sda_io_num = sda_gpio,
    .scl_io_num = scl_gpio,
    .sda_pullup_en = GPIO_PULLUP_ENABLE,
    .scl_pullup_en = GPIO_PULLUP_ENABLE,
    .master.clk_speed = TOUCH_I2C_HZ,
  };
  esp_err_t err = i2c_param_config(TOUCH_I2C_PORT, &config);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "I2C config failed: %s", esp_err_to_name(err));
    return false;
  }
  err = i2c_driver_install(TOUCH_I2C_PORT, I2C_MODE_MASTER, 0, 0, 0);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "I2C driver install failed: %s", esp_err_to_name(err));
    return false;
  }

  if (rst_gpio >= 0) {
    gpio_config_t reset = {
      .pin_bit_mask = 1ULL << rst_gpio,
      .mode = GPIO_MODE_OUTPUT,
      .pull_up_en = GPIO_PULLUP_DISABLE,
      .pull_down_en = GPIO_PULLDOWN_DISABLE,
      .intr_type = GPIO_INTR_DISABLE,
    };
    err = gpio_config(&reset);
    if (err != ESP_OK) {
      ESP_LOGE(TAG, "Touch reset GPIO config failed: %s", esp_err_to_name(err));
      i2c_driver_delete(TOUCH_I2C_PORT);
      return false;
    }
    gpio_set_level(rst_gpio, 0);
    vTaskDelay(pdMS_TO_TICKS(10));
    gpio_set_level(rst_gpio, 1);
    vTaskDelay(pdMS_TO_TICKS(80));
  }

  if (int_gpio >= 0) {
    gpio_config_t interrupt = {
      .pin_bit_mask = 1ULL << int_gpio,
      .mode = GPIO_MODE_INPUT,
      .pull_up_en = GPIO_PULLUP_ENABLE,
      .pull_down_en = GPIO_PULLDOWN_DISABLE,
      .intr_type = GPIO_INTR_DISABLE,
    };
    err = gpio_config(&interrupt);
    if (err != ESP_OK) {
      ESP_LOGE(TAG, "Touch interrupt GPIO config failed: %s", esp_err_to_name(err));
      i2c_driver_delete(TOUCH_I2C_PORT);
      return false;
    }
  }

  s_ready = find_controller();
  return s_ready;
}

static bool read_ft6x36(TouchPoint *point)
{
  const uint8_t reg = 0x02;
  uint8_t data[5];
  esp_err_t err = read_register(s_address, &reg, sizeof(reg), data, sizeof(data));
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "FT6x36 read failed: %s", esp_err_to_name(err));
    return false;
  }
  point->pressed = (data[0] & 0x0F) > 0;
  if (point->pressed) {
    point->x = (uint16_t)(((data[1] & 0x0F) << 8) | data[2]);
    point->y = (uint16_t)(((data[3] & 0x0F) << 8) | data[4]);
  }
  return true;
}

static bool read_gt911(TouchPoint *point)
{
  const uint8_t status_reg[] = {0x81, 0x4E};
  uint8_t status;
  esp_err_t err = read_register(s_address, status_reg, sizeof(status_reg),
                                &status, sizeof(status));
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "GT911 status read failed: %s", esp_err_to_name(err));
    return false;
  }
  point->pressed = (status & 0x80) && (status & 0x0F);
  if (status & 0x80) {
    if (point->pressed) {
      const uint8_t point_reg[] = {0x81, 0x4F};
      uint8_t data[8];
      err = read_register(s_address, point_reg, sizeof(point_reg), data, sizeof(data));
      if (err != ESP_OK) {
        ESP_LOGW(TAG, "GT911 point read failed: %s", esp_err_to_name(err));
        return false;
      }
      point->x = (uint16_t)(data[1] | ((uint16_t)data[2] << 8));
      point->y = (uint16_t)(data[3] | ((uint16_t)data[4] << 8));
    }
    const uint8_t clear_status[] = {0x81, 0x4E, 0x00};
    err = write_register(s_address, clear_status, sizeof(clear_status));
    if (err != ESP_OK) {
      ESP_LOGW(TAG, "GT911 status clear failed: %s", esp_err_to_name(err));
      return false;
    }
  }
  return true;
}

static bool read_cst816(TouchPoint *point)
{
  const uint8_t reg = 0x02;
  uint8_t data[6];
  esp_err_t err = read_register(s_address, &reg, sizeof(reg), data, sizeof(data));
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "CST816 read failed: %s", esp_err_to_name(err));
    return false;
  }
  point->pressed = (data[0] & 0x0F) > 0;
  if (point->pressed) {
    point->x = (uint16_t)(((data[1] & 0x0F) << 8) | data[2]);
    point->y = (uint16_t)(((data[3] & 0x0F) << 8) | data[4]);
  }
  return true;
}

bool touch_read(TouchPoint *point)
{
  if (!s_ready || !point) return false;
  point->pressed = false;
  point->x = 0;
  point->y = 0;

  bool ok = false;
  switch (s_ic) {
    case TOUCH_IC_FT6X36: ok = read_ft6x36(point); break;
    case TOUCH_IC_GT911:  ok = read_gt911(point);  break;
    case TOUCH_IC_CST816: ok = read_cst816(point); break;
    default: return false;
  }
  if (!ok || !point->pressed) return ok;

  if (point->x >= TFT_WIDTH) point->x = TFT_WIDTH - 1;
  if (point->y >= TFT_HEIGHT) point->y = TFT_HEIGHT - 1;
  point->x = TFT_WIDTH - 1 - point->x;
  point->y = TFT_HEIGHT - 1 - point->y;
  return true;
}
