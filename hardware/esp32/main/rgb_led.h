#pragma once

#include <stdbool.h>
#include <stdint.h>

bool rgb_led_init(void);
void rgb_led_set(uint8_t red, uint8_t green, uint8_t blue);
