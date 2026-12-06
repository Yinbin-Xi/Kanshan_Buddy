/*
 * 不掉线伙伴 · ESP-IDF 版主控
 * TFT 内刘看山自由游动 / 追食 / 养成 / 离线提醒 / HTTP 控制 API
 */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <stdint.h>
#include "lwip/netdb.h"
#include "lwip/sockets.h"

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "esp_system.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_log.h"
#include "esp_err.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "esp_http_server.h"
#include "driver/i2s.h"
#include "driver/gpio.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "sdkconfig.h"

#include "tft.h"
#include "pet_engine.h"
#include "audio.h"
#include "kanshan_image.h"
#include "touch.h"
#include "rgb_led.h"

static const char *TAG = "BuddyPet";

// 由 idf_component_register(EMBED_TXTFILES "web_page.html") 生成
extern const uint8_t web_page_html_start[] asm("_binary_web_page_html_start");
extern const uint8_t web_page_html_end[]   asm("_binary_web_page_html_end");
extern const uint8_t scenes_rgb565_start[] asm("_binary_scenes_rgb565_start");
extern const uint8_t room_rgb565_start[] asm("_binary_room_rgb565_start");
extern const uint8_t room_jpg_start[] asm("_binary_room_jpg_start");
extern const uint8_t room_jpg_end[] asm("_binary_room_jpg_end");

static const char *SCENE_NAME[] = {"tank", "room", "camp", "night"};
extern const uint8_t walk_rgb565a_start[] asm("_binary_walk_rgb565a_start");
extern const uint8_t walk_rgb565a_end[] asm("_binary_walk_rgb565a_end");
static const int SCENE_OUTDOOR_WIDTH = 240;
static const int SCENE_OUTDOOR_HEIGHT = 227;
static const uint8_t SCENE_LED_COLORS[4][3] = {
  {24, 255, 32}, {0, 160, 255}, {0, 255, 180}, {48, 32, 255}
};

static PetState g_pet;
static SemaphoreHandle_t g_lock;
static bool g_display_present = false;
static bool g_audio_ready = false;
static SemaphoreHandle_t g_mic_lock;
static bool g_mic_recording;
static const char *g_mic_label = "VOICE";
static bool g_save_pending = false;
static uint32_t g_save_after = 0;
static uint8_t g_saved_scene;
static uint8_t g_saved_hunger;
static uint8_t g_saved_happiness;
static uint16_t g_saved_bond;
static uint8_t g_screen_page;
static bool g_screen_dirty = true;
static bool g_lamp_on = true;
static int8_t g_active_action = -1;
static uint32_t g_voice_request;
static uint32_t g_pat_request;
static uint32_t g_pair_until;
static unsigned g_pair_code;
static unsigned g_pair_attempts;
static esp_netif_t *g_sta_netif;
static esp_timer_handle_t g_wifi_retry;
static TaskHandle_t g_dns_task;
static uint32_t g_sta_generation;
static esp_ip4_addr_t g_sta_ip;
static bool g_sta_configured;
static bool g_sta_dns_ok;

static inline uint32_t now_ms(void) { return (uint32_t)(esp_timer_get_time() / 1000ULL); }

/* ---------- 持久化（NVS） ---------- */
static uint32_t pack_state(void) {
  return (g_pet.scene & 0x3) |
         ((uint32_t)(g_pet.hunger & 0x7F) << 2) |
         ((uint32_t)(g_pet.happiness & 0x7F) << 9) |
         ((uint32_t)(g_pet.bond & 0x3FFF) << 16);
}

static void storage_load(void) {
  nvs_handle_t h;
  esp_err_t err = nvs_open("buddy", NVS_READONLY, &h);
  if (err == ESP_ERR_NVS_NOT_FOUND) return;
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "NVS open failed: %s", esp_err_to_name(err));
    return;
  }
  uint32_t packed;
  err = nvs_get_u32(h, "state", &packed);
  if (err == ESP_OK) {
    g_pet.scene = packed & 0x3;
    g_pet.hunger = (packed >> 2) & 0x7F;
    g_pet.happiness = (packed >> 9) & 0x7F;
    g_pet.bond = (packed >> 16) & 0x3FFF;
    if (g_pet.hunger > 100) g_pet.hunger = 100;
    if (g_pet.happiness > 100) g_pet.happiness = 100;
    ESP_LOGI(TAG, "state restored: food=%u mood=%u bond=%u",
             g_pet.hunger, g_pet.happiness, g_pet.bond);
  } else if (err != ESP_ERR_NVS_NOT_FOUND) {
    ESP_LOGE(TAG, "NVS state read failed: %s", esp_err_to_name(err));
  }
  nvs_close(h);
}

static void storage_mark_saved(void) {
  g_saved_scene = g_pet.scene;
  g_saved_hunger = g_pet.hunger;
  g_saved_happiness = g_pet.happiness;
  g_saved_bond = g_pet.bond;
}

static bool storage_save(void) {
  nvs_handle_t h;
  esp_err_t err = nvs_open("buddy", NVS_READWRITE, &h);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "NVS open for save failed: %s", esp_err_to_name(err));
    return false;
  }
  err = nvs_set_u32(h, "state", pack_state());
  if (err == ESP_OK) err = nvs_commit(h);
  nvs_close(h);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "NVS save failed: %s", esp_err_to_name(err));
    return false;
  }
  storage_mark_saved();
  return true;
}

/* ---------- TFT 渲染 ---------- */
#define HEADER_HEIGHT 40
#define WORLD_TOP 118
#define WORLD_BOTTOM 309
#define OUTDOOR_TOP 82
#define OUTDOOR_BOTTOM 234
#define OUTDOOR_GROUND_Y 198
#define PET_RENDER_MAX_WIDTH 96
#define PET_RENDER_MAX_HEIGHT 146
#define ACTION_LEFT 4
#define ACTION_TOP 46
#define ACTION_WIDTH 74
#define ACTION_HEIGHT 27
#define ACTION_COLUMN_GAP 4
#define ACTION_ROW_GAP 4
#define ACTION_COLUMNS 3

static uint16_t scene_sky_color(uint8_t scene) {
  static const uint16_t colors[] = {
    TFT_RGB565(135, 195, 205), TFT_RGB565(123, 177, 208),
    TFT_RGB565(118, 195, 207), TFT_RGB565(17, 29, 72)
  };
  return colors[scene < 4 ? scene : 0];
}

static uint16_t scene_ground_color(uint8_t scene) {
  static const uint16_t colors[] = {
    TFT_RGB565(91, 151, 83), TFT_RGB565(231, 240, 242),
    TFT_RGB565(225, 190, 133), TFT_RGB565(31, 48, 73)
  };
  return colors[scene < 4 ? scene : 0];
}

static const uint16_t *scene_image(uint8_t scene) {
  if (scene >= 4) scene = 0;
  size_t offset = (size_t)scene * SCENE_OUTDOOR_WIDTH * SCENE_OUTDOOR_HEIGHT * sizeof(uint16_t);
  return (const uint16_t *)(const void *)(scenes_rgb565_start + offset);
}

static void draw_scene_region(const uint16_t *pixels, int src_w, int src_h,
                              int x, int y, int dst_w, int dst_h, int clip_x,
                              int clip_y, int clip_w, int clip_h) {
  tft_draw_image_rgb565_scaled_region(x, y, src_w, src_h, dst_w, dst_h,
                                      pixels, clip_x, clip_y, clip_w, clip_h);
}

static void paint_room_region(int x, int y, int w, int h) {
  const int room_height = WORLD_BOTTOM - WORLD_TOP;
  const uint16_t *room = (const uint16_t *)(const void *)room_rgb565_start;
  if (g_lamp_on) {
    draw_scene_region(room, TFT_WIDTH, room_height, 0, WORLD_TOP,
                      TFT_WIDTH, room_height, x, y, w, h);
    return;
  }
  int left = x < 0 ? 0 : x;
  int right = x + w > TFT_WIDTH ? TFT_WIDTH : x + w;
  int top = y < WORLD_TOP ? WORLD_TOP : y;
  int bottom = y + h > WORLD_BOTTOM ? WORLD_BOTTOM : y + h;
  for (int row = top; row < bottom; ++row) {
    for (int col = left; col < right; ++col) {
      uint16_t color = room[(row - WORLD_TOP) * TFT_WIDTH + col];
      tft_pixel(col, row, (color >> 1) & 0x7bef);
    }
  }
}

