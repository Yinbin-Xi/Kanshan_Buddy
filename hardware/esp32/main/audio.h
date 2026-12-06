#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum {
  AUDIO_NONE = 0,
  AUDIO_FEED,
  AUDIO_EAT,
  AUDIO_PAT,
  AUDIO_TALK,
  AUDIO_ALERT,
  AUDIO_SCENE,
  AUDIO_RUN,
  AUDIO_INTRO,
  AUDIO_LISTEN
} AudioEvent;

bool audio_init(void);
void audio_play(AudioEvent ev);
// Takes ownership of the allocated unsigned PCM buffer.
bool audio_play_recording(uint8_t *samples, size_t count);
