#pragma once
#include <stdint.h>
#include <stdbool.h>
#include <math.h>
#include "esp_random.h"
#include "kanshan_frames.h"

typedef enum {
  M_IDLE, M_WALK, M_EAT, M_HAPPY, M_SLEEP, M_TALK, M_ALERT, M_RUN
} PetMood;
typedef enum { S_TANK, S_ROOM, S_CAMP, S_NIGHT } PetScene;

#define FRAME_INTERVAL_MS   50
#define STEP_INTERVAL_MS    40
#define PET_SPEED           1.15f
#define PET_RUN_SPEED       2.1f
#define BLINK_EVERY_MS      4200
#define WANDER_EVERY_MS     2600
#define FOOD_LIFETIME_MS    9000
#define HUNGER_STEP_MS      20000
#define MOOD_DECAY_MS       30000
#define INTERACT_WINDOW_MS  4500

#define TANK_X_MIN 2.0f
#define TANK_X_MAX (128.0f - KF_W - 2.0f)
#define TANK_Y_MIN 14.0f
#define TANK_Y_MAX 28.0f
#define FOOD_Y_START 15.0f
#define FOOD_Y_LAND 42.0f
#define FOOD_FALL_MS 2600

typedef struct {
  float x, y;
  float target_x, target_y;
  bool faces_left;
  uint8_t hunger;
  uint8_t happiness;
  uint16_t bond;
  uint8_t mood;
  uint8_t scene;
  bool food_active;
  float food_x, food_y;
  uint32_t food_at;
  uint32_t mood_until;
  uint32_t last_step, last_wander, last_blink;
  uint32_t last_hunger, last_mood_decay, last_interact;
  uint32_t walk_phase;
  bool blink;
  bool timer_active;
  uint32_t timer_until;
  bool alert_active;
  uint8_t timer_mode;
} PetState;

static inline bool reached(uint32_t now, uint32_t target) {
  return (int32_t)(now - target) >= 0;
}
static inline float constrainf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}
static inline uint8_t cap100(int v) { return v > 100 ? 100 : (uint8_t)v; }
static inline uint16_t capBond(uint32_t v) { return v > 9999 ? 9999 : (uint16_t)v; }
static inline int rand_range(int lo, int hi) {
  return lo + (int)(esp_random() % (uint32_t)(hi - lo + 1));
}

static inline void set_mood(PetState *p, uint8_t mood, uint32_t now, uint32_t hold) {
  p->mood = mood;
  p->mood_until = now + hold;
  p->last_interact = now;
}
static inline void wake(PetState *p, uint32_t now) {
  if (p->mood == M_SLEEP) p->mood = M_IDLE;
  p->last_interact = now;
}
static inline void pet_init(PetState *p, uint32_t now) {
  p->faces_left = false;
  p->x = p->target_x = 52.0f;
  p->y = p->target_y = 20.0f;
  p->hunger = 78; p->happiness = 82; p->bond = 0;
  p->mood = M_IDLE; p->scene = S_TANK;
  p->food_active = false; p->food_x = 64; p->food_y = FOOD_Y_START;
  p->alert_active = false; p->timer_active = false; p->timer_until = 0;
  p->timer_mode = 0;
  p->last_step = p->last_wander = p->last_blink = now;
  p->last_hunger = p->last_mood_decay = p->last_interact = now;
  p->walk_phase = 0; p->blink = false;
}

static inline uint8_t pet_frame(const PetState *p, uint32_t now) {
  if (p->mood == M_SLEEP) return KF_SLEEP;
  if (p->mood == M_EAT) return KF_EAT;
  if (p->mood == M_HAPPY) return (now / 260) % 2 ? KF_HAPPY : KF_IDLE;
  if (p->mood == M_WALK) return (p->walk_phase / 2) % 2 ? KF_WALK_A : KF_WALK_B;
  if (p->mood == M_TALK) return (now / 220) % 2 ? KF_HAPPY : KF_IDLE;
  if (p->mood == M_RUN) return (p->walk_phase / 1) % 2 ? KF_WALK_A : KF_WALK_B;
  return p->blink ? KF_BLINK : KF_IDLE;
}