static void paint_landscape_region(int x, int y, int w, int h) {
  int top = y < OUTDOOR_TOP ? OUTDOOR_TOP : y;
  int bottom = y + h > OUTDOOR_BOTTOM ? OUTDOOR_BOTTOM : y + h;
  if (x >= TFT_WIDTH || x + w <= 0 || top >= bottom) return;
  int left = x < 0 ? 0 : x;
  int right = x + w > TFT_WIDTH ? TFT_WIDTH : x + w;
  if (top >= bottom || left >= right) return;
  int width = right - left;
  int image_bottom = WORLD_BOTTOM;
  int image_clip_top = top > OUTDOOR_TOP ? top : OUTDOOR_TOP;
  int image_clip_bottom = bottom < image_bottom ? bottom : image_bottom;
  if (left < right && image_clip_top < image_clip_bottom) {
    draw_scene_region(scene_image(g_pet.scene),
        SCENE_OUTDOOR_WIDTH, SCENE_OUTDOOR_HEIGHT, 0, OUTDOOR_TOP, TFT_WIDTH,
        SCENE_OUTDOOR_HEIGHT, left, image_clip_top, width, image_clip_bottom - image_clip_top);
  }
  int ground_top = top > image_bottom ? top : image_bottom;
  if (ground_top < bottom)
    tft_fill_rect(left, ground_top, width, bottom - ground_top,
                  scene_ground_color(g_pet.scene));
}

static void paint_world_region(int x, int y, int w, int h) {
  if (g_screen_page == 0) paint_room_region(x, y, w, h);
  else paint_landscape_region(x, y, w, h);
}

static void draw_action_buttons(void) {
  static const char *labels[] = {"FEED", "PAT", "VOICE", "RUN", "STAY", "GO"};
  tft_fill_rect(0, ACTION_TOP, TFT_WIDTH,
                WORLD_TOP - ACTION_TOP, TFT_RGB565(31, 43, 41));
  for (int i = 0; i < 6; ++i) {
    int x = ACTION_LEFT + (i % ACTION_COLUMNS) *
            (ACTION_WIDTH + ACTION_COLUMN_GAP);
    int y = ACTION_TOP + (i / ACTION_COLUMNS) *
            (ACTION_HEIGHT + ACTION_ROW_GAP);
    bool active = i == g_active_action && i != 5;
    uint16_t fill = active ? TFT_RGB565(116, 83, 49) : TFT_RGB565(56, 72, 64);
    uint16_t edge = active ? TFT_RGB565(250, 210, 137) : TFT_RGB565(110, 126, 108);
    tft_fill_rect(x, y, ACTION_WIDTH, ACTION_HEIGHT, edge);
    tft_fill_rect(x + 1, y + 1, ACTION_WIDTH - 2, ACTION_HEIGHT - 2, fill);
    const char *label = i == 2 ? g_mic_label : labels[i];
    int text_x = x + (ACTION_WIDTH - (int)strlen(label) * 6) / 2;
    tft_text(text_x, y + 10, label, TFT_RGB565(255, 242, 219));
  }
}

static void draw_pomodoro_badge(void) {
  char text[12];
  uint32_t remaining = pet_remaining(&g_pet, now_ms());
  char prefix = g_pet.timer_mode == 2 ? 'F'
      : g_pet.timer_mode == 3 ? 'B'
      : g_pet.timer_mode == 1 ? 'T' : 'P';
  if (g_pet.alert_active && g_pet.timer_mode == 1)
    snprintf(text, sizeof(text), "TIME UP");
  else if (!g_pet.timer_active && g_pet.timer_mode >= 2)
    snprintf(text, sizeof(text), "%c DONE", prefix);
  else if (g_pet.timer_mode == 0)
    snprintf(text, sizeof(text), "NO TIMER");
  else
    snprintf(text, sizeof(text), "%c%02lu:%02lu", prefix,
             (unsigned long)(remaining / 60),
             (unsigned long)(remaining % 60));
  tft_fill_rect(72, 3, 60, 17, TFT_RGB565(26, 47, 45));
  tft_text(75, 8, text, TFT_RGB565(255, 223, 151));
}

static void draw_header(void) {
  char line[24];
  tft_fill_rect(0, 0, TFT_WIDTH, HEADER_HEIGHT, TFT_RGB565(26, 47, 45));
  tft_text(8, 7, "KANSHAN", TFT_RGB565(255, 244, 221));
  snprintf(line, sizeof(line), "F%u H%u",
           (unsigned)g_pet.hunger, (unsigned)g_pet.happiness);
  tft_text(178, 7, line, TFT_RGB565(255, 223, 151));
  draw_pomodoro_badge();
  tft_fill_rect(18, 24, 58, 5, TFT_RGB565(49, 62, 62));
  tft_fill_rect(96, 24, 58, 5, TFT_RGB565(49, 62, 62));
  tft_fill_rect(174, 24, 58, 5, TFT_RGB565(49, 62, 62));
  tft_fill_rect(18, 24, (int)(58UL * g_pet.hunger / 100),
                5, TFT_RGB565(139, 218, 147));
  tft_fill_rect(96, 24, (int)(58UL * g_pet.happiness / 100),
                5, TFT_RGB565(255, 157, 167));
  tft_fill_rect(174, 24, (int)(58UL * g_pet.bond / 9999),
                5, TFT_RGB565(155, 194, 255));
  tft_text(24, 31, "FOOD", TFT_RGB565(189, 207, 183));
  tft_text(103, 31, "JOY", TFT_RGB565(231, 183, 183));
  tft_text(179, 31, "BOND", TFT_RGB565(183, 199, 231));
}

static void draw_page_indicator(void) {
  tft_fill_rect(0, 310, TFT_WIDTH, 10, TFT_RGB565(26, 47, 45));
  tft_fill_disc(112, 315, 3, g_screen_page == 0
      ? TFT_RGB565(255, 223, 151) : TFT_RGB565(112, 135, 126));
  tft_fill_disc(128, 315, 3, g_screen_page == 1
      ? TFT_RGB565(255, 223, 151) : TFT_RGB565(112, 135, 126));
}

static void draw_home_screen(void) {
  tft_clear(scene_sky_color(g_pet.scene));
  draw_header();
  draw_action_buttons();
  paint_world_region(0, WORLD_TOP, TFT_WIDTH, WORLD_BOTTOM - WORLD_TOP);
  draw_page_indicator();
}

static void draw_timer_status(uint32_t now) {
  char line[32];
  tft_fill_rect(4, 283, 232, 21, TFT_RGB565(24, 43, 51));
  if (g_pair_until && !reached(now, g_pair_until)) {
    snprintf(line, sizeof(line), "CODE %06u - TAP HIDE", g_pair_code);
    tft_text(9, 290, line, TFT_RGB565(255, 223, 151));
  } else if (g_pet.alert_active && g_pet.timer_mode == 1) {
    tft_text(9, 290, "TIME UP",
             TFT_RGB565(255, 167, 130));
  } else if (g_pet.timer_active) {
    uint32_t seconds = pet_remaining(&g_pet, now);
    const char *phase = g_pet.timer_mode == 2 ? "FOCUS"
        : g_pet.timer_mode == 3 ? "BREAK" : "TIMER";
    snprintf(line, sizeof(line), "%s %02lu:%02lu", phase,
             (unsigned long)(seconds / 60),
             (unsigned long)(seconds % 60));
    tft_text(9, 290, line, TFT_RGB565(255, 223, 151));
  } else if (g_pet.timer_mode >= 2) {
    tft_text(9, 290, g_pet.timer_mode == 2 ? "FOCUS DONE - 5M BREAK"
                                          : "BREAK DONE - START FOCUS",
             TFT_RGB565(255, 223, 151));
  } else {
    if (g_sta_ip.addr)
      snprintf(line, sizeof(line), "Wi-Fi " IPSTR, IP2STR(&g_sta_ip));
    else
      snprintf(line, sizeof(line), "%s", "Wi-Fi SETUP: 192.168.4.1");
    tft_text(9, 290, line, TFT_RGB565(202, 221, 218));
  }
}

