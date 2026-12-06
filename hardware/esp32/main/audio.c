/*
 * 不掉线伙伴 · 扬声器提示音
 * 使用 I2S0 驱动 MAX98357A，片内生成短提示音，无需音频文件。
 */
#include "audio.h"
#include "sdkconfig.h"
#include <stdlib.h>

#if CONFIG_BUDDY_AUDIO_ENABLE

#include <math.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "driver/i2s.h"
#include "driver/gpio.h"
#include "esp_err.h"
#include "esp_log.h"

#define AUDIO_SR       22050
#define AUDIO_I2S      I2S_NUM_0
#define AUDIO_CHUNK    128
#define AUDIO_DMA_BUFFERS 4
#define SINE_LEN       64

static const char *TAG = "BuddyAudio";
static QueueHandle_t s_queue;
typedef struct {
  AudioEvent event;
  uint8_t *samples;
  size_t count;
} AudioJob;
static int16_t s_sine[SINE_LEN];
extern const uint8_t intro_pcm_start[] asm("_binary_intro_pcm_start");
extern const uint8_t intro_pcm_end[] asm("_binary_intro_pcm_end");
extern const uint8_t listen_pcm_start[] asm("_binary_listen_pcm_start");
extern const uint8_t listen_pcm_end[] asm("_binary_listen_pcm_end");

// Unsigned 8-bit mono sampled at 22050 / 4 Hz; interpolate to I2S stereo.
static void play_voice(const uint8_t *sample, const uint8_t *end)
{
  int16_t stereo[AUDIO_CHUNK * 2];
  size_t frames = 0;
  for (; sample < end; ++sample) {
    int current = ((int)*sample - 128) * 192;
    int next = sample + 1 < end ? ((int)sample[1] - 128) * 192 : 0;
    for (int step = 0; step < 4; ++step) {
      int16_t value = (int16_t)(current + (next - current) * step / 4);
      stereo[frames * 2] = value;
      stereo[frames * 2 + 1] = value;
      ++frames;
      if (frames == AUDIO_CHUNK || (sample + 1 == end && step == 3)) {
        size_t written;
        size_t bytes = frames * 2 * sizeof(int16_t);
        if (i2s_write(AUDIO_I2S, stereo, bytes, &written, pdMS_TO_TICKS(150)) != ESP_OK ||
            written != bytes) return;
        frames = 0;
      }
    }
  }
}

typedef struct { uint16_t freq; uint16_t ms; } Tone;

static const Tone SEQ_FEED[]  = {{523, 70}, {784, 90}};
static const Tone SEQ_EAT[]   = {{659, 80}, {880, 110}, {0, 40}, {1046, 130}};
static const Tone SEQ_PAT[]   = {{880, 60}, {1175, 90}};
static const Tone SEQ_TALK[]  = {{523, 90}, {659, 90}};
static const Tone SEQ_ALERT[] = {{880, 100}, {0, 80}, {880, 100}, {0, 80}, {1175, 220}};
static const Tone SEQ_SCENE[] = {{784, 65}, {988, 65}, {1175, 100}};
static const Tone SEQ_RUN[]   = {{784, 55}, {1046, 55}, {1318, 80}};

static inline uint32_t audio_min_u32(uint32_t a, uint32_t b) { return a < b ? a : b; }

static void play_seq(const Tone *seq, size_t n)
{
  static int16_t buf[AUDIO_CHUNK * 2];
  const uint32_t fade = AUDIO_SR * 8 / 1000;

  for (size_t i = 0; i < n; ++i) {
    uint32_t total = (uint32_t)seq[i].ms * AUDIO_SR / 1000;
    uint32_t phase = 0;
    for (uint32_t s = 0; s < total; s += AUDIO_CHUNK) {
      uint32_t count = audio_min_u32(AUDIO_CHUNK, total - s);
      for (uint32_t j = 0; j < count; ++j) {
        uint32_t pos = s + j;
        if (seq[i].freq == 0) {
          buf[j * 2] = 0;
          buf[j * 2 + 1] = 0;
        } else {
          phase += (uint32_t)seq[i].freq * 65536U / AUDIO_SR;
          uint16_t idx = (uint16_t)((phase >> 10) & (SINE_LEN - 1));
          uint16_t env = 256;
          if (pos < fade) env = (uint16_t)(pos * 256 / fade);
          else if (total - pos < fade) env = (uint16_t)((total - pos) * 256 / fade);
          int16_t sample = (int16_t)(s_sine[idx] * env / 256);
          buf[j * 2] = sample;
          buf[j * 2 + 1] = sample;
        }
      }
      size_t written = 0;
      size_t bytes = count * 2 * sizeof(int16_t);
      esp_err_t err = i2s_write(AUDIO_I2S, buf, bytes, &written, portMAX_DELAY);
      if (err != ESP_OK || written != bytes) {
        ESP_LOGE(TAG, "I2S write failed: %s (%u/%u bytes)",
                 esp_err_to_name(err), (unsigned)written, (unsigned)bytes);
        return;
      }
    }
  }
}

