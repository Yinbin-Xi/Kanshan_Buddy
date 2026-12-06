#pragma once

#include <stdbool.h>
#include <stdint.h>

typedef struct {
  bool pressed;
  uint16_t x;
  uint16_t y;
} TouchPoint;

bool touch_init(int sda_gpio, int scl_gpio, int rst_gpio, int int_gpio);
bool touch_read(TouchPoint *point);