static void draw_tools_screen(uint32_t now) {
  static const char *scenes[] = {"MEADOW", "SNOW", "COAST", "STARS"};
  static const char *timers[] = {"FOCUS 25", "BREAK 5", "10M", "STOP"};
  tft_clear(scene_sky_color(g_pet.scene));
  draw_header();
  for (int i = 0; i < 4; ++i) {
    int x = 4 + i * 58;
    int y = 46;
    uint16_t color = g_pet.scene == i
        ? TFT_RGB565(85, 117, 91) : TFT_RGB565(48, 73, 65);
    tft_fill_rect(x, y, 54, 27, color);
    tft_text(x + 5, y + 10, scenes[i], TFT_RGB565(235, 246, 222));
  }
  paint_world_region(0, OUTDOOR_TOP, TFT_WIDTH,
                     OUTDOOR_BOTTOM - OUTDOOR_TOP);
  tft_fill_rect(4, OUTDOOR_BOTTOM, 232, 16, TFT_RGB565(24, 43, 51));
  tft_text(35, 239, "POMODORO", TFT_RGB565(255, 236, 208));
  tft_fill_rect(122, OUTDOOR_BOTTOM, 114, 16, TFT_RGB565(38, 92, 82));
  bool pairing = g_pair_until && !reached(now, g_pair_until);
  tft_text(167, 239, pairing ? "HIDE" : "PAIR", TFT_RGB565(245, 255, 252));
  for (int i = 0; i < 4; ++i) {
    int x = 4 + i * 58;
    int y = 252;
    tft_fill_rect(x, y, 54, 27, TFT_RGB565(48, 73, 65));
    int text_x = x + (54 - (int)strlen(timers[i]) * 6) / 2;
    tft_text(text_x, y + 10, timers[i], TFT_RGB565(255, 236, 208));
  }
  draw_timer_status(now);
  draw_page_indicator();
}

static void draw_pet(uint32_t now, int pet_x, int pet_y, int pet_width,
                     int pet_height) {
  if (g_pet.mood == M_WALK || g_pet.mood == M_RUN) {
    enum { width = 64, height = 92, pixels = width * height, stride = pixels * 3 };
    unsigned phase = g_pet.walk_phase;
    unsigned frame = (g_pet.mood == M_RUN ? phase : phase * 3 / 4) % 12;
    const uint8_t *pose = walk_rgb565a_start + frame * stride;
    tft_blend_image_rgb565_pose(pet_x, pet_y, width, height, pet_width, pet_height,
                              (const uint16_t *)(const void *)pose, pose + pixels * 2,
                              g_pet.faces_left);
    return;
  }
  tft_blend_image_rgb565_scaled(pet_x, pet_y, KANSHAN_IMAGE_WIDTH,
                                KANSHAN_IMAGE_HEIGHT, pet_width, pet_height,
                                KANSHAN_IMAGE_RGB565, KANSHAN_IMAGE_ALPHA);

  if (g_pet.blink || g_pet.mood == M_SLEEP) {
    uint16_t skin = TFT_RGB565(250, 250, 248);
    int eye_y = pet_y + 39 * pet_height / KANSHAN_IMAGE_HEIGHT;
    int left_eye_x = pet_x + 25 * pet_width / KANSHAN_IMAGE_WIDTH;
    int right_eye_x = pet_x + 78 * pet_width / KANSHAN_IMAGE_WIDTH;
    tft_fill_rect(left_eye_x, eye_y, 10, 6, skin);
    tft_fill_rect(right_eye_x, eye_y, 10, 6, skin);
    tft_hline(left_eye_x + 2, eye_y + 2, 6, TFT_RGB565(28, 29, 31));
    tft_hline(right_eye_x + 2, eye_y + 2, 6, TFT_RGB565(28, 29, 31));
  }
  if (g_pet.mood == M_HAPPY || g_pet.mood == M_EAT) {
    int cheek_y = pet_y + 65 * pet_height / KANSHAN_IMAGE_HEIGHT;
    tft_fill_disc(pet_x + 31 * pet_width / KANSHAN_IMAGE_WIDTH,
                  cheek_y, 4, TFT_RGB565(255, 170, 175));
    tft_fill_disc(pet_x + 81 * pet_width / KANSHAN_IMAGE_WIDTH,
                  cheek_y, 4, TFT_RGB565(255, 170, 175));
  }
  if (g_pet.mood == M_TALK || g_pet.mood == M_EAT) {
    int mouth_x = pet_x + 56 * pet_width / KANSHAN_IMAGE_WIDTH;
    int mouth_y = pet_y + 73 * pet_height / KANSHAN_IMAGE_HEIGHT +
                  (int)((now / 160) % 2);
    tft_fill_disc(mouth_x, mouth_y, 4, TFT_RGB565(48, 31, 35));
    tft_fill_disc(mouth_x, mouth_y - 1, 2, TFT_RGB565(231, 115, 126));
    if (g_pet.mood == M_EAT) {
      int bite = (int)((g_pet.mood_until - now) / 320);
      if (bite > 0 && bite <= 5)
        tft_fill_disc(mouth_x + bite, mouth_y + 1, (bite + 1) / 2,
                      TFT_RGB565(244, 151, 66));
    }
  }
  if (g_pet.mood == M_SLEEP)
    tft_text(pet_x + 90 * pet_width / KANSHAN_IMAGE_WIDTH,
             pet_y + 22 * pet_height / KANSHAN_IMAGE_HEIGHT,
             "Zz", TFT_RGB565(220, 235, 255));
  else if (g_pet.mood == M_ALERT)
    tft_text(pet_x + 91 * pet_width / KANSHAN_IMAGE_WIDTH,
             pet_y + 28 * pet_height / KANSHAN_IMAGE_HEIGHT,
             "!", TFT_RGB565(255, 190, 113));
  else if (g_pet.mood == M_HAPPY)
    tft_text(pet_x + 90 * pet_width / KANSHAN_IMAGE_WIDTH,
             pet_y + 25 * pet_height / KANSHAN_IMAGE_HEIGHT,
             "<3", TFT_RGB565(255, 150, 178));
}

static void pet_screen_position(int *x, int *y, int *width, int *height) {
  float range = TANK_X_MAX - TANK_X_MIN;
  float depth = (g_pet.y - TANK_Y_MIN) / (TANK_Y_MAX - TANK_Y_MIN);
  if (depth < 0.0f) depth = 0.0f;
  if (depth > 1.0f) depth = 1.0f;
  *height = g_screen_page == 0
      ? 105 + (int)(41.0f * depth)
      : 70 + (int)(30.0f * depth);
  *width = (int)((float)*height * KANSHAN_IMAGE_WIDTH /
                 KANSHAN_IMAGE_HEIGHT);
  float x_span = (float)(TFT_WIDTH - *width - 8);
  *x = 4 + (int)(((g_pet.x - TANK_X_MIN) / range) * x_span);
  int ground_y = g_screen_page == 0
      ? 228 + (int)(67.0f * depth)
      : 165 + (int)(67.0f * depth);
  *y = ground_y - *height;
}