static void audio_task(void *arg)
{
  (void)arg;
  AudioJob job;
  for (;;) {
    if (xQueueReceive(s_queue, &job, portMAX_DELAY) != pdTRUE) continue;
    // Keep the amp muted between sounds, but leave I2S clocks running.
    gpio_set_level(CONFIG_BUDDY_I2S_SD, 1);
    vTaskDelay(pdMS_TO_TICKS(20) + 1);
    if (job.samples) {
      play_voice(job.samples, job.samples + job.count);
      free(job.samples);
    }
    switch (job.event) {
      case AUDIO_FEED:  play_seq(SEQ_FEED,  sizeof(SEQ_FEED)  / sizeof(SEQ_FEED[0]));  break;
      case AUDIO_EAT:   play_seq(SEQ_EAT,   sizeof(SEQ_EAT)   / sizeof(SEQ_EAT[0]));   break;
      case AUDIO_PAT:   play_seq(SEQ_PAT,   sizeof(SEQ_PAT)   / sizeof(SEQ_PAT[0]));   break;
      case AUDIO_TALK:  play_seq(SEQ_TALK,  sizeof(SEQ_TALK)  / sizeof(SEQ_TALK[0]));  break;
      case AUDIO_ALERT: play_seq(SEQ_ALERT, sizeof(SEQ_ALERT) / sizeof(SEQ_ALERT[0])); break;
      case AUDIO_SCENE: play_seq(SEQ_SCENE, sizeof(SEQ_SCENE) / sizeof(SEQ_SCENE[0])); break;
      case AUDIO_RUN:   play_seq(SEQ_RUN,   sizeof(SEQ_RUN)   / sizeof(SEQ_RUN[0]));   break;
      case AUDIO_INTRO: play_voice(intro_pcm_start, intro_pcm_end); break;
      case AUDIO_LISTEN: play_voice(listen_pcm_start, listen_pcm_end); break;
      default: break;
    }
    // Queue more silence than the DMA ring can hold, so the last note
    // reaches the speaker before we shut the amp down.
    static const int16_t silence[AUDIO_CHUNK * 2];
    for (int i = 0; i <= AUDIO_DMA_BUFFERS; ++i) {
      size_t written;
      if (i2s_write(AUDIO_I2S, silence, sizeof(silence), &written,
                    pdMS_TO_TICKS(100)) != ESP_OK || written != sizeof(silence))
        break;
    }
    gpio_set_level(CONFIG_BUDDY_I2S_SD, 0);
  }
}

bool audio_init(void)
{
  for (int i = 0; i < SINE_LEN; ++i)
    s_sine[i] = (int16_t)(sinf(2.0f * 3.14159265f * i / SINE_LEN) * 10000.0f);

  gpio_config_t sd = {
    .pin_bit_mask = 1ULL << CONFIG_BUDDY_I2S_SD,
    .mode = GPIO_MODE_OUTPUT,
    .pull_up_en = GPIO_PULLUP_DISABLE,
    .pull_down_en = GPIO_PULLDOWN_DISABLE,
    .intr_type = GPIO_INTR_DISABLE,
  };
  esp_err_t err = gpio_config(&sd);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "SD GPIO config failed: %s", esp_err_to_name(err));
    return false;
  }
  gpio_set_level(CONFIG_BUDDY_I2S_SD, 0);

  i2s_config_t cfg = {
    .mode = I2S_MODE_MASTER | I2S_MODE_TX,
    .sample_rate = AUDIO_SR,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT,
    .channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = AUDIO_DMA_BUFFERS,
    .dma_buf_len = AUDIO_CHUNK,
    .use_apll = false,
    .tx_desc_auto_clear = true,
    .fixed_mclk = 0,
  };
  i2s_pin_config_t pins = {
    .mck_io_num = I2S_PIN_NO_CHANGE,
    .bck_io_num = CONFIG_BUDDY_I2S_BCLK,
    .ws_io_num = CONFIG_BUDDY_I2S_LRC,
    .data_out_num = CONFIG_BUDDY_I2S_DIN,
    .data_in_num = I2S_PIN_NO_CHANGE,
  };
  err = i2s_driver_install(AUDIO_I2S, &cfg, 0, NULL);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "I2S driver install failed: %s", esp_err_to_name(err));
    return false;
  }
  err = i2s_set_pin(AUDIO_I2S, &pins);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "I2S pin config failed: %s", esp_err_to_name(err));
    i2s_driver_uninstall(AUDIO_I2S);
    return false;
  }

  s_queue = xQueueCreate(8, sizeof(AudioJob));
  if (!s_queue) {
    ESP_LOGE(TAG, "Audio queue create failed");
    i2s_driver_uninstall(AUDIO_I2S);
    return false;
  }
  if (xTaskCreate(audio_task, "audio", 3072, NULL, 4, NULL) != pdPASS) {
    ESP_LOGE(TAG, "Audio task create failed");
    vQueueDelete(s_queue);
    s_queue = NULL;
    i2s_driver_uninstall(AUDIO_I2S);
    return false;
  }
  ESP_LOGI(TAG, "I2S audio ready: DIN=%d BCLK=%d LRC=%d SD=%d",
           CONFIG_BUDDY_I2S_DIN, CONFIG_BUDDY_I2S_BCLK,
           CONFIG_BUDDY_I2S_LRC, CONFIG_BUDDY_I2S_SD);
  return true;
}

void audio_play(AudioEvent ev)
{
  if (s_queue && ev != AUDIO_NONE) {
    AudioJob job = {.event = ev};
    if (xQueueSend(s_queue, &job, 0) != pdTRUE)
      ESP_LOGW(TAG, "Audio queue full; dropping event %d", (int)ev);
  }
}

bool audio_play_recording(uint8_t *samples, size_t count)
{
  AudioJob job = {.samples = samples, .count = count};
  if (s_queue && xQueueSend(s_queue, &job, 0) == pdTRUE) return true;
  free(samples);
  return false;
}

#else

bool audio_init(void) { return false; }
void audio_play(AudioEvent ev) { (void)ev; }
bool audio_play_recording(uint8_t *samples, size_t count) { (void)count; free(samples); return false; }

#endif