static inline void pet_tick(PetState *p, uint32_t now) {
  if (p->timer_active && reached(now, p->timer_until)) {
    p->timer_active = false;
    p->alert_active = true;
    set_mood(p, M_ALERT, now, 12000);
  }
  if (reached(now, p->last_hunger + HUNGER_STEP_MS)) {
    p->last_hunger = now;
    if (p->hunger > 0) --p->hunger;
  }
  if (reached(now, p->last_mood_decay + MOOD_DECAY_MS)) {
    p->last_mood_decay = now;
    if (p->happiness > 0) --p->happiness;
  }
  if (p->hunger < 20 && p->mood == M_IDLE && (now / 5000) % 3 == 0) {
    set_mood(p, M_ALERT, now, 1200);
  }

  p->blink = (now - p->last_blink) < 150;
  if ((now - p->last_blink) > BLINK_EVERY_MS && esp_random() % 40 == 0)
    p->last_blink = now;

  if (now - p->last_wander > WANDER_EVERY_MS &&
             p->mood != M_SLEEP && p->mood != M_RUN && p->mood != M_WALK && p->mood != M_EAT) {
    p->last_wander = now;
    p->target_x = (float)rand_range((int)TANK_X_MIN, (int)TANK_X_MAX);
    p->target_y = (float)rand_range((int)TANK_Y_MIN, (int)TANK_Y_MAX);
  }

  if (reached(now, p->last_step + STEP_INTERVAL_MS)) {
    float dt = fminf((float)(now - p->last_step), 100.0f) / STEP_INTERVAL_MS;
    p->last_step = now;
    float dx = p->target_x - p->x;
    float dy = p->target_y - p->y;
    float distance = sqrtf(dx * dx + dy * dy);
    if (distance > 0.4f && p->mood != M_SLEEP && p->mood != M_ALERT) {
      float speed = p->mood == M_RUN ? PET_RUN_SPEED : PET_SPEED;
      if (fabsf(dx) > 0.3f) p->faces_left = dx < 0;
      float step = fminf(distance, fmaxf(speed * 0.32f, fminf(speed, distance * 0.45f)) * dt);
      p->x = constrainf(p->x + dx * step / distance, TANK_X_MIN, TANK_X_MAX);
      p->y = constrainf(p->y + dy * step / distance, TANK_Y_MIN, TANK_Y_MAX);
      ++p->walk_phase;
      if (p->mood == M_IDLE) p->mood = M_WALK;
    } else if (p->mood == M_WALK || p->mood == M_RUN) {
      p->mood = M_IDLE;
    }
  }

  if (p->mood != M_ALERT && p->mood != M_WALK && p->mood != M_RUN &&
      reached(now, p->mood_until)) {
    p->mood = M_IDLE;
  }
  if (p->alert_active && reached(now, p->mood_until) && p->mood == M_ALERT) {
    p->alert_active = false;
    p->mood = M_IDLE;
  }
}

static inline void pet_feed(PetState *p, uint32_t now) {
  wake(p, now);
  p->target_x = p->x;
  p->target_y = p->y;
  p->last_wander = now;
  p->hunger = cap100(p->hunger + 24);
  p->happiness = cap100(p->happiness + 10);
  p->bond = capBond((uint32_t)p->bond + 3);
  set_mood(p, M_EAT, now, 1600);
}
static inline void pet_pat(PetState *p, uint32_t now) {
  wake(p, now);
  p->happiness = cap100(p->happiness + 6);
  p->bond = capBond((uint32_t)p->bond + 2);
  set_mood(p, M_HAPPY, now, INTERACT_WINDOW_MS);
}
static inline void pet_talk(PetState *p, uint32_t now) {
  wake(p, now);
  p->bond = capBond((uint32_t)p->bond + 1);
  set_mood(p, M_TALK, now, 6000);
}
static inline void pet_rest(PetState *p, uint32_t now) {
  wake(p, now);
  p->target_x = p->x;
  p->target_y = p->y;
  set_mood(p, M_HAPPY, now, 2500);
}
static inline void pet_set_scene(PetState *p, uint8_t s, uint32_t now) {
  if (s <= S_NIGHT) p->scene = s;
  wake(p, now);
}
static inline void pet_set_timer(PetState *p, uint32_t seconds, uint32_t now) {
  wake(p, now);
  p->alert_active = false;
  p->timer_active = seconds > 0;
  p->timer_mode = seconds > 0 ? 1 : 0;
  p->timer_until = now + seconds * 1000U;
  if (!p->timer_active && p->mood == M_ALERT) p->mood = M_IDLE;
}
static inline void pet_set_pomodoro(PetState *p, bool is_break, uint32_t now) {
  wake(p, now);
  p->alert_active = false;
  p->timer_active = true;
  p->timer_mode = is_break ? 3 : 2;
  p->timer_until = now + (is_break ? 5U : 25U) * 60U * 1000U;
}
static inline void pet_run(PetState *p, uint32_t now) {
  wake(p, now);
  p->food_active = false;
  p->target_x = p->x < (TANK_X_MIN + TANK_X_MAX) * 0.5f
      ? TANK_X_MAX : TANK_X_MIN;
  p->target_y = (float)rand_range((int)TANK_Y_MIN, (int)TANK_Y_MAX);
  set_mood(p, M_RUN, now, 8000);
}
static inline uint32_t pet_remaining(const PetState *p, uint32_t now) {
  if (!p->timer_active || reached(now, p->timer_until)) return 0;
  return (p->timer_until - now + 999) / 1000;
}