static void render(uint32_t now) {
  if (!g_display_present) return;

  static int last_page = -1;
  static int last_scene = -1;
  static int last_pet_x, last_pet_y;
  static int last_pet_width, last_pet_height;
  static int last_hunger = -1, last_happiness = -1, last_bond = -1;
  static int last_remaining = -1;
  static int last_mood = -1;
  static int last_active_action = -2;
  static const char *last_mic_label;
  static int last_mouth_phase = -1;
  static int last_walk_phase = -1;
  static int last_timer_mode = -1;
  static bool last_blink;
  static bool last_alert;
  static bool pet_position_valid;
  int pet_x, pet_y, pet_width, pet_height;
  pet_screen_position(&pet_x, &pet_y, &pet_width, &pet_height);

  if (g_screen_dirty || last_page != g_screen_page ||
      last_scene != g_pet.scene) {
    if (g_screen_page == 0) {
      draw_home_screen();
      paint_world_region(pet_x - 2, pet_y - 2,
                         pet_width + 4, pet_height + 4);
      draw_pet(now, pet_x, pet_y, pet_width, pet_height);
    } else {
      draw_tools_screen(now);
      paint_world_region(pet_x - 2, pet_y - 2,
                         pet_width + 4, pet_height + 4);
      draw_pet(now, pet_x, pet_y, pet_width, pet_height);
    }
    tft_flush();
    g_screen_dirty = false;
    last_page = g_screen_page;
    last_scene = g_pet.scene;
    pet_position_valid = true;
    last_pet_x = pet_x;
    last_pet_y = pet_y;
    last_pet_width = pet_width;
    last_pet_height = pet_height;
    last_hunger = g_pet.hunger;
    last_happiness = g_pet.happiness;
    last_bond = g_pet.bond;
    last_remaining = (int)pet_remaining(&g_pet, now);
    last_alert = g_pet.alert_active;
    last_timer_mode = g_pet.timer_mode;
    last_mood = g_pet.mood;
    last_active_action = g_active_action;
    last_mic_label = g_mic_label;
    last_blink = g_pet.blink;
    last_walk_phase = (int)g_pet.walk_phase;
    last_mouth_phase = (int)((now / 160) % 2);
    return;
  }

  if (g_pet.hunger != last_hunger || g_pet.happiness != last_happiness ||
      g_pet.bond != last_bond) {
    draw_header();
    tft_flush_rect(0, 0, TFT_WIDTH, HEADER_HEIGHT);
    last_hunger = g_pet.hunger;
    last_happiness = g_pet.happiness;
    last_bond = g_pet.bond;
  }
  if (g_screen_page == 0 && (g_active_action != last_active_action || last_mic_label != g_mic_label)) {
    draw_action_buttons();
    tft_flush_rect(0, ACTION_TOP, TFT_WIDTH, WORLD_TOP - ACTION_TOP);
  }
  last_active_action = g_active_action;
  last_mic_label = g_mic_label;

  int remaining = (int)pet_remaining(&g_pet, now);
  bool timer_changed = remaining != last_remaining ||
                       g_pet.timer_mode != last_timer_mode;
  if (timer_changed || g_pet.alert_active != last_alert) {
    draw_pomodoro_badge();
    tft_flush_rect(72, 3, 60, 17);
  }
  if (g_screen_page == 1 &&
      (timer_changed || g_pet.alert_active != last_alert)) {
    draw_timer_status(now);
    tft_flush_rect(4, 283, 232, 21);
  }
  last_remaining = remaining;
  last_timer_mode = g_pet.timer_mode;
  last_alert = g_pet.alert_active;

  bool pet_changed = !pet_position_valid || pet_x != last_pet_x ||
      pet_y != last_pet_y || pet_width != last_pet_width ||
      pet_height != last_pet_height || g_pet.mood != last_mood ||
      g_pet.blink != last_blink ||
      ((g_pet.mood == M_WALK || g_pet.mood == M_RUN) &&
       (int)g_pet.walk_phase != last_walk_phase) ||
      ((g_pet.mood == M_TALK || g_pet.mood == M_EAT) &&
       (int)((now / 160) % 2) != last_mouth_phase);

  if (pet_changed) {
    int left = last_pet_x < pet_x ? last_pet_x : pet_x;
    int top = last_pet_y < pet_y ? last_pet_y : pet_y;
    int right = last_pet_x + last_pet_width > pet_x + pet_width
        ? last_pet_x + last_pet_width : pet_x + pet_width;
    int bottom = last_pet_y + last_pet_height > pet_y + pet_height
        ? last_pet_y + last_pet_height : pet_y + pet_height;
    left -= 2; top -= 2; right += 2; bottom += 2;
    paint_world_region(left, top, right - left, bottom - top);
    draw_pet(now, pet_x, pet_y, pet_width, pet_height);
    tft_flush_rect(left, top, right - left, bottom - top);
    pet_position_valid = true;
    last_pet_x = pet_x;
    last_pet_y = pet_y;
    last_pet_width = pet_width;
    last_pet_height = pet_height;
    last_mood = g_pet.mood;
    last_blink = g_pet.blink;
    last_mouth_phase = (int)((now / 160) % 2);
    last_walk_phase = (int)g_pet.walk_phase;
  }

  last_mood = g_pet.mood;
  last_blink = g_pet.blink;
  last_mouth_phase = (int)((now / 160) % 2);
}

/* ---------- HTTP API ---------- */
static void cors(httpd_req_t *req) {
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
}

static esp_err_t state_get(httpd_req_t *req) {
  xSemaphoreTake(g_lock, portMAX_DELAY);
  PetState s = g_pet;
  uint8_t page = g_screen_page;
  int8_t active_action = g_active_action;
  bool lamp_on = g_lamp_on;
  uint32_t voice_request = g_voice_request;
  uint32_t pat_request = g_pat_request;
  esp_ip4_addr_t sta_ip = g_sta_ip;
  bool dns_ok = g_sta_dns_ok;
  xSemaphoreGive(g_lock);
  uint32_t now = now_ms();
  char json[576];
  int n = snprintf(json, sizeof(json),
      "{\"x\":%.1f,\"y\":%.1f,\"targetX\":%.1f,\"targetY\":%.1f,"
      "\"mood\":%u,\"scene\":%u,\"page\":%u,\"hunger\":%u,"
      "\"happiness\":%u,\"bond\":%u,\"food\":%s,\"foodX\":%.1f,"
      "\"remaining\":%lu,\"alert\":%s,\"timerMode\":%u,"
      "\"activeAction\":%d,\"voiceRequest\":%lu,\"lampOn\":%s,\"oled\":false,\"tft\":%s,"
      "\"walkPhase\":%lu,\"facesLeft\":%s,\"patRequest\":%lu,"
      "\"ip\":\"192.168.4.1\",\"staConfigured\":%s,"
      "\"staIp\":\"" IPSTR "\",\"staDnsOk\":%s}",
      s.x, s.y, s.target_x, s.target_y, (unsigned)s.mood, (unsigned)s.scene,
      (unsigned)page,
      (unsigned)s.hunger, (unsigned)s.happiness, (unsigned)s.bond,
      s.food_active ? "true" : "false", s.food_x,
      (unsigned long)pet_remaining(&s, now),
      s.alert_active ? "true" : "false", (unsigned)s.timer_mode,
      (int)active_action, (unsigned long)voice_request, lamp_on ? "true" : "false",
      g_display_present ? "true" : "false",
      (unsigned long)s.walk_phase, s.faces_left ? "true" : "false",
      (unsigned long)pat_request,
      g_sta_configured ? "true" : "false",
      IP2STR(&sta_ip), dns_ok ? "true" : "false");
  cors(req);
  httpd_resp_set_type(req, "application/json; charset=utf-8");
  return httpd_resp_send(req, json, n);
}

static esp_err_t root_get(httpd_req_t *req) {
  cors(req);
  httpd_resp_set_type(req, "text/html; charset=utf-8");
  size_t len = (size_t)(web_page_html_end - web_page_html_start);
  return httpd_resp_send(req, (const char *)web_page_html_start, (ssize_t)len);
}

static esp_err_t caps_get(httpd_req_t *req) {
  cors(req);
  httpd_resp_set_type(req, "application/json");
  char caps[160];
  snprintf(caps, sizeof(caps), "{\"name\":\"LiuKanshan Buddy\",\"tft\":%s,"
      "\"audioReady\":%s,\"microphone\":false,\"voice\":\"tone\",\"version\":\"1.1-tft\"}",
      g_display_present ? "true" : "false", g_audio_ready ? "true" : "false");
  return httpd_resp_sendstr(req, caps);
}

enum { MIC_BLOCK = 128 };
static int32_t mic_stereo[MIC_BLOCK * 2];
static int16_t mic_mono[MIC_BLOCK];
static int mic_slot, mic_dc;

static esp_err_t mic_start(unsigned rate) {
  if (!g_mic_lock || xSemaphoreTake(g_mic_lock, 0) != pdTRUE) return ESP_ERR_INVALID_STATE;
  const i2s_config_t config = {
    .mode = I2S_MODE_MASTER | I2S_MODE_RX,
    .sample_rate = rate,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT,
    .channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .dma_buf_count = 8,
    .dma_buf_len = MIC_BLOCK,
  };
  const i2s_pin_config_t pins = {
    .mck_io_num = I2S_PIN_NO_CHANGE,
    .bck_io_num = 16, .ws_io_num = 15,
    .data_out_num = I2S_PIN_NO_CHANGE, .data_in_num = GPIO_NUM_17,
  };
  esp_err_t err = i2s_driver_install(I2S_NUM_1, &config, 0, NULL);
  if (err != ESP_OK) {
    xSemaphoreGive(g_mic_lock);
    return err;
  }
  err = i2s_set_pin(I2S_NUM_1, &pins);
  if (err == ESP_OK) err = gpio_pulldown_en(pins.data_in_num);
  // Let the clock settle, then identify the driven I2S slot by signal swing.
  size_t bytes = 0;
  int low[2] = {32767, 32767}, high[2] = {-32768, -32768};
  for (int i = 0; err == ESP_OK && i < 24; ++i) {
    err = i2s_read(I2S_NUM_1, mic_stereo, sizeof(mic_stereo), &bytes, pdMS_TO_TICKS(150));
    if (err != ESP_OK || bytes != sizeof(mic_stereo)) {
      err = ESP_FAIL;
      break;
    }
    if (i < 8) continue;
    for (int j = 0; j < MIC_BLOCK * 2; ++j) {
      int sample = mic_stereo[j] >> 16;
      int slot = j % 2;
      if (sample < low[slot]) low[slot] = sample;
      if (sample > high[slot]) high[slot] = sample;
    }
  }
  if (err != ESP_OK) {
    i2s_driver_uninstall(I2S_NUM_1);
    xSemaphoreGive(g_mic_lock);
    return err;
  }
  mic_slot = high[1] - low[1] > high[0] - low[0] ? 1 : 0;
  mic_dc = (high[mic_slot] + low[mic_slot]) / 2;
  ESP_LOGI(TAG, "MIC slot=%d, initial swings=%d/%d", mic_slot, high[0]-low[0], high[1]-low[1]);
  return ESP_OK;
}

static void mic_stop(void) {
  i2s_driver_uninstall(I2S_NUM_1);
  xSemaphoreGive(g_mic_lock);
}

static esp_err_t mic_read(void) {
  size_t bytes = 0;
  esp_err_t err = i2s_read(I2S_NUM_1, mic_stereo, sizeof(mic_stereo), &bytes, pdMS_TO_TICKS(150));
  if (err != ESP_OK || bytes != sizeof(mic_stereo)) return ESP_FAIL;
  for (int i = 0; i < MIC_BLOCK; ++i) {
    int sample = ((mic_stereo[i * 2 + mic_slot] >> 16) - mic_dc) * 4;
    if (sample > INT16_MAX) sample = INT16_MAX;
    if (sample < INT16_MIN) sample = INT16_MIN;
    mic_mono[i] = (int16_t)sample;
  }
  return ESP_OK;
}

static void mic_loopback_task(void *arg) {
  (void)arg;
  enum { BLOCKS = 3 * 22050 / MIC_BLOCK, COUNT = BLOCKS * MIC_BLOCK / 4 };
  uint8_t *clip = malloc(COUNT);
  bool ok = clip && mic_start(22050) == ESP_OK;
  int peak = 0;
  if (ok) {
    for (int i = 0; i < BLOCKS && ok; ++i) {
      ok = mic_read() == ESP_OK;
      for (int j = 0; ok && j < MIC_BLOCK; j += 4) {
        int sample = (mic_mono[j] + mic_mono[j+1] + mic_mono[j+2] + mic_mono[j+3]) / 4;
        if (abs(sample) > peak) peak = abs(sample);
        clip[(i * MIC_BLOCK + j) / 4] = (uint8_t)((sample >> 8) + 128);
      }
    }
    mic_stop();
  }
  if (ok) ok = audio_play_recording(clip, COUNT);
  else free(clip);
  xSemaphoreTake(g_lock, portMAX_DELAY);
  g_mic_recording = false;
  g_mic_label = !ok ? "MIC ERR" : peak < 256 ? "MIC LOW" : "MIC OK";
  xSemaphoreGive(g_lock);
  vTaskDelete(NULL);
}

/* Explicit hardware microphone test; not a recognizer. */
static esp_err_t mic_test_post(httpd_req_t *req) {
  if (req->content_len != 0)
    return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "expected empty body");
  char intent[16];
  if (httpd_req_get_hdr_value_str(req, "X-Buddy-Intent", intent, sizeof(intent)) != ESP_OK ||
      strcmp(intent, "mic-test") != 0)
    return httpd_resp_send_err(req, HTTPD_403_FORBIDDEN, "explicit recording request required");
  enum { RATE = 16000, FRAMES = RATE * 8 };
  esp_err_t err = mic_start(RATE);
  if (err == ESP_ERR_INVALID_STATE) {
    httpd_resp_set_status(req, "503 Service Unavailable");
    return httpd_resp_sendstr(req, "microphone busy");
  }
  if (err != ESP_OK)
    return httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "microphone read failed");
  // RIFF/WAVE, PCM mono, 16 kHz, 16 bits. ESP32-S3 is little-endian.
  const uint32_t wav[] = {
    0x46464952, 36 + FRAMES * 2, 0x45564157, 0x20746d66, 16,
    0x00010001, RATE, RATE * 2, 0x00100002, 0x61746164, FRAMES * 2
  };
  httpd_resp_set_type(req, "audio/wav");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  err = httpd_resp_send_chunk(req, (const char *)wav, sizeof(wav));
  for (int remaining = FRAMES; err == ESP_OK && remaining > 0; remaining -= MIC_BLOCK) {
    err = mic_read();
    if (err == ESP_OK) err = httpd_resp_send_chunk(req, (const char *)mic_mono, sizeof(mic_mono));
  }
  mic_stop();
  return err == ESP_OK ? httpd_resp_send_chunk(req, NULL, 0) : err;
}

static bool query_get(const char *query, const char *key, char *out, size_t out_len) {
  const char *p = query;
  while (p && *p) {
    const char *amp = strchr(p, '&');
    size_t len = amp ? (size_t)(amp - p) : strlen(p);
    char pair[96];
    if (len >= sizeof(pair)) { p = amp ? amp + 1 : NULL; continue; }
    memcpy(pair, p, len);
    pair[len] = '\0';
    char *eq = strchr(pair, '=');
    if (eq) {
      *eq = '\0';
      if (strcmp(pair, key) == 0) {
        strncpy(out, eq + 1, out_len - 1);
        out[out_len - 1] = '\0';
        return true;
      }
    }
    p = amp ? amp + 1 : NULL;
  }
  return false;
}

static esp_err_t control_handler(httpd_req_t *req) {
  char query[192] = {0};
  size_t qlen = httpd_req_get_url_query_len(req);
  if (qlen == 0 || qlen >= sizeof(query))
    return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "bad query");
  httpd_req_get_url_query_str(req, query, sizeof(query));

  char val[32];
  uint32_t now = now_ms();
  xSemaphoreTake(g_lock, portMAX_DELAY);
  if (query_get(query, "action", val, sizeof(val))) {
    if (!strcmp(val, "soundcheck")) {
      if (!g_audio_ready) {
        xSemaphoreGive(g_lock);
        cors(req);
        httpd_resp_set_status(req, "503 Service Unavailable");
        return httpd_resp_sendstr(req, "I2S audio unavailable");
      }
      audio_play(AUDIO_SCENE);
    } else if (!strcmp(val, "feed")) {
      g_active_action = 0;
      pet_feed(&g_pet, now);
      audio_play(AUDIO_FEED);
      rgb_led_set(255, 80, 0);
    } else if (!strcmp(val, "pat") || !strcmp(val, "pet") || !strcmp(val, "sync-pat")) {
      if (strcmp(val, "sync-pat") != 0) ++g_pat_request;
      g_active_action = 1;
      pet_pat(&g_pet, now);
      audio_play(AUDIO_PAT);
      rgb_led_set(255, 24, 72);
    } else if (!strcmp(val, "talk")) {
      g_active_action = 2;
      pet_talk(&g_pet, now);
      audio_play(AUDIO_LISTEN);
      rgb_led_set(0, 120, 255);
    } else if (!strcmp(val, "rest")) {
      g_active_action = 4;
      pet_rest(&g_pet, now);
      rgb_led_set(96, 0, 255);
    } else if (!strcmp(val, "run")) {
      g_active_action = 3;
      pet_run(&g_pet, now);
      audio_play(AUDIO_RUN);
      rgb_led_set(255, 160, 24);
    } else if (!strcmp(val, "clear")) {
      g_active_action = -1;
      g_pet.alert_active = false; g_pet.timer_active = false; g_pet.mood = M_IDLE;
      g_pet.timer_mode = 0;
      rgb_led_set(0, 0, 0);
    }
  } else if (query_get(query, "lamp", val, sizeof(val))) {
    if (!strcmp(val, "on") || !strcmp(val, "off")) {
      bool on = !strcmp(val, "on");
      if (g_lamp_on != on || g_screen_page != 0) g_screen_dirty = true;
      g_lamp_on = on;
      g_screen_page = 0;
      if (g_active_action == 5) g_active_action = -1;
    }
  } else if (query_get(query, "page", val, sizeof(val))) {
    if (!strcmp(val, "0") || !strcmp(val, "1")) {
      g_screen_page = (uint8_t)(val[0] - '0');
      if (g_screen_page == 1) g_active_action = 5;
      g_screen_dirty = true;
    }
  } else if (query_get(query, "scene", val, sizeof(val))) {
    uint8_t idx = 0;
    if (val[0] >= '0' && val[0] <= '3' && val[1] == '\0') idx = (uint8_t)(val[0] - '0');
    else while (idx < 4 && strcmp(val, SCENE_NAME[idx])) ++idx;
    if (idx < 4) {
      bool changed = g_pet.scene != idx;
      if (changed) {
        g_screen_page = 1;
        g_screen_dirty = true;
      }
      pet_set_scene(&g_pet, idx, now);
      if (changed) audio_play(AUDIO_SCENE);
      rgb_led_set(SCENE_LED_COLORS[idx][0], SCENE_LED_COLORS[idx][1],
                  SCENE_LED_COLORS[idx][2]);
    }
  } else if (query_get(query, "seconds", val, sizeof(val))) {
    uint32_t sec = 0;
    bool ok = val[0] != '\0' && strlen(val) <= 4;
    for (const char *c = val; ok && *c; ++c) {
      if (*c < '0' || *c > '9') { ok = false; break; }
      sec = sec * 10 + (uint32_t)(*c - '0');
    }
    if (ok && sec <= 3600) pet_set_timer(&g_pet, sec, now);
  } else if (query_get(query, "pomodoro", val, sizeof(val))) {
    if (!strcmp(val, "focus")) pet_set_pomodoro(&g_pet, false, now);
    else if (!strcmp(val, "break")) pet_set_pomodoro(&g_pet, true, now);
    else if (!strcmp(val, "stop")) pet_set_timer(&g_pet, 0, now);
  } else if (query_get(query, "x", val, sizeof(val)) ||
             query_get(query, "move", val, sizeof(val))) {
    uint32_t percent = 0;
    bool ok = val[0] != '\0' && strlen(val) <= 3;
    for (const char *c = val; ok && *c; ++c) {
      if (*c < '0' || *c > '9') { ok = false; break; }
      percent = percent * 10 + (uint32_t)(*c - '0');
    }
    if (ok && percent <= 100) {
      wake(&g_pet, now);
      g_pet.food_active = false;
      g_pet.last_wander = now;
      g_pet.target_x = TANK_X_MIN +
          (TANK_X_MAX - TANK_X_MIN) * (float)percent / 100.0f;
      set_mood(&g_pet, M_WALK, now, 10000);
      if (query_get(query, "y", val, sizeof(val))) {
        uint32_t depth = 0;
        bool depth_ok = val[0] != '\0' && strlen(val) <= 3;
        for (const char *c = val; depth_ok && *c; ++c) {
          if (*c < '0' || *c > '9') { depth_ok = false; break; }
          depth = depth * 10 + (uint32_t)(*c - '0');
        }
        if (depth_ok && depth <= 100)
          g_pet.target_y = TANK_Y_MIN +
              (TANK_Y_MAX - TANK_Y_MIN) * (float)depth / 100.0f;
      }
    }
  } else if (query_get(query, "y", val, sizeof(val))) {
    uint32_t percent = 0;
    bool ok = val[0] != '\0' && strlen(val) <= 3;
    for (const char *c = val; ok && *c; ++c) {
      if (*c < '0' || *c > '9') { ok = false; break; }
      percent = percent * 10 + (uint32_t)(*c - '0');
    }
    if (ok && percent <= 100) {
      wake(&g_pet, now);
      g_pet.target_y = TANK_Y_MIN +
          (TANK_Y_MAX - TANK_Y_MIN) * (float)percent / 100.0f;
      set_mood(&g_pet, M_WALK, now, 10000);
    }
  }
  xSemaphoreGive(g_lock);

  return state_get(req);
}

static esp_err_t wifi_config_post(httpd_req_t *req) {
  struct sockaddr_in local = {0};
  socklen_t local_len = sizeof(local);
  char intent[16];
  if (getsockname(httpd_req_to_sockfd(req), (struct sockaddr *)&local, &local_len) != 0 ||
      local.sin_family != AF_INET || local.sin_addr.s_addr != inet_addr("192.168.4.1") ||
      httpd_req_get_hdr_value_str(req, "X-Buddy-Intent", intent, sizeof(intent)) != ESP_OK ||
      strcmp(intent, "wifi-config") != 0)
    return httpd_resp_send_err(req, HTTPD_403_FORBIDDEN, "use the device hotspot");

  // Body: one SSID length byte, then SSID bytes followed by password bytes.
  unsigned char body[1 + 32 + 63];
  if (req->content_len < 2 || req->content_len > sizeof(body))
    return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "invalid Wi-Fi settings");
  size_t received = 0;
  while (received < req->content_len) {
    int count = httpd_req_recv(req, (char *)body + received, req->content_len - received);
    if (count <= 0) return ESP_FAIL;
    received += count;
  }
  size_t ssid_len = body[0];
  if (ssid_len == 0 || ssid_len > 32 || received <= ssid_len ||
      memchr(body + 1, 0, received - 1))
    return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "invalid SSID");
  size_t password_len = received - 1 - ssid_len;
  if (password_len && (password_len < 8 || password_len > 63))
    return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "invalid Wi-Fi password length");

  wifi_config_t sta = {0};
  memcpy(sta.sta.ssid, body + 1, ssid_len);
  memcpy(sta.sta.password, body + 1 + ssid_len, password_len);
  nvs_handle_t handle;
  esp_err_t err = nvs_open("buddy_wifi", NVS_READWRITE, &handle);
  if (err == ESP_OK) {
    err = nvs_set_blob(handle, "station", &sta.sta, sizeof(sta.sta));
    if (err == ESP_OK) err = nvs_commit(handle);
    nvs_close(handle);
  }
  if (err != ESP_OK)
    return httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "cannot save Wi-Fi settings");
  esp_timer_stop(g_wifi_retry);
  esp_wifi_disconnect();
  err = esp_wifi_set_config(WIFI_IF_STA, &sta);
  if (err != ESP_OK)
    return httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "saved; restart device to retry");
  g_sta_configured = true;
  esp_timer_start_once(g_wifi_retry, 1000000);
  return httpd_resp_sendstr(req, "saved");
}

static esp_err_t wifi_scan_get(httpd_req_t *req) {
  wifi_scan_config_t scan = {.show_hidden = false};
  if (esp_wifi_scan_start(&scan, true) != ESP_OK) {
    httpd_resp_set_status(req, "503 Service Unavailable");
    return httpd_resp_sendstr(req, "Wi-Fi scan busy");
  }
  static wifi_ap_record_t records[20];
  uint16_t count = sizeof(records) / sizeof(records[0]);
  if (esp_wifi_scan_get_ap_records(&count, records) != ESP_OK) {
    esp_wifi_clear_ap_list();
    return httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "Wi-Fi scan failed");
  }
  httpd_resp_set_type(req, "application/json");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  esp_err_t err = httpd_resp_sendstr_chunk(req, "[");
  for (unsigned i = 0; i < count && err == ESP_OK; ++i) {
    char ssid_hex[65] = {0};
    for (unsigned j = 0; j < 32 && records[i].ssid[j]; ++j)
      snprintf(ssid_hex + j * 2, 3, "%02x", records[i].ssid[j]);
    char item[112];
    snprintf(item, sizeof(item), "%s{\"ssid\":\"%s\",\"rssi\":%d,\"open\":%s}",
             i ? "," : "", ssid_hex, records[i].rssi,
             records[i].authmode == WIFI_AUTH_OPEN ? "true" : "false");
    err = httpd_resp_sendstr_chunk(req, item);
  }
  if (err == ESP_OK) err = httpd_resp_sendstr_chunk(req, "]");
  return err == ESP_OK ? httpd_resp_sendstr_chunk(req, NULL) : err;
}

static esp_err_t walk_frames_get(httpd_req_t *req) {
  httpd_resp_set_type(req, "application/octet-stream");
  return httpd_resp_send(req, (const char *)walk_rgb565a_start,
                         walk_rgb565a_end - walk_rgb565a_start);
}

static esp_err_t pair_post(httpd_req_t *req) {
  char code[7], expected[7];
  if (httpd_req_get_hdr_value_str(req, "X-Kanshan-Pair-Code", code, sizeof(code)) != ESP_OK ||
      strlen(code) != 6 || strspn(code, "0123456789") != 6)
    return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "invalid code");

  xSemaphoreTake(g_lock, portMAX_DELAY);
  bool accepted = false;
  if (g_pair_until && !reached(now_ms(), g_pair_until) && g_pair_attempts < 5) {
    ++g_pair_attempts;
    snprintf(expected, sizeof(expected), "%06u", g_pair_code);
    accepted = strcmp(code, expected) == 0;
    if (accepted || g_pair_attempts == 5) {
      g_pair_until = 0;
      if (g_screen_page == 1) g_screen_dirty = true;
    }
  }
  xSemaphoreGive(g_lock);
  if (!accepted) {
    httpd_resp_set_status(req, "403 Forbidden");
    return httpd_resp_sendstr(req, "incorrect or expired code");
  }
  return httpd_resp_sendstr(req, "paired");
}

static esp_err_t room_image_get(httpd_req_t *req) {
  httpd_resp_set_type(req, "image/jpeg");
  return httpd_resp_send(req, (const char *)room_jpg_start, room_jpg_end - room_jpg_start);
}

static httpd_handle_t start_http(void) {
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  config.server_port = 80;
  config.max_uri_handlers = 12;
  httpd_handle_t server = NULL;
  if (httpd_start(&server, &config) != ESP_OK) {
    ESP_LOGE(TAG, "Failed to start HTTP server");
    return NULL;
  }
  httpd_uri_t uri_root = {.uri = "/",            .method = HTTP_GET,  .handler = root_get};
  httpd_uri_t uri_state = {.uri = "/api/state",  .method = HTTP_GET,  .handler = state_get};
  httpd_uri_t uri_caps  = {.uri = "/api/caps",   .method = HTTP_GET,  .handler = caps_get};
  httpd_uri_t uri_ctrl  = {.uri = "/api/control",.method = HTTP_ANY,  .handler = control_handler};
  httpd_uri_t uri_mic = {.uri = "/api/mic-test", .method = HTTP_POST, .handler = mic_test_post};
  httpd_uri_t uri_wifi = {.uri = "/api/wifi", .method = HTTP_POST, .handler = wifi_config_post};
  httpd_uri_t uri_scan = {.uri = "/api/wifi/scan", .method = HTTP_GET, .handler = wifi_scan_get};
  httpd_uri_t uri_walk = {.uri = "/walk.rgb565a", .method = HTTP_GET, .handler = walk_frames_get};
  httpd_uri_t uri_room = {.uri = "/room.jpg", .method = HTTP_GET, .handler = room_image_get};
  httpd_uri_t uri_pair = {.uri = "/api/pair", .method = HTTP_POST, .handler = pair_post};
  esp_err_t err = httpd_register_uri_handler(server, &uri_root);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_pair);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_state);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_caps);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_ctrl);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_mic);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_wifi);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_scan);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_walk);
  if (err == ESP_OK) err = httpd_register_uri_handler(server, &uri_room);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "Failed to register HTTP handlers: %s", esp_err_to_name(err));
    httpd_stop(server);
    return NULL;
  }
  return server;
}

/* ---------- Wi-Fi ---------- */
static void wifi_connect(void *arg) {
  (void)arg;
  wifi_config_t sta;
  if (esp_wifi_get_config(WIFI_IF_STA, &sta) != ESP_OK || !sta.sta.ssid[0]) return;
  esp_err_t err = esp_wifi_connect();
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "STA connect: %s", esp_err_to_name(err));
    esp_timer_start_once(g_wifi_retry, 5000000);
  }
}

static void wifi_dns_task(void *arg) {
  (void)arg;
  for (;;) {
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(30000));
    xSemaphoreTake(g_lock, portMAX_DELAY);
    bool connected = g_sta_ip.addr != 0;
    uint32_t generation = g_sta_generation;
    xSemaphoreGive(g_lock);
    if (!connected) continue;

    const struct addrinfo hints = {.ai_family = AF_INET, .ai_socktype = SOCK_STREAM};
    struct addrinfo *result = NULL;
    bool resolved = getaddrinfo("zh.wikipedia.org", NULL, &hints, &result) == 0;
    if (result) freeaddrinfo(result);
    xSemaphoreTake(g_lock, portMAX_DELAY);
    if (generation == g_sta_generation) g_sta_dns_ok = resolved;
    xSemaphoreGive(g_lock);
  }
}

static void wifi_event(void *arg, esp_event_base_t base, int32_t id, void *data) {
  (void)arg;
  if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
    wifi_connect(NULL);
  } else if ((base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) ||
             (base == IP_EVENT && id == IP_EVENT_STA_LOST_IP)) {
    xSemaphoreTake(g_lock, portMAX_DELAY);
    g_sta_ip.addr = 0;
    g_screen_dirty = true;
    g_sta_dns_ok = false;
    ++g_sta_generation;
    xSemaphoreGive(g_lock);
    if (base == WIFI_EVENT) {
      esp_timer_stop(g_wifi_retry);
      esp_timer_start_once(g_wifi_retry, 5000000);
    }
  } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
    const ip_event_got_ip_t *event = data;
    if (event->esp_netif != g_sta_netif) return;
    esp_timer_stop(g_wifi_retry);
    xSemaphoreTake(g_lock, portMAX_DELAY);
    g_sta_ip = event->ip_info.ip;
    g_screen_dirty = true;
    g_sta_dns_ok = false;
    ++g_sta_generation;
    xSemaphoreGive(g_lock);
    ESP_LOGI(TAG, "STA: http://" IPSTR "/", IP2STR(&event->ip_info.ip));
    if (g_dns_task) xTaskNotifyGive(g_dns_task);
  }
}

static void wifi_start(void) {
  ESP_ERROR_CHECK(esp_netif_init());
  ESP_ERROR_CHECK(esp_event_loop_create_default());
  esp_netif_create_default_wifi_ap();

  wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
  ESP_ERROR_CHECK(esp_wifi_init(&cfg));
  ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));

  wifi_config_t ap = {0};
  snprintf((char *)ap.ap.ssid, sizeof(ap.ap.ssid), "%s", CONFIG_BUDDY_AP_SSID);
  snprintf((char *)ap.ap.password, sizeof(ap.ap.password), "%s", CONFIG_BUDDY_AP_PASSWORD);
  ap.ap.ssid_len = strlen((char *)ap.ap.ssid);
  ap.ap.channel = 1;
  ap.ap.authmode = strlen(CONFIG_BUDDY_AP_PASSWORD) >= 8 ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;
  ap.ap.max_connection = 4;
  ap.ap.beacon_interval = 100;

  {
    g_sta_netif = esp_netif_create_default_wifi_sta();
    const esp_timer_create_args_t retry = {.callback = wifi_connect, .name = "wifi_retry"};
    ESP_ERROR_CHECK(esp_timer_create(&retry, &g_wifi_retry));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, wifi_event, NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, ESP_EVENT_ANY_ID, wifi_event, NULL));
    if (xTaskCreate(wifi_dns_task, "wifi_dns", 3072, NULL, 3, &g_dns_task) != pdPASS)
      ESP_LOGW(TAG, "DNS probe task unavailable");
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_APSTA));
    wifi_config_t sta = {0};
    nvs_handle_t handle;
    esp_err_t saved = nvs_open("buddy_wifi", NVS_READONLY, &handle);
    if (saved == ESP_OK) {
      size_t size = sizeof(sta.sta);
      saved = nvs_get_blob(handle, "station", &sta.sta, &size);
      nvs_close(handle);
      if (size != sizeof(sta.sta)) saved = ESP_FAIL;
    }
    if (saved != ESP_OK) {
      memset(&sta, 0, sizeof(sta));
      snprintf((char *)sta.sta.ssid, sizeof(sta.sta.ssid), "%s", CONFIG_BUDDY_STA_SSID);
      snprintf((char *)sta.sta.password, sizeof(sta.sta.password), "%s", CONFIG_BUDDY_STA_PASSWORD);
    }
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &sta));
    g_sta_configured = sta.sta.ssid[0] != 0;
  }
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &ap));
  ESP_ERROR_CHECK(esp_wifi_start());
  ESP_LOGI(TAG, "AP: %s  http://192.168.4.1/", CONFIG_BUDDY_AP_SSID);
}

/* ---------- 宠物任务 ---------- */
static void buddy_task(void *arg) {
  (void)arg;
  uint8_t prev_hunger = g_pet.hunger;
  bool prev_alert = g_pet.alert_active;
  TickType_t next_frame = xTaskGetTickCount();
  while (1) {
    uint32_t now = now_ms();
    xSemaphoreTake(g_lock, portMAX_DELAY);
    if (g_pair_until && reached(now, g_pair_until)) {
      g_pair_until = 0;
      if (g_screen_page == 1) g_screen_dirty = true;
    }
    pet_tick(&g_pet, now);
    if (g_pet.hunger > prev_hunger) audio_play(AUDIO_EAT);
    if (g_pet.alert_active && !prev_alert) audio_play(AUDIO_ALERT);
    prev_hunger = g_pet.hunger;
    prev_alert = g_pet.alert_active;
    render(now);
    if (!g_save_pending &&
        (g_pet.scene != g_saved_scene || g_pet.hunger != g_saved_hunger ||
         g_pet.happiness != g_saved_happiness || g_pet.bond != g_saved_bond)) {
      g_save_pending = true;
      g_save_after = now + 1500;
    }
    if (g_save_pending && reached(now, g_save_after)) {
      if (storage_save()) g_save_pending = false;
      else g_save_after = now + 5000;
    }
    xSemaphoreGive(g_lock);
    // Do not burst out catch-up frames after a long SPI transfer or NVS write.
    const TickType_t frame_period = pdMS_TO_TICKS(FRAME_INTERVAL_MS);
    TickType_t finished = xTaskGetTickCount();
    if (finished - next_frame >= frame_period) next_frame = finished;
    xTaskDelayUntil(&next_frame, frame_period);
  }
}

static void handle_tap(const TouchPoint *point, bool held) {
  uint32_t now = now_ms();
  xSemaphoreTake(g_lock, portMAX_DELAY);
  if (g_screen_page == 0) {
    bool action_row = point->y >= ACTION_TOP &&
        point->y < ACTION_TOP + 2 * ACTION_HEIGHT + ACTION_ROW_GAP;
    if (action_row) {
      int row = (point->y - ACTION_TOP) /
          (ACTION_HEIGHT + ACTION_ROW_GAP);
      int col = (point->x - ACTION_LEFT) /
          (ACTION_WIDTH + ACTION_COLUMN_GAP);
      if (col >= ACTION_COLUMNS) col = ACTION_COLUMNS - 1;
      g_active_action = (int8_t)(row * ACTION_COLUMNS + col);
      switch (row * ACTION_COLUMNS + col) {
        case 0:
          pet_feed(&g_pet, now); audio_play(AUDIO_FEED);
          rgb_led_set(255, 80, 0);
          break;
        case 1:
          ++g_pat_request;
          pet_pat(&g_pet, now); audio_play(AUDIO_PAT);
          rgb_led_set(255, 24, 72);
          break;
        case 2:
          if (g_mic_recording) break;
          if (held) {
            g_mic_recording = xTaskCreate(mic_loopback_task, "mic_test", 3072, NULL, 4, NULL) == pdPASS;
            g_mic_label = g_mic_recording ? "REC 3S" : "MIC ERR";
            break;
          }
          g_mic_label = "VOICE";
          ++g_voice_request;
          pet_talk(&g_pet, now);
          audio_play(AUDIO_LISTEN);
          rgb_led_set(0, 120, 255);
          break;
        case 3:
          pet_run(&g_pet, now);
          audio_play(AUDIO_RUN);
          rgb_led_set(255, 160, 24);
          break;
        case 4:
          pet_rest(&g_pet, now);
          rgb_led_set(96, 0, 255);
          break;
        default:
          g_screen_page = 1;
          g_screen_dirty = true;
          break;
      }
    } else if (point->y >= WORLD_TOP && point->y < WORLD_BOTTOM) {
      float position = (float)point->x / (float)(TFT_WIDTH - 1);
      g_pet.target_x = TANK_X_MIN +
          (TANK_X_MAX - TANK_X_MIN) * position;
      float depth = (float)(point->y - WORLD_TOP) /
                    (float)(WORLD_BOTTOM - WORLD_TOP);
      if (depth < 0.0f) depth = 0.0f;
      if (depth > 1.0f) depth = 1.0f;
      g_pet.target_y = TANK_Y_MIN +
          (TANK_Y_MAX - TANK_Y_MIN) * depth;
      wake(&g_pet, now);
      set_mood(&g_pet, M_WALK, now, 10000);
    }
  } else if (point->y >= OUTDOOR_BOTTOM && point->y < 250 && point->x >= 122 && point->x < 236) {
    if (g_pair_until && !reached(now, g_pair_until)) {
      g_pair_until = 0;
    } else {
      g_pair_code = 100000U + esp_random() % 900000U;
      g_pair_attempts = 0;
      g_pair_until = now + 120000U;
    }
    g_screen_dirty = true;
  } else if (point->y >= 46 && point->y < 73) {
    int scene_x = point->x - 4;
    if (scene_x >= 0) {
      uint8_t scene = (uint8_t)(scene_x / 58);
      if (scene < 4) {
        bool changed = g_pet.scene != scene;
        pet_set_scene(&g_pet, scene, now);
        if (changed) audio_play(AUDIO_SCENE);
        rgb_led_set(SCENE_LED_COLORS[scene][0],
                    SCENE_LED_COLORS[scene][1],
                    SCENE_LED_COLORS[scene][2]);
      }
    }
  } else if (point->y >= OUTDOOR_TOP && point->y < OUTDOOR_BOTTOM) {
    float position = (float)point->x / (float)(TFT_WIDTH - 1);
    g_pet.target_x = TANK_X_MIN +
        (TANK_X_MAX - TANK_X_MIN) * position;
    float depth = (float)(point->y - OUTDOOR_TOP) /
                  (float)(OUTDOOR_BOTTOM - OUTDOOR_TOP);
    if (depth < 0.0f) depth = 0.0f;
    if (depth > 1.0f) depth = 1.0f;
    g_pet.target_y = TANK_Y_MIN +
        (TANK_Y_MAX - TANK_Y_MIN) * depth;
    wake(&g_pet, now);
    set_mood(&g_pet, M_WALK, now, 10000);
  } else if (point->y >= 252 && point->y < 279) {
    if (g_pair_until) { g_pair_until = 0; g_screen_dirty = true; }
    int timer_x = point->x - 4;
    if (timer_x >= 0) {
      uint8_t timer = (uint8_t)(timer_x / 58);
      if (timer == 0) pet_set_pomodoro(&g_pet, false, now);
      else if (timer == 1) pet_set_pomodoro(&g_pet, true, now);
      else if (timer == 2) pet_set_timer(&g_pet, 600, now);
      else if (timer == 3) pet_set_timer(&g_pet, 0, now);
    }
  } else if (point->y >= 284 && point->y < 307) {
    if (g_pet.timer_active) {
      g_pet.timer_active = false;
      g_pet.timer_mode = 0;
      g_pet.alert_active = false;
    } else {
      g_screen_page = 0;
      g_screen_dirty = true;
    }
  }
  xSemaphoreGive(g_lock);
}

static void touch_task(void *arg) {
  (void)arg;
  bool logged_first_touch = false;
  bool was_pressed = false;
  uint32_t pressed_at = 0;
  TouchPoint start = {0};
  TouchPoint last = {0};
  while (1) {
    TouchPoint point;
    if (touch_read(&point)) {
      if (point.pressed) {
        if (!logged_first_touch) {
          ESP_LOGI(TAG, "First touch detected at x=%u y=%u",
                   (unsigned)point.x, (unsigned)point.y);
          logged_first_touch = true;
        }
        if (!was_pressed) {
          start = point;
          pressed_at = now_ms();
        }
        last = point;
        was_pressed = true;
      } else if (was_pressed) {
        int dx = (int)last.x - (int)start.x;
        int dy = (int)last.y - (int)start.y;
        if (abs(dx) >= 40 && abs(dx) > abs(dy)) {
          ESP_LOGI(TAG, "Touch swipe dx=%d dy=%d", dx, dy);
          xSemaphoreTake(g_lock, portMAX_DELAY);
          g_screen_page ^= 1U;
          g_screen_dirty = true;
          xSemaphoreGive(g_lock);
        } else if (abs(dx) < 24 && abs(dy) < 24) {
          ESP_LOGI(TAG, "Touch tap at x=%u y=%u",
                   (unsigned)start.x, (unsigned)start.y);
          handle_tap(&start, now_ms() - pressed_at >= 650);
        }
        was_pressed = false;
      }
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

void app_main(void) {
  g_lock = xSemaphoreCreateMutex();
  g_mic_lock = xSemaphoreCreateMutex();
  if (!g_lock) {
    ESP_LOGE(TAG, "Failed to create pet state mutex");
    return;
  }

  esp_err_t err = nvs_flash_init();
  if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
    ESP_ERROR_CHECK(nvs_flash_erase());
    err = nvs_flash_init();
  }
  ESP_ERROR_CHECK(err);

  pet_init(&g_pet, now_ms());
  storage_load();
  storage_mark_saved();

  g_display_present = tft_init(CONFIG_BUDDY_TFT_MOSI, CONFIG_BUDDY_TFT_SCLK,
                               CONFIG_BUDDY_TFT_CS, CONFIG_BUDDY_TFT_DC,
                               CONFIG_BUDDY_TFT_RST, CONFIG_BUDDY_TFT_BLK_GPIO);
  if (!g_display_present) ESP_LOGW(TAG, "TFT not detected; Wi-Fi control still works.");
  if (!rgb_led_init()) ESP_LOGW(TAG, "RGB LED unavailable; touch actions still work.");
  bool touch_present = touch_init(CONFIG_BUDDY_TOUCH_SDA, CONFIG_BUDDY_TOUCH_SCL,
                                  CONFIG_BUDDY_TOUCH_RST_GPIO,
                                  CONFIG_BUDDY_TOUCH_INT_GPIO);
  if (!touch_present) ESP_LOGW(TAG, "Touch input unavailable; use web controls.");
  g_audio_ready = audio_init();
  if (!g_audio_ready) ESP_LOGI(TAG, "Audio disabled or unavailable; continuing without sound.");
  else audio_play(AUDIO_INTRO);



  
  wifi_start();
  start_http();
  if (xTaskCreate(buddy_task, "buddy", 4096, NULL, 5, NULL) != pdPASS) {
    ESP_LOGE(TAG, "Failed to create pet task");
    return;
  }
  if (touch_present &&
      xTaskCreate(touch_task, "touch", 3072, NULL, 6, NULL) != pdPASS) {
    ESP_LOGE(TAG, "Failed to create touch task");
  }
  ESP_LOGI(TAG, "BuddyPet ready (ESP-IDF).");
}
