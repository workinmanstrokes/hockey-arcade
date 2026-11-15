"""
Mutant Hockey League - true arcade-style real-time hockey, mutant-monster edition.
Control a skater (WASD/arrows, or touch), shoot with Space, play 3 periods against an AI team.

Tester update (VEX, Game Test Lab, 4.2/10): puck arrow + goal-direction cue +
camera pull-back for chase-camera readability; locked keyboard/gamepad bindings
shown on title and pause (touch controls only in the pygbag/browser build);
scoreboard/period clock/period indicator, full-time result screen, golden-goal
overtime then a best-of-3 shootout; 3v3 skaters + goalie per side, passing (Q)
and player-switching (Tab) with a controlled-skater marker; Rookie/Pro/Mutant
difficulty and a rematch/next-match flow.
"""
import asyncio
import math
import random
import sys
from ollama_commentator import OllamaCommentator

import numpy as np
import pygame
import pygame.sndarray
from pygame.math import Vector2

WIDTH, HEIGHT = 900, 620
FPS = 60

# ---------- procedural audio synthesis ----------
# No recorded samples are bundled with the game; every sound effect and the
# music loop are generated at startup from raw waveforms via numpy, then
# converted into pygame.mixer.Sound objects. These three helpers are the
# shared building blocks every sound in `build_sound_bank` composes from.

AUDIO_SAMPLE_RATE = 44100


def _tone(freq, duration, sample_rate=AUDIO_SAMPLE_RATE, waveform="sine"):
    """A single-frequency waveform as a float array in [-1, 1]."""
    t = np.linspace(0, duration, int(sample_rate * duration), endpoint=False)
    if waveform == "sine":
        return np.sin(2 * np.pi * freq * t)
    if waveform == "square":
        return np.sign(np.sin(2 * np.pi * freq * t))
    if waveform == "triangle":
        return 2 * np.abs(2 * ((t * freq) % 1) - 1) - 1
    raise ValueError(f"unknown waveform: {waveform}")


def _noise(duration, sample_rate=AUDIO_SAMPLE_RATE):
    """White noise as a float array in [-1, 1], for percussive/crowd sounds."""
    return np.random.uniform(-1.0, 1.0, int(sample_rate * duration))


def _envelope(wave, attack_sec=0.01, decay_rate=5.0, sample_rate=AUDIO_SAMPLE_RATE):
    """Apply a linear attack then an exponential decay across the whole wave."""
    n = len(wave)
    env = np.ones(n)
    attack_n = min(int(attack_sec * sample_rate), n)
    env[:attack_n] = np.linspace(0, 1, attack_n)
    decay_n = n - attack_n
    if decay_n > 0:
        env[attack_n:] = np.exp(-decay_rate * np.linspace(0, 1, decay_n))
    return wave * env


def _sustain_envelope(wave, attack_sec=0.02, release_sec=0.05, sample_rate=AUDIO_SAMPLE_RATE):
    """Linear attack, flat sustain, then linear release - for held tones like a
    whistle or horn, where _envelope's continuous exponential decay would fade
    the sound out almost immediately instead of holding it."""
    n = len(wave)
    env = np.ones(n)
    attack_n = min(int(attack_sec * sample_rate), n)
    release_n = min(int(release_sec * sample_rate), n - attack_n)
    env[:attack_n] = np.linspace(0, 1, attack_n)
    if release_n > 0:
        env[n - release_n:] = np.linspace(1, 0, release_n)
    return wave * env


def _to_sound(wave, volume=0.5):
    """Convert a float array in [-1, 1] into a stereo pygame.mixer.Sound."""
    wave = np.clip(wave, -1.0, 1.0)
    stereo = np.column_stack([wave, wave])
    pcm = (stereo * volume * 32767).astype(np.int16)
    return pygame.sndarray.make_sound(np.ascontiguousarray(pcm))


def build_sfx_bank():
    shoot_wave = _envelope(_noise(0.15), attack_sec=0.002, decay_rate=10)
    shoot = _to_sound(shoot_wave, volume=0.5)

    hit_wave = _tone(150, 0.1, waveform="square") + _noise(0.1)
    hit_wave = _envelope(hit_wave, attack_sec=0.002, decay_rate=14)
    hit = _to_sound(hit_wave, volume=0.5)

    check_wave = _tone(90, 0.22, waveform="square") + 0.4 * _noise(0.22)
    check_wave = _envelope(check_wave, attack_sec=0.002, decay_rate=9)
    check = _to_sound(check_wave, volume=0.65)

    whistle_wave = _tone(2800, 0.4)
    whistle_wave = _sustain_envelope(whistle_wave, attack_sec=0.02, release_sec=0.08)
    whistle = _to_sound(whistle_wave, volume=0.45)

    goal_horn_wave = _tone(220, 1.2, waveform="sine") + _tone(330, 1.2, waveform="sine")
    goal_horn_wave = _sustain_envelope(goal_horn_wave, attack_sec=0.05, release_sec=0.3)
    goal_horn = _to_sound(goal_horn_wave, volume=0.4)

    return {
        "shoot": shoot,
        "hit": hit,
        "check": check,
        "whistle": whistle,
        "goal_horn": goal_horn,
    }


def build_crowd_sounds():
    sample_rate = AUDIO_SAMPLE_RATE
    crowd_cheer_duration = 2.5
    crowd_ambience_duration = 2.0

    # crowd cheer: average several phase-shifted copies of one noise burst
    # together to dull the harsh white-noise edge into something closer to a
    # roar, then rise-and-fade it like a real crowd reaction to a goal
    noise = _noise(crowd_cheer_duration, sample_rate)
    shifted_noises = [noise]
    for i in range(1, 5):
        shifted_noises.append(np.roll(noise, i * int(sample_rate * 0.1), axis=0))
    smoothed_noise = np.mean(shifted_noises, axis=0)
    smoothed_noise = _sustain_envelope(smoothed_noise, attack_sec=0.5, release_sec=1.5)
    crowd_cheer = _to_sound(smoothed_noise, volume=0.5)

    # crowd ambience: same smoothing trick for a duller background murmur,
    # held flat (not decayed) so it loops seamlessly at a steady quiet level
    noise = _noise(crowd_ambience_duration, sample_rate)
    shifted_noises = [noise]
    for i in range(1, 3):
        shifted_noises.append(np.roll(noise, i * int(sample_rate * 0.1), axis=0))
    smoothed_noise = np.mean(shifted_noises, axis=0)
    smoothed_noise = _sustain_envelope(smoothed_noise, attack_sec=0.05, release_sec=0.05)
    crowd_ambience = _to_sound(smoothed_noise, volume=0.15)

    return {
        "crowd_cheer": crowd_cheer,
        "crowd_ambience": crowd_ambience,
    }


def build_music_loop():
    """A short ambient pad loop for the title/game-over screens, built from a
    four-chord progression (i-VI-III-VII in A minor) rather than a single
    drone, so it has some gentle harmonic movement."""
    sample_rate = AUDIO_SAMPLE_RATE
    chord_duration = 1.6
    progression = [
        (110.00, 130.81, 164.81),  # Am: A2, C3, E3
        (87.31, 110.00, 130.81),   # F:  F2, A2, C3
        (130.81, 164.81, 196.00),  # C:  C3, E3, G3
        (98.00, 123.47, 146.83),   # G:  G2, B2, D3
    ]
    chords = []
    for freqs in progression:
        chord = sum(_tone(f, chord_duration, waveform="triangle") for f in freqs) / len(freqs)
        chord = _envelope(chord, attack_sec=0.3, decay_rate=0.6)
        chords.append(chord)
    loop_wave = np.concatenate(chords)
    # fade the very tail to zero so looping doesn't click at the seam
    tail_n = int(0.15 * sample_rate)
    loop_wave[-tail_n:] *= np.linspace(1, 0, tail_n)
    return _to_sound(loop_wave, volume=0.22)


def build_sound_bank():
    sounds = {}
    sounds.update(build_sfx_bank())
    sounds.update(build_crowd_sounds())
    sounds["music"] = build_music_loop()
    return sounds

RINK_LEFT, RINK_RIGHT = 40, WIDTH - 40
RINK_TOP, RINK_BOTTOM = 90, HEIGHT - 40
GOAL_HEIGHT = 110
GOAL_DEPTH = 16

WHITE = (240, 240, 245)
BLACK = (10, 10, 14)
ICE = (198, 218, 202)  # faint toxic-green tint instead of clean blue-white
BOARD = (48, 42, 38)  # grimy brown-grey instead of blue-grey
RED = (210, 70, 70)  # rink line/marking color - NOT a team color, left alone for readability
BLUE = (60, 120, 220)  # rink line/marking color - NOT a team color, left alone for readability
GOLD = (220, 180, 60)
PUCK_COLOR = (20, 20, 20)
GOAL_COLOR = (182, 178, 165)

# mutant jersey colors - home (acid green) vs away (blood red); _LIGHT for teammates,
# _DARK for the goalie and goal-crease tint, mirroring the original BLUE/RED shade spread
TEAM_HOME = (120, 210, 70)
TEAM_HOME_LIGHT = (160, 225, 110)
TEAM_HOME_DARK = (70, 140, 40)
TEAM_AWAY = (195, 55, 60)
TEAM_AWAY_LIGHT = (225, 100, 95)
TEAM_AWAY_DARK = (130, 30, 35)

PERIOD_SECONDS = 60  # arcade-length period

# ---------- team size, difficulty, match format (VEX tester fixes) ----------
# Team size is fixed and stated here and in the README: 3 skaters + 1 goalie
# per side (3v3 skaters, 4v4 including goalies). Rink size and passing ranges
# are tuned for that size; changing it means re-tuning PICKUP/STEAL radii too.
TEAM_SKATERS = 3  # skaters per side, not counting the goalie

DIFFICULTIES = {
    "Rookie": {"ai_speed": 0.85, "ai_shot": 0.75, "goalie_save": 0.40,
               "ai_shoot_chance": 0.012, "ai_check_chance": 0.008, "ai_steal": 0.8},
    "Pro":    {"ai_speed": 1.0,  "ai_shot": 1.0,  "goalie_save": 0.55,
               "ai_shoot_chance": 0.02,  "ai_check_chance": 0.015, "ai_steal": 1.0},
    "Mutant": {"ai_speed": 1.15, "ai_shot": 1.25, "goalie_save": 0.68,
               "ai_shoot_chance": 0.03,  "ai_check_chance": 0.025, "ai_steal": 1.25},
}
DIFFICULTY_ORDER = ["Rookie", "Pro", "Mutant"]
DEFAULT_DIFFICULTY = "Pro"
OT_SECONDS = 60  # golden-goal overtime; still tied -> best-of-3 shootout
SHOOTOUT_ROUNDS = 3

# Locked PC control bindings (keyboard + gamepad). Shown on the title and
# pause screens; the same table is in the README. Touch controls are NOT
# part of this table: they exist only in the pygbag/browser build.
KEY_BINDINGS = [
    ("WASD / Arrows", "Skate"),
    ("Shift", "Sprint"),
    ("Space", "Shoot"),
    ("Q", "Pass to teammate"),
    ("Tab", "Switch controlled skater"),
    ("E or F", "Deke"),
    ("C", "Check"),
    ("Ctrl", "Strafe (face the puck while moving)"),
    ("P", "Pause"),
    ("Esc", "Quit"),
]
GAMEPAD_BINDINGS = [
    ("Left stick / D-pad", "Skate"),
    ("A (button 0)", "Shoot"),
    ("X (button 2)", "Pass"),
    ("B (button 1)", "Deke"),
    ("Y (button 3)", "Check"),
    ("LB / RB", "Sprint"),
    ("Start (button 7)", "Pause"),
]
IS_BROWSER = sys.platform == "emscripten"  # True under pygbag/WASM
PICKUP_RADIUS = 20
STEAL_RADIUS = 18
PUCK_COOLDOWN_FRAMES = 15
CHECK_RADIUS = 26
CHECK_COOLDOWN_FRAMES = 40
BATTLE_THRESHOLD = 8.0
GOAL_REPLAY_FRAMES = 90  # freeze/zoom celebration beat after a goal, before faceoff resets

# ---------- on-screen touch controls (mobile/touchscreen play) ----------
# A pointer (mouse OR a finger, tracked per touch-id so one thumb on the
# joystick and another on a button work independently) feeds the exact same
# move-vector/sprint-flag inputs keyboard already produces in step() - touch
# is just an additional input source, never a separate control path.
TOUCH_JOYSTICK_CENTER = (90, HEIGHT - 90)
TOUCH_JOYSTICK_RADIUS = 55
TOUCH_BUTTON_RADIUS = 32
TOUCH_BUTTON_CLUSTER = (WIDTH - 110, HEIGHT - 90)
TOUCH_BUTTONS = {  # name -> (dx, dy) offset from TOUCH_BUTTON_CLUSTER
    "shoot": (0, 0),
    "deke": (-72, -22),
    "check": (72, -22),
    "sprint": (0, -78),
}


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# ---------- behind-the-player perspective camera ----------
# Gameplay/physics stay in flat top-down world coordinates (unchanged, tested).
# Only rendering projects that world through a chase camera positioned behind
# the user's skater, looking the direction they're facing - this is what turns
# the top-down sim into a 3rd-person "over the shoulder" view.

CAMERA_BACK_DIST = 60
CAMERA_SMOOTH = 0.12
HORIZON_Y = 150
FOCAL = 170
# calibrated so a point ~45 world-units ahead of the camera (near the puck/
# nearby players) lands at the bottom of the screen, and the projection
# approaches the horizon as depth grows - without this, near objects (like
# the puck right at your stick) project far below the visible screen.
NEAR_REF_DEPTH = 45
GROUND_DROP = (HEIGHT - HORIZON_Y) * NEAR_REF_DEPTH / FOCAL
LATERAL_MULT = 1.55
MIN_DEPTH = 18


class Camera:
    def __init__(self, pos, forward):
        self.pos = Vector2(pos)
        self.forward = Vector2(forward)
        if self.forward.length_squared() == 0:
            self.forward = Vector2(1, 0)
        self.forward = self.forward.normalize()

    def follow(self, target_pos, target_facing, puck_pos=None):
        desired_forward = Vector2(target_facing)
        if desired_forward.length_squared() == 0:
            desired_forward = self.forward
        else:
            desired_forward = desired_forward.normalize()
        self.forward = (self.forward * (1 - CAMERA_SMOOTH) + desired_forward * CAMERA_SMOOTH)
        if self.forward.length_squared() > 0:
            self.forward = self.forward.normalize()

        back_dist = CAMERA_BACK_DIST
        if puck_pos is not None:
            # pull the camera back when the puck is far from the controlled
            # skater, so more of the rink (and the far goal) stays in frame
            puck_dist = (Vector2(puck_pos) - Vector2(target_pos)).length()
            back_dist += clamp(puck_dist - 150, 0, 200) * 0.35
        desired_pos = Vector2(target_pos) - self.forward * back_dist
        self.pos = self.pos * (1 - CAMERA_SMOOTH) + desired_pos * CAMERA_SMOOTH

    def right(self):
        return Vector2(-self.forward.y, self.forward.x)

    def project(self, world_pos):
        """Returns (screen_x, screen_y, scale, depth) or None if behind the camera."""
        rel = Vector2(world_pos) - self.pos
        depth = rel.dot(self.forward)
        if depth < MIN_DEPTH:
            return None
        lateral = rel.dot(self.right())
        scale = clamp(FOCAL / depth, 0.0, 6.0)
        screen_x = WIDTH / 2 + lateral * scale * LATERAL_MULT
        screen_y = HORIZON_Y + GROUND_DROP * scale
        return screen_x, screen_y, scale, depth


class Puck:
    def __init__(self):
        self.pos = Vector2(WIDTH / 2, HEIGHT / 2)
        self.vel = Vector2(0, 0)
        self.radius = 7
        self.carrier = None
        self.cooldown = 0
        self.save_rolled = True  # becomes False once a shot is taken, until a goalie resolves it
        self.trail = [(self.pos.x, self.pos.y) for _ in range(6)]

    def update(self):
        if self.carrier:
            offset = self.carrier.facing * (self.carrier.radius + self.radius + 2)
            self.pos = self.carrier.pos + offset
            self.vel = Vector2(0, 0)
            self.trail.pop(0)
            self.trail.append((self.pos.x, self.pos.y))
            return None

        self.pos += self.vel
        self.vel *= 0.985
        if self.cooldown > 0:
            self.cooldown -= 1

        goal = None
        # top/bottom boards
        if self.pos.y - self.radius < RINK_TOP:
            self.pos.y = RINK_TOP + self.radius
            self.vel.y *= -0.8
        elif self.pos.y + self.radius > RINK_BOTTOM:
            self.pos.y = RINK_BOTTOM - self.radius
            self.vel.y *= -0.8

        goal_top = HEIGHT / 2 - GOAL_HEIGHT / 2
        goal_bottom = HEIGHT / 2 + GOAL_HEIGHT / 2
        in_goal_mouth = goal_top < self.pos.y < goal_bottom

        if self.pos.x - self.radius < RINK_LEFT:
            if in_goal_mouth:
                if self.pos.x < RINK_LEFT - GOAL_DEPTH:
                    goal = "right"  # right team scored on left net
            else:
                self.pos.x = RINK_LEFT + self.radius
                self.vel.x *= -0.8
        elif self.pos.x + self.radius > RINK_RIGHT:
            if in_goal_mouth:
                if self.pos.x > RINK_RIGHT + GOAL_DEPTH:
                    goal = "left"  # left team scored on right net
            else:
                self.pos.x = RINK_RIGHT - self.radius
                self.vel.x *= -0.8

        self.trail.pop(0)
        self.trail.append((self.pos.x, self.pos.y))
        return goal


class Skater:
    def __init__(self, team, x, y, color, speed, shot_power, steal, is_user=False, is_goalie=False, label=""):
        self.team = team  # "left" or "right"
        self.pos = Vector2(x, y)
        self.vel = Vector2(0, 0)
        self.facing = Vector2(1, 0) if team == "left" else Vector2(-1, 0)
        self.color = color
        self.speed = speed
        self.shot_power = shot_power
        self.steal = steal
        self.is_user = is_user
        self.is_goalie = is_goalie
        self.radius = 14 if not is_goalie else 17
        self.label = label
        self.shoot_cooldown = 0
        self.accel = self.speed * 0.35
        self.glide_friction = 0.90
        self.trail = []
        self.lean = 0.0  # signed turn sharpness, for visual lean
        self.jersey_number = random.randint(2, 97)
        self.stamina = 100.0
        self.sprinting = False
        self.deke_timer = 0
        self.deke_cooldown = 0
        self.stride_phase = random.uniform(0, 6.28)
        self.spray_trigger = False
        self.strafe_facing = None  # when set, facing is locked to this dir instead of following velocity
        self.stun_timer = 0
        self.check_cooldown = 0
        self.control_points = 0.0  # accumulator for contested puck battles

    def update_movement(self, move_vec, sprint=False, strafe_target=None):
        if self.check_cooldown > 0:
            self.check_cooldown -= 1
        if self.stun_timer > 0:
            self.stun_timer -= 1
            move_vec = Vector2(0, 0)  # knocked off balance - no steering until it wears off
            sprint = False

        effective_speed = self.speed * (1.35 if sprint and self.stamina > 0 else 1.0)
        base_accel = self.accel * (1.5 if sprint and self.stamina > 0 else 1.0)
        # real strides aren't a constant push: force pulses on push-off and drops during
        # the glide phase. Averages back to base_accel over a full cycle so overall pace
        # is unchanged, but moment-to-moment acceleration now surges and eases.
        push_pulse = 1.0 + 0.5 * math.sin(self.stride_phase)
        effective_accel = base_accel * push_pulse
        self.sprinting = sprint and self.stamina > 0 and move_vec.length_squared() > 0
        old_speed = self.vel.length()

        if move_vec.length_squared() > 0:
            target_dir = move_vec.normalize()
            cur_speed = self.vel.length()

            if cur_speed > 0.08 and self.deke_timer == 0:
                cur_dir = self.vel.normalize()
                angle_diff = cur_dir.angle_to(target_dir)
                if angle_diff > 180:
                    angle_diff -= 360
                elif angle_diff < -180:
                    angle_diff += 360
                # carving a turn: tighter at low speed (like digging an edge),
                # wider/slower at full speed (momentum resists instant direction change) -
                # mirrors a real skating crossover turn instead of snapping instantly.
                speed_ratio = cur_speed / self.speed if self.speed else 0
                max_turn_deg = max(4.0, 16.0 - speed_ratio * 11.0)
                clamped = clamp(angle_diff, -max_turn_deg, max_turn_deg)
                new_dir = cur_dir.rotate(clamped)
                self.lean = clamp(clamped / max_turn_deg, -1.0, 1.0) if max_turn_deg else 0.0
            else:
                # a deke bypasses the normal turn-rate limit: an instant sharp fake
                new_dir = target_dir
                self.lean = 0.0

            self.facing = Vector2(new_dir)
            new_speed = min(cur_speed + effective_accel, effective_speed)
            self.vel = new_dir * new_speed
        else:
            self.vel *= self.glide_friction
            if self.vel.length() < 0.05:
                self.vel = Vector2(0, 0)
            self.lean *= 0.8

        self.pos += self.vel
        self.stride_phase += 0.25 + self.vel.length() * 0.45

        # defensive strafing: lock facing toward a target (e.g. the puck) while still
        # moving freely in any direction - decouples "where you look" from "where you go".
        if strafe_target is not None:
            to_target = Vector2(strafe_target) - self.pos
            if to_target.length_squared() > 1:
                self.facing = to_target.normalize()

        new_speed_after = self.vel.length()
        self.spray_trigger = (
            not self.is_goalie
            and ((abs(self.lean) > 0.75 and new_speed_after > 0.8) or (old_speed - new_speed_after > 1.3))
        )

        self.trail.append(Vector2(self.pos))
        if len(self.trail) > 10:
            self.trail.pop(0)

        bounced = False
        if self.pos.x < RINK_LEFT + self.radius:
            self.pos.x = RINK_LEFT + self.radius
            bounced = True
        elif self.pos.x > RINK_RIGHT - self.radius:
            self.pos.x = RINK_RIGHT - self.radius
            bounced = True
        if self.pos.y < RINK_TOP + self.radius:
            self.pos.y = RINK_TOP + self.radius
            bounced = True
        elif self.pos.y > RINK_BOTTOM - self.radius:
            self.pos.y = RINK_BOTTOM - self.radius
            bounced = True
        if bounced:
            self.vel *= 0.3

        if self.shoot_cooldown > 0:
            self.shoot_cooldown -= 1
        if self.deke_timer > 0:
            self.deke_timer -= 1
        if self.deke_cooldown > 0:
            self.deke_cooldown -= 1

        if self.sprinting:
            self.stamina = max(0.0, self.stamina - 0.9)
        else:
            self.stamina = min(100.0, self.stamina + 0.4)

    def try_deke(self):
        """A quick fake: instant sharp turn + brief steal immunity. Costs stamina, has a cooldown."""
        if self.deke_cooldown > 0 or self.stamina < 18:
            return False
        self.deke_timer = 10
        self.deke_cooldown = 45
        self.stamina -= 18
        return True

    def goal_pos(self, attacking_goal_x):
        return Vector2(attacking_goal_x, HEIGHT / 2)


def make_teams(user_stats, difficulty="Pro"):
    """3 skaters + 1 goalie per side (TEAM_SKATERS skaters, goalie extra).
    Difficulty scales only the AI (right) team: speed, shot power, steal and
    goalie reaction (goalie save chance lives in DIFFICULTIES, used by the
    save roll in ArcadeGame.step / step_shootout)."""
    d = DIFFICULTIES[difficulty]
    left = []
    right = []

    user_speed = 2.2 + user_stats["skating"] * 0.12
    user_shot = 7 + user_stats["shooting"] * 0.5
    user_steal = 0.3 + user_stats["defense"] * 0.02

    user = Skater(
        "left", RINK_LEFT + 120, HEIGHT / 2, TEAM_HOME,
        speed=user_speed, shot_power=user_shot, steal=user_steal,
        is_user=True, label="YOU",
    )
    left.append(user)
    left.append(Skater("left", RINK_LEFT + 180, HEIGHT / 2 - 100, TEAM_HOME_LIGHT, speed=2.6, shot_power=7, steal=0.4, label="CPU"))
    left.append(Skater("left", RINK_LEFT + 180, HEIGHT / 2 + 100, TEAM_HOME_LIGHT, speed=2.6, shot_power=7, steal=0.4, label="CPU"))
    left.append(Skater("left", RINK_LEFT + 20, HEIGHT / 2, TEAM_HOME_DARK, speed=2.0, shot_power=0, steal=0.5, is_goalie=True, label="G"))

    right.append(Skater("right", RINK_RIGHT - 150, HEIGHT / 2, TEAM_AWAY, speed=2.6 * d["ai_speed"], shot_power=7 * d["ai_shot"], steal=0.45 * d["ai_steal"], label="CPU"))
    right.append(Skater("right", RINK_RIGHT - 220, HEIGHT / 2 - 100, TEAM_AWAY_LIGHT, speed=2.5 * d["ai_speed"], shot_power=6.5 * d["ai_shot"], steal=0.4 * d["ai_steal"], label="CPU"))
    right.append(Skater("right", RINK_RIGHT - 220, HEIGHT / 2 + 100, TEAM_AWAY_LIGHT, speed=2.5 * d["ai_speed"], shot_power=6.5 * d["ai_shot"], steal=0.4 * d["ai_steal"], label="CPU"))
    right.append(Skater("right", RINK_RIGHT - 20, HEIGHT / 2, TEAM_AWAY_DARK, speed=2.0 * d["ai_speed"], shot_power=0, steal=0.5, is_goalie=True, label="G"))

    return left, right


def ai_move_vector(skater, puck, all_skaters, own_goal_x, opp_goal_x):
    if skater.is_goalie:
        target_y = clamp(puck.pos.y, HEIGHT / 2 - GOAL_HEIGHT / 2 + 10, HEIGHT / 2 + GOAL_HEIGHT / 2 - 10)
        target = Vector2(own_goal_x + (14 if own_goal_x < WIDTH / 2 else -14), target_y)
        d = target - skater.pos
        return d if d.length_squared() > 4 else Vector2(0, 0)

    if puck.carrier is skater:
        target = Vector2(opp_goal_x, HEIGHT / 2)
        d = target - skater.pos
        return d
    if puck.carrier is not None and puck.carrier.team == skater.team:
        # support: move toward attacking zone, offset from puck carrier
        lane_y = HEIGHT / 2 + (100 if skater.pos.y < HEIGHT / 2 else -100)
        target = Vector2((skater.pos.x + opp_goal_x) / 2, lane_y)
        d = target - skater.pos
        return d
    # puck loose or held by opponent -> chase it
    d = puck.pos - skater.pos
    return d


def resolve_skater_collisions(all_skaters):
    n = len(all_skaters)
    for i in range(n):
        for j in range(i + 1, n):
            a, b = all_skaters[i], all_skaters[j]
            delta = b.pos - a.pos
            dist = delta.length()
            min_dist = a.radius + b.radius
            if 0 < dist < min_dist:
                overlap = min_dist - dist
                push = delta.normalize() * (overlap / 2)
                a.pos -= push
                b.pos += push
            elif dist == 0:
                a.pos += Vector2(1, 0)


def resolve_puck_battle(contestants, puck):
    """A short tug-of-war for a loose puck contested by 2+ opposing skaters
    (board/net-front battles), instead of an instant first-to-arrive grab.
    Each contestant accumulates control points frame by frame from their
    steal stat plus a small luck factor; first to cross the threshold wins.
    Call this every frame the contest is active; returns the winner or None."""
    for skater in contestants:
        skater.control_points += skater.steal * 0.3 + random.random() * 0.15
        if skater.control_points >= BATTLE_THRESHOLD:
            for s in contestants:
                s.control_points = 0.0
            return skater
    return None


def resolve_check(attacker, defender, puck):
    """A body-check attempt: attacker tries to separate defender from the puck
    (or just knock them around) by skating into them. Costs attacker stamina
    either way; a whiffed check still costs a little for the attempt."""
    if attacker.check_cooldown > 0:
        return False
    attacker.check_cooldown = CHECK_COOLDOWN_FRAMES

    attacker_speed = attacker.vel.length()
    defender_speed = defender.vel.length()

    SPEED_MARGIN = 0.8
    has_closing_speed = attacker_speed - defender_speed >= SPEED_MARGIN
    has_stamina = attacker.stamina >= 15

    if has_closing_speed and has_stamina:
        attacker.stamina -= 15
        success = random.random() < 0.75
    else:
        attacker.stamina -= 4
        success = False

    if success:
        knockback_strength = min(2.0 + attacker_speed, 6.0)
    else:
        knockback_strength = 0.0

    if not success:
        return False

    away = defender.pos - attacker.pos
    if away.length_squared() < 1:
        away = Vector2(1, 0) if attacker.team == "left" else Vector2(-1, 0)
    away = away.normalize()
    defender.vel = away * knockback_strength
    defender.stun_timer = 30
    if puck.carrier is defender:
        puck.carrier = None
        puck.cooldown = PUCK_COOLDOWN_FRAMES
        puck.vel = away * (knockback_strength * 0.5)
    return True


def resolve_shoot(shooter, puck, opp_goal_x):
    # aimed shot: where you're facing when you shoot steers where it goes,
    # rewarding good positioning/timing instead of a pure random roll.
    goal_top = HEIGHT / 2 - GOAL_HEIGHT / 2 + 10
    goal_bottom = HEIGHT / 2 + GOAL_HEIGHT / 2 - 10
    aim_y = clamp(shooter.pos.y + shooter.facing.y * 150, goal_top, goal_bottom)
    aim_y += random.uniform(-12, 12)  # small imperfection so it isn't a laser
    target = Vector2(opp_goal_x, aim_y)
    direction = (target - shooter.pos)
    if direction.length_squared() == 0:
        direction = shooter.facing
    direction = direction.normalize()
    puck.carrier = None
    puck.vel = direction * shooter.shot_power
    puck.cooldown = PUCK_COOLDOWN_FRAMES
    puck.save_rolled = False
    shooter.shoot_cooldown = 25


class ArcadeGame:
    def __init__(self, user_stats=None):
        self.user_stats = user_stats or {"shooting": 5, "skating": 5, "defense": 5}
        pygame.init()
        pygame.mixer.init(frequency=AUDIO_SAMPLE_RATE, size=-16, channels=2, buffer=512)
        pygame.display.set_caption("Mutant Hockey League")
        self.screen = pygame.display.set_mode((WIDTH, HEIGHT))
        self.clock = pygame.time.Clock()
        self.font = pygame.font.SysFont("consolas", 20)
        self.big_font = pygame.font.SysFont("consolas", 34, bold=True)
        self.small_font = pygame.font.SysFont("consolas", 13)

        self.sounds = build_sound_bank()
        self.music_channel = pygame.mixer.Channel(0)
        self.ambience_channel = pygame.mixer.Channel(1)

        # UI-level input state, not gameplay state - persists across goals/restarts
        self.active_touches = {}  # touch_id -> "joystick" or a TOUCH_BUTTONS name
        self.touch_move = Vector2(0, 0)
        self.touch_sprint = False
        # On-screen touch controls exist only in the pygbag/browser build, or
        # once a real touch event has been seen - never on a plain PC .exe.
        self.touch_enabled = IS_BROWSER

        # gamepad: first joystick if one is plugged in (hot-plug is picked up
        # in _poll_gamepad); no gamepad is fine, keyboard always works
        self.joystick = None
        if pygame.joystick.get_count() > 0:
            self.joystick = pygame.joystick.Joystick(0)
            self.joystick.init()
        self._prev_pad_buttons = set()

        self.difficulty = DEFAULT_DIFFICULTY
        self.match_number = 1
        self.commentator = OllamaCommentator()
        self.commentator.warm_up()
        self.start_new_game()
        self.enter_state("TITLE")

    def enter_state(self, new_state):
        self.state = new_state
        if new_state == "GAME_OVER":
            self.commentary = ""
            self.commentator.game_over_async(self.score["left"], self.score["right"],
                                             self._commentary_setter(0), winner=self.final_winner())
        if new_state == "PLAYING":
            self.music_channel.stop()
            self.ambience_channel.play(self.sounds["crowd_ambience"], loops=-1)
        else:
            self.ambience_channel.stop()
            self.music_channel.play(self.sounds["music"], loops=-1)

    def difficulty_settings(self):
        return DIFFICULTIES[self.difficulty]

    def next_match(self):
        """Next-match flow: difficulty steps up one level (stays at Mutant),
        so the second match is not identical to the first."""
        idx = DIFFICULTY_ORDER.index(self.difficulty)
        if idx < len(DIFFICULTY_ORDER) - 1:
            self.difficulty = DIFFICULTY_ORDER[idx + 1]
        self.match_number += 1
        self.start_new_game()

    def start_new_game(self):
        self.left_team, self.right_team = make_teams(self.user_stats, self.difficulty)
        self.all_skaters = self.left_team + self.right_team
        self.puck = Puck()
        user = self.user_skater()
        self.camera = Camera(user.pos - user.facing * CAMERA_BACK_DIST, user.facing)
        self.score = {"left": 0, "right": 0}
        self.period = 1
        self.time_left = PERIOD_SECONDS * FPS
        self.shootout = None
        self.ot_winner = None
        self.enter_state("PLAYING")
        self.message = ""
        self.message_timer = 0
        self.commentary = ""
        self.commentary_timer = 0
        self.commentary_game = getattr(self, "commentary_game", 0) + 1
        self.sprays = []
        self.hit_particles = []
        self.shake_timer = 0
        self.shake_strength = 0.0
        self.shake_offset = Vector2(0, 0)
        self.goal_replay_timer = 0
        self.goal_replay_team = None
        self.zoom_scale = 1.0

    def _commentary_setter(self, frames):
        """Callback for the commentator thread; drops lines that arrive after a restart."""
        game = self.commentary_game

        def _set(line):
            if game == self.commentary_game:
                self.commentary = line if len(line) <= 72 else line[:72].rsplit(" ", 1)[0] + "..."
                self.commentary_timer = frames
        return _set

    def reset_positions(self, scorer_team):
        self.left_team, self.right_team = make_teams(self.user_stats, self.difficulty)
        self.all_skaters = self.left_team + self.right_team
        self.puck = Puck()
        user = self.user_skater()
        self.camera = Camera(user.pos - user.facing * CAMERA_BACK_DIST, user.facing)
        self.sprays = []
        self.hit_particles = []
        self.shake_timer = 0
        self.shake_offset = Vector2(0, 0)
        self.goal_replay_timer = 0
        self.goal_replay_team = None
        self.zoom_scale = 1.0

    def spawn_spray(self, skater):
        for _ in range(5):
            jitter = Vector2(random.uniform(-1, 1), random.uniform(-1, 1))
            away = (-skater.vel) if skater.vel.length_squared() > 0.01 else jitter
            if away.length_squared() > 0:
                away = away.normalize()
            vel = away.rotate(random.uniform(-40, 40)) * random.uniform(0.6, 1.8)
            self.sprays.append({"pos": Vector2(skater.pos), "vel": vel, "life": random.randint(10, 18)})

    def update_sprays(self):
        for s in self.sprays:
            s["pos"] += s["vel"]
            s["vel"] *= 0.85
            s["life"] -= 1
        self.sprays = [s for s in self.sprays if s["life"] > 0]

    def spawn_hit_particles(self, pos):
        for _ in range(random.randint(10, 12)):
            jitter = Vector2(random.uniform(-1, 1), random.uniform(-1, 1))
            vel = jitter.rotate(random.uniform(0, 360)) * random.uniform(1.0, 2.5)
            self.hit_particles.append({"pos": Vector2(pos), "vel": vel, "life": random.randint(20, 30)})

    def update_hit_particles(self):
        for p in self.hit_particles:
            p["pos"] += p["vel"]
            p["vel"] *= 0.80
            p["life"] -= 1
        self.hit_particles = [p for p in self.hit_particles if p["life"] > 0]

    def update_shake(self):
        if self.shake_timer > 0:
            self.shake_timer -= 1
            self.shake_offset = Vector2(
                random.uniform(-1, 1), random.uniform(-1, 1)
            ) * self.shake_strength
        else:
            self.shake_offset = Vector2(0, 0)

    def shake_camera(self, strength, frames):
        self.shake_timer = frames
        self.shake_strength = strength

    def user_skater(self):
        for skater in self.left_team:
            if skater.is_user:
                return skater
        return self.left_team[0]

    def step(self, dt_frames=1):
        """Advance the simulation by one tick. Returns True if a goal/period/game event happened."""
        if self.state == "SHOOTOUT":
            return self.step_shootout()
        if self.state != "PLAYING":
            return False

        if self.message_timer > 0:
            self.message_timer -= 1
        if self.commentary_timer > 0:
            self.commentary_timer -= 1

        if self.goal_replay_timer > 0:
            self.goal_replay_timer -= 1
            # quick push-in over the first third of the window, then hold
            progress = 1.0 - (self.goal_replay_timer / GOAL_REPLAY_FRAMES)
            self.zoom_scale = 1.0 + 0.35 * min(progress * 3, 1.0)
            self.update_sprays()
            self.update_hit_particles()
            self.update_shake()
            if self.goal_replay_timer == 0:
                if self.ot_winner is not None:
                    # golden goal in overtime ends the match outright
                    self.ot_winner = None
                    self.goal_replay_team = None
                    self.zoom_scale = 1.0
                    self.enter_state("GAME_OVER")
                else:
                    self.reset_positions(self.goal_replay_team)
                    self.goal_replay_team = None
                    self.zoom_scale = 1.0
            return True

        keys = pygame.key.get_pressed()
        move = Vector2(0, 0)
        if keys[pygame.K_LEFT] or keys[pygame.K_a]:
            move.x -= 1
        if keys[pygame.K_RIGHT] or keys[pygame.K_d]:
            move.x += 1
        if keys[pygame.K_UP] or keys[pygame.K_w]:
            move.y -= 1
        if keys[pygame.K_DOWN] or keys[pygame.K_s]:
            move.y += 1

        sprint_held = keys[pygame.K_LSHIFT] or keys[pygame.K_RSHIFT]
        # defensive strafing: hold Ctrl to keep facing the puck while moving freely in
        # any direction - lets you shadow a puck carrier sideways without turning away.
        strafe_held = keys[pygame.K_LCTRL] or keys[pygame.K_RCTRL]

        move += self.touch_move
        sprint_held = sprint_held or self.touch_sprint

        # gamepad (if plugged in): stick/D-pad moves, buttons act on press
        pad_move, pad_sprint, pad_actions = self._poll_gamepad()
        move += pad_move
        sprint_held = sprint_held or pad_sprint

        user = self.user_skater()
        strafe_target = self.puck.pos if strafe_held else None
        user.update_movement(move, sprint=sprint_held, strafe_target=strafe_target)
        self.camera.follow(user.pos, user.facing, self.puck.pos)
        for action in pad_actions:
            if action == "shoot":
                self.user_shoot()
            elif action == "pass":
                self.user_pass()
            elif action == "deke":
                self.user_deke()
            elif action == "check":
                self.user_check()
            elif action == "pause":
                self.enter_state("PAUSED")
        if user.spray_trigger:
            self.spawn_spray(user)

        for skater in self.all_skaters:
            if skater.is_user:
                continue
            own_goal_x = RINK_LEFT if skater.team == "left" else RINK_RIGHT
            opp_goal_x = RINK_RIGHT if skater.team == "left" else RINK_LEFT
            mv = ai_move_vector(skater, self.puck, self.all_skaters, own_goal_x, opp_goal_x)
            # defenders shadow the puck carrier sideways instead of turning to chase it head-on
            ai_strafe_target = (
                self.puck.pos
                if (not skater.is_goalie and self.puck.carrier is not None and self.puck.carrier.team != skater.team)
                else None
            )
            ai_sprint = (
                not skater.is_goalie
                and mv.length_squared() > 0
                and (self.puck.carrier is None or self.puck.carrier.team != skater.team)
                and random.random() < 0.4
            )
            skater.update_movement(mv, sprint=ai_sprint, strafe_target=ai_strafe_target)
            if skater.spray_trigger:
                self.spawn_spray(skater)

            if (
                not skater.is_goalie
                and skater.deke_cooldown == 0
                and self.puck.carrier is skater
                and random.random() < 0.01
            ):
                skater.try_deke()

            if (
                not skater.is_goalie
                and self.puck.carrier is skater
                and skater.shoot_cooldown == 0
                and abs(skater.pos.x - opp_goal_x) < 260
                and random.random() < self.difficulty_settings()["ai_shoot_chance"]
            ):
                resolve_shoot(skater, self.puck, opp_goal_x)
                self.sounds["shoot"].play()

            if (
                not skater.is_goalie
                and skater.check_cooldown == 0
                and self.puck.carrier is not None
                and self.puck.carrier.team != skater.team
                and random.random() < self.difficulty_settings()["ai_check_chance"]
            ):
                nearest_opp = min(
                    (s for s in self.all_skaters if s.team != skater.team and not s.is_goalie),
                    key=lambda s: (s.pos - skater.pos).length(),
                    default=None,
                )
                if nearest_opp is not None and (nearest_opp.pos - skater.pos).length() < CHECK_RADIUS:
                    if resolve_check(skater, nearest_opp, self.puck):
                        self.spawn_hit_particles((skater.pos + nearest_opp.pos) / 2)
                        self.shake_camera(4, 10)
                        self.sounds["check"].play()

        resolve_skater_collisions(self.all_skaters)

        # puck possession: a single skater nearby grabs it instantly, but if 2+ opposing
        # skaters are both right on it (boards/net-front scrum), it's a contested battle.
        if self.puck.carrier is None and self.puck.cooldown == 0:
            contestants = [
                skater for skater in self.all_skaters
                if not skater.is_goalie and (skater.pos - self.puck.pos).length() < PICKUP_RADIUS
            ]
            teams_present = {s.team for s in contestants}
            if len(contestants) == 1:
                self.puck.carrier = contestants[0]
                self.puck.save_rolled = True
            elif len(teams_present) >= 2:
                winner = resolve_puck_battle(contestants, self.puck)
                if winner is not None:
                    self.puck.carrier = winner
                    self.puck.save_rolled = True
            elif contestants:
                # several teammates on it together with no opponent contesting - no battle needed
                self.puck.carrier = contestants[0]
                self.puck.save_rolled = True


        # steal check
        if self.puck.carrier is not None and self.puck.carrier.deke_timer == 0:
            carrier = self.puck.carrier
            for skater in self.all_skaters:
                if skater is carrier or skater.team == carrier.team or skater.is_goalie:
                    continue
                if (skater.pos - carrier.pos).length() < STEAL_RADIUS:
                    if random.random() < skater.steal * 0.05:
                        self.puck.carrier = None
                        self.puck.vel = (carrier.pos - skater.pos).normalize() * 3 if (carrier.pos - skater.pos).length() > 0 else Vector2(0, 0)
                        self.puck.cooldown = PUCK_COOLDOWN_FRAMES

        # goalie save: one probabilistic roll per shot, not a guaranteed block every frame
        if self.puck.carrier is None and not self.puck.save_rolled:
            for skater in self.all_skaters:
                if skater.is_goalie and (skater.pos - self.puck.pos).length() < skater.radius + self.puck.radius + 4:
                    self.puck.save_rolled = True
                    if random.random() < self.difficulty_settings()["goalie_save"]:
                        clear_dir = Vector2(1, random.uniform(-0.4, 0.4)) if skater.team == "left" else Vector2(-1, random.uniform(-0.4, 0.4))
                        self.puck.vel = clear_dir.normalize() * 6
                        self.puck.cooldown = PUCK_COOLDOWN_FRAMES
                        self.sounds["hit"].play()
                    break

        self.update_sprays()
        self.update_hit_particles()
        self.update_shake()
        goal = self.puck.update()

        event_happened = False
        if goal:
            self.score[goal] += 1
            self.message = f"GOAL! {'You' if goal == 'left' else 'CPU'} score!"
            self.message_timer = FPS * 2
            self.sounds["whistle"].play()
            self.sounds["goal_horn"].play()
            self.sounds["crowd_cheer"].play()
            self.goal_replay_team = goal
            self.goal_replay_timer = GOAL_REPLAY_FRAMES
            if self.period == 4:
                self.ot_winner = goal  # golden goal: match ends after the replay
            self.commentator.goal_async(goal, self.score["left"], self.score["right"],
                                        self._commentary_setter(FPS * 4))
            # faceoff reset and clock countdown are deferred until the replay
            # window finishes (see the goal_replay_timer branch above)
            return True

        self.time_left -= dt_frames
        if self.time_left <= 0:
            self.sounds["whistle"].play()
            if self.period < 3:
                self.period += 1
                self.time_left = PERIOD_SECONDS * FPS
                self.reset_positions(None)
            elif self.score["left"] != self.score["right"]:
                self.enter_state("GAME_OVER")
            elif self.period == 3:
                # tied after 3 periods: golden-goal overtime
                self.period = 4
                self.time_left = OT_SECONDS * FPS
                self.message = "OVERTIME - next goal wins!"
                self.message_timer = FPS * 3
                self.reset_positions(None)
            else:
                # overtime ended still tied: best-of-3 shootout
                self.start_shootout()
            event_happened = True

        return event_happened

    # ---------- overtime/shootout tie-breaker ----------
    def start_shootout(self):
        self.shootout = {"round": 1, "you": 0, "cpu": 0, "phase": "you",
                         "timer": 0, "shot_taken": False, "resolved": False,
                         "cpu_wait": 0}
        self.enter_state("SHOOTOUT")
        self.setup_shootout_attempt("you")

    def setup_shootout_attempt(self, phase):
        """Fresh spots for one shootout attempt. Only the shooter, the goalie
        and the puck matter; everyone else waits at the blue line."""
        self.left_team, self.right_team = make_teams(self.user_stats, self.difficulty)
        self.all_skaters = self.left_team + self.right_team
        self.puck = Puck()
        so = self.shootout
        if phase == "you":
            shooter = self.user_skater()
            shooter.pos = Vector2(WIDTH / 2, HEIGHT / 2)
            shooter.facing = Vector2(1, 0)
        else:
            shooter = self.right_team[0]
            shooter.pos = Vector2(RINK_RIGHT - 260, HEIGHT / 2)
            shooter.facing = Vector2(-1, 0)
        shooter.vel = Vector2(0, 0)
        self.puck.carrier = shooter
        self.puck.pos = shooter.pos + shooter.facing * (shooter.radius + self.puck.radius + 2)
        for s in self.all_skaters:
            if s is shooter or s.is_goalie:
                continue
            s.pos = Vector2(WIDTH / 2, RINK_TOP + 30 if s.pos.y < HEIGHT / 2 else RINK_BOTTOM - 30)
            s.vel = Vector2(0, 0)
        so["phase"] = phase
        so["timer"] = FPS * 8  # 8 seconds to take the shot
        so["shot_taken"] = False
        so["resolved"] = False
        so["cpu_wait"] = 0
        self.message = "Your shot - Space to shoot!" if phase == "you" else "CPU shot..."
        self.message_timer = FPS * 2

    def step_shootout(self):
        so = self.shootout
        if so is None:
            return False
        if so["resolved"]:
            so["timer"] -= 1
            if so["timer"] <= 0:
                self._advance_shootout()
            return True
        so["timer"] -= 1
        if so["timer"] <= 0 and not so["shot_taken"]:
            self._resolve_shootout_attempt(scored=False, timed_out=True)
            return True

        if so["phase"] == "you":
            keys = pygame.key.get_pressed()
            move = Vector2(0, 0)
            if keys[pygame.K_LEFT] or keys[pygame.K_a]:
                move.x -= 1
            if keys[pygame.K_RIGHT] or keys[pygame.K_d]:
                move.x += 1
            if keys[pygame.K_UP] or keys[pygame.K_w]:
                move.y -= 1
            if keys[pygame.K_DOWN] or keys[pygame.K_s]:
                move.y += 1
            pad_move, pad_sprint, pad_actions = self._poll_gamepad()
            move += pad_move
            user = self.user_skater()
            user.update_movement(move, sprint=keys[pygame.K_LSHIFT] or keys[pygame.K_RSHIFT] or pad_sprint)
            self.camera.follow(user.pos, user.facing, self.puck.pos)
            for action in pad_actions:
                if action == "shoot":
                    self.user_shoot()
        else:
            shooter = self.right_team[0]
            if not so["shot_taken"]:
                so["cpu_wait"] += 1
                shooter.update_movement(Vector2(RINK_LEFT, HEIGHT / 2) - shooter.pos)
                self.camera.follow(shooter.pos, shooter.facing, self.puck.pos)
                if so["cpu_wait"] >= FPS:
                    resolve_shoot(shooter, self.puck, RINK_LEFT)
                    so["shot_taken"] = True
                    self.sounds["shoot"].play()

        for team, own_x in ((self.left_team, RINK_LEFT), (self.right_team, RINK_RIGHT)):
            goalie = next(s for s in team if s.is_goalie)
            opp_x = RINK_RIGHT if own_x == RINK_LEFT else RINK_LEFT
            goalie.update_movement(ai_move_vector(goalie, self.puck, self.all_skaters, own_x, opp_x))

        if self.puck.carrier is None and not self.puck.save_rolled:
            for skater in self.all_skaters:
                if skater.is_goalie and (skater.pos - self.puck.pos).length() < skater.radius + self.puck.radius + 4:
                    self.puck.save_rolled = True
                    if random.random() < self.difficulty_settings()["goalie_save"]:
                        clear_dir = Vector2(1, random.uniform(-0.4, 0.4)) if skater.team == "left" else Vector2(-1, random.uniform(-0.4, 0.4))
                        self.puck.vel = clear_dir.normalize() * 6
                        self.puck.cooldown = PUCK_COOLDOWN_FRAMES
                        self.sounds["hit"].play()
                    break

        goal = self.puck.update()
        if goal:
            # "left" = left team scored on the right net (your shot);
            # "right" = right team scored on the left net (CPU shot)
            scored = (goal == "left") if so["phase"] == "you" else (goal == "right")
            self._resolve_shootout_attempt(scored=scored)
            return True
        if so["shot_taken"] and self.puck.carrier is None and self.puck.vel.length() < 0.3:
            self._resolve_shootout_attempt(scored=False)  # saved / stopped: no goal
        return True

    def _resolve_shootout_attempt(self, scored, timed_out=False):
        so = self.shootout
        if so["resolved"]:
            return
        so["resolved"] = True
        so["timer"] = FPS * 2  # 2s to read the result before the next attempt
        if scored:
            if so["phase"] == "you":
                so["you"] += 1
            else:
                so["cpu"] += 1
            self.message = "SHOOTOUT GOAL!"
            self.sounds["goal_horn"].play()
            self.sounds["crowd_cheer"].play()
        else:
            self.message = "Out of time - no goal." if timed_out else "No goal."
            self.sounds["whistle"].play()
        self.message_timer = FPS * 2

    def _advance_shootout(self):
        so = self.shootout
        if so["phase"] == "you":
            self.setup_shootout_attempt("cpu")
            return
        so["round"] += 1
        played_rounds = so["round"] - 1
        if played_rounds >= SHOOTOUT_ROUNDS and so["you"] != so["cpu"]:
            self.enter_state("GAME_OVER")
            return
        self.setup_shootout_attempt("you")

    def final_winner(self):
        """'left' / 'right' / None. Regulation score decides, else shootout."""
        if self.score["left"] != self.score["right"]:
            return "left" if self.score["left"] > self.score["right"] else "right"
        if self.shootout and self.shootout["you"] != self.shootout["cpu"]:
            return "left" if self.shootout["you"] > self.shootout["cpu"] else "right"
        return None

    # ---------- gamepad ----------
    def _poll_gamepad(self):
        """Returns (move Vector2, sprint bool, [actions pressed this frame]).
        A = shoot, X = pass, B = deke, Y = check, LB/RB = sprint, Start = pause.
        No gamepad plugged in -> empty move, no actions, never an error."""
        move = Vector2(0, 0)
        sprint = False
        actions = []
        joy = self.joystick
        if joy is None:
            if pygame.joystick.get_count() > 0:
                joy = pygame.joystick.Joystick(0)
                joy.init()
                self.joystick = joy
            else:
                return move, sprint, actions
        dead = 0.25
        ax, ay = joy.get_axis(0), joy.get_axis(1)
        if abs(ax) > dead:
            move.x += ax
        if abs(ay) > dead:
            move.y += ay
        hx, hy = joy.get_hat(0)
        move.x += hx
        move.y -= hy
        sprint = bool(joy.get_button(4) or joy.get_button(5))
        pressed = {i for i in range(joy.get_numbuttons()) if joy.get_button(i)}
        new = pressed - self._prev_pad_buttons
        self._prev_pad_buttons = pressed
        if 0 in new:
            actions.append("shoot")
        if 2 in new:
            actions.append("pass")
        if 1 in new:
            actions.append("deke")
        if 3 in new:
            actions.append("check")
        if 7 in new:
            actions.append("pause")
        return move, sprint, actions

    def user_shoot(self):
        user = self.user_skater()
        if self.puck.carrier is user and user.shoot_cooldown == 0:
            resolve_shoot(user, self.puck, RINK_RIGHT)
            self.sounds["shoot"].play()

    def user_pass(self):
        """Pass to the teammate furthest up-ice (toward the goal you attack),
        leading them slightly so the puck arrives where they are going."""
        user = self.user_skater()
        if self.puck.carrier is not user:
            return
        teammates = [s for s in self.left_team if s is not user and not s.is_goalie]
        if not teammates:
            return
        target = max(teammates, key=lambda s: s.pos.x)
        lead = target.pos + target.vel * 6
        direction = lead - self.puck.pos
        if direction.length_squared() == 0:
            return
        self.puck.carrier = None
        self.puck.vel = direction.normalize() * 9
        self.puck.cooldown = PUCK_COOLDOWN_FRAMES
        user.shoot_cooldown = 15

    def switch_control(self):
        """Switch control to the teammate (not the goalie) nearest the puck;
        the skater you were controlling becomes CPU. Only when you do not
        have the puck - switching mid-carry would give the puck away."""
        if self.puck.carrier is not None and self.puck.carrier.is_user:
            return
        user = self.user_skater()
        candidates = [s for s in self.left_team if s is not user and not s.is_goalie]
        if not candidates:
            return
        new_user = min(candidates, key=lambda s: (s.pos - self.puck.pos).length())
        user.is_user = False
        user.label = "CPU"
        new_user.is_user = True
        new_user.label = "YOU"
        self.message = "Switched skater!"
        self.message_timer = FPS

    def user_deke(self):
        self.user_skater().try_deke()

    def user_check(self):
        user = self.user_skater()
        nearest = None
        nearest_dist = CHECK_RADIUS
        for skater in self.all_skaters:
            if skater.team == user.team or skater.is_goalie:
                continue
            dist = (skater.pos - user.pos).length()
            if dist < nearest_dist:
                nearest = skater
                nearest_dist = dist
        if nearest is not None:
            if resolve_check(user, nearest, self.puck):
                self.spawn_hit_particles((user.pos + nearest.pos) / 2)
                self.shake_camera(4, 10)
                self.sounds["check"].play()

    def _touch_button_positions(self):
        cx, cy = TOUCH_BUTTON_CLUSTER
        return {name: (cx + dx, cy + dy) for name, (dx, dy) in TOUCH_BUTTONS.items()}

    def _press_touch_button(self, name):
        if self.state != "PLAYING":
            return
        if name == "shoot":
            self.user_shoot()
        elif name == "deke":
            self.user_deke()
        elif name == "check":
            self.user_check()
        elif name == "sprint":
            self.touch_sprint = True

    def handle_touch_start(self, touch_id, pos):
        if self.state == "TITLE":
            self.enter_state("PLAYING")
            return
        if self.state == "GAME_OVER":
            self.start_new_game()
            return
        if touch_id == "mouse" and not self.touch_enabled:
            return  # on-screen touch controls live only in the browser build
        x, y = pos
        jx, jy = TOUCH_JOYSTICK_CENTER
        if (x - jx) ** 2 + (y - jy) ** 2 <= (TOUCH_JOYSTICK_RADIUS * 1.6) ** 2:
            self.active_touches[touch_id] = "joystick"
            self.touch_move = Vector2(0, 0)
            return
        for name, (bx, by) in self._touch_button_positions().items():
            if (x - bx) ** 2 + (y - by) ** 2 <= TOUCH_BUTTON_RADIUS ** 2:
                self.active_touches[touch_id] = name
                self._press_touch_button(name)
                return

    def handle_touch_drag(self, touch_id, pos):
        if self.active_touches.get(touch_id) != "joystick":
            return
        jx, jy = TOUCH_JOYSTICK_CENTER
        delta = Vector2(pos[0] - jx, pos[1] - jy)
        if delta.length() > TOUCH_JOYSTICK_RADIUS:
            delta.scale_to_length(TOUCH_JOYSTICK_RADIUS)
        self.touch_move = delta / TOUCH_JOYSTICK_RADIUS

    def handle_touch_end(self, touch_id):
        held = self.active_touches.pop(touch_id, None)
        if held == "joystick":
            self.touch_move = Vector2(0, 0)
        elif held == "sprint":
            self.touch_sprint = False

    def draw_touch_controls(self):
        jx, jy = TOUCH_JOYSTICK_CENTER
        base = pygame.Surface((TOUCH_JOYSTICK_RADIUS * 2, TOUCH_JOYSTICK_RADIUS * 2), pygame.SRCALPHA)
        pygame.draw.circle(base, (255, 255, 255, 60), (TOUCH_JOYSTICK_RADIUS, TOUCH_JOYSTICK_RADIUS), TOUCH_JOYSTICK_RADIUS)
        pygame.draw.circle(base, (255, 255, 255, 130), (TOUCH_JOYSTICK_RADIUS, TOUCH_JOYSTICK_RADIUS), TOUCH_JOYSTICK_RADIUS, 2)
        self.screen.blit(base, (jx - TOUCH_JOYSTICK_RADIUS, jy - TOUCH_JOYSTICK_RADIUS))

        knob_r = TOUCH_JOYSTICK_RADIUS * 0.4
        knob = pygame.Surface((knob_r * 2, knob_r * 2), pygame.SRCALPHA)
        pygame.draw.circle(knob, (255, 255, 255, 190), (knob_r, knob_r), knob_r)
        knob_cx = jx + self.touch_move.x * TOUCH_JOYSTICK_RADIUS * 0.6
        knob_cy = jy + self.touch_move.y * TOUCH_JOYSTICK_RADIUS * 0.6
        self.screen.blit(knob, (knob_cx - knob_r, knob_cy - knob_r))

        labels = {"shoot": "SHOOT", "deke": "DEKE", "check": "CHECK", "sprint": "SPR"}
        pressed_names = set(self.active_touches.values())
        pulse = 0.5 + 0.5 * abs(math.sin(pygame.time.get_ticks() / 220.0))
        for name, (bx, by) in self._touch_button_positions().items():
            pressed = name in pressed_names
            if pressed:
                # soft pulsing aura behind the button while held, same layered-alpha
                # approach as the puck-carrier aura - drawn first so the button sits on top
                glow_r = int(TOUCH_BUTTON_RADIUS * 1.6)
                glow = pygame.Surface((glow_r * 2, glow_r * 2), pygame.SRCALPHA)
                for mult, base_alpha in ((1.0, 40), (0.7, 70), (0.45, 100)):
                    a = int(base_alpha * (0.6 + 0.4 * pulse))
                    pygame.draw.circle(glow, (*GOLD, a), (glow_r, glow_r), max(1, int(glow_r * mult)))
                self.screen.blit(glow, (bx - glow_r, by - glow_r))
            alpha = 170 if pressed else 80
            btn = pygame.Surface((TOUCH_BUTTON_RADIUS * 2, TOUCH_BUTTON_RADIUS * 2), pygame.SRCALPHA)
            pygame.draw.circle(btn, (*GOLD, alpha), (TOUCH_BUTTON_RADIUS, TOUCH_BUTTON_RADIUS), TOUCH_BUTTON_RADIUS)
            pygame.draw.circle(btn, (255, 255, 255, 180), (TOUCH_BUTTON_RADIUS, TOUCH_BUTTON_RADIUS), TOUCH_BUTTON_RADIUS, 2)
            self.screen.blit(btn, (bx - TOUCH_BUTTON_RADIUS, by - TOUCH_BUTTON_RADIUS))
            label = self.small_font.render(labels[name], True, WHITE)
            self.screen.blit(label, label.get_rect(center=(bx, by)))

    def proj(self, world_pos):
        result = self.camera.project(world_pos)
        if result is None:
            return None
        screen_x, screen_y, scale, depth = result
        screen_x += self.shake_offset.x
        screen_y += self.shake_offset.y
        scale *= self.zoom_scale
        return screen_x, screen_y, scale, depth

    def build_crowd_texture(self):
        crowd_texture = pygame.Surface((WIDTH, HORIZON_Y), pygame.SRCALPHA)

        # grim arena backdrop: dark bruise-purple up top fading toward a sickly
        # toxic-green near the horizon - stays dark/moody throughout rather than
        # brightening into a sky, so it reads as an ominous indoor arena
        for i in range(HORIZON_Y):
            t = i / HORIZON_Y
            shade = (int(22 + 10 * t), int(10 + 22 * t), int(30 - 14 * t))
            pygame.draw.line(crowd_texture, shade, (0, i), (WIDTH, i))
        for sx in range(0, WIDTH, 26):
            pygame.draw.rect(crowd_texture, (40, 30, 42), (sx, HORIZON_Y - 55, 16, 55))

        # a handful of sections flicker with a dim torch-like red/green glow,
        # blended over the section color rather than replacing it outright
        flicker_sx = random.sample(range(0, WIDTH, 26), k=min(6, WIDTH // 26))
        for sx in flicker_sx:
            glow_color = (200, 40, 40) if random.random() < 0.5 else (60, 180, 70)
            glow = pygame.Surface((16, 55), pygame.SRCALPHA)
            glow.fill((*glow_color, 90))
            crowd_texture.blit(glow, (sx, HORIZON_Y - 55))

        base_hues = [
            (90, 200, 70),    # toxic green
            (100, 50, 130),   # bruise purple
            (190, 185, 165),  # bone
            (150, 20, 25),    # blood red
        ]
        for _ in range(300):
            x = random.randint(0, WIDTH - 2)
            y = random.randint(0, HORIZON_Y - HORIZON_Y // 3)
            r, g, b = random.choice(base_hues)
            jitter = random.randint(-15, 15)
            color = (
                clamp(r + jitter, 0, 255),
                clamp(g + jitter, 0, 255),
                clamp(b + jitter, 0, 255),
            )
            pygame.draw.rect(crowd_texture, color, (x, y, 2, 3))

        return crowd_texture

    def draw_rink(self):
        self.screen.fill((8, 9, 16))

        # crowd/arena backdrop above the horizon for atmosphere - pre-rendered once and
        # reused every frame (same lesson as the ice glow: a per-pixel/per-dot loop here
        # would be a fixed per-frame cost even though the crowd never moves or changes)
        if not hasattr(self, "_crowd_texture"):
            self._crowd_texture = self.build_crowd_texture()
        self.screen.blit(self._crowd_texture, (0, 0))

        # ice stretching from the horizon to the bottom of the screen
        ice_rect = pygame.Rect(0, HORIZON_Y, WIDTH, HEIGHT - HORIZON_Y)
        for i in range(ice_rect.height):
            t = i / ice_rect.height
            shade = (int(ICE[0] - 55 * (1 - t)), int(ICE[1] - 45 * (1 - t)), int(ICE[2] - 35 * (1 - t)))
            pygame.draw.line(self.screen, shade, (0, HORIZON_Y + i), (WIDTH, HORIZON_Y + i))
        pygame.draw.line(self.screen, (230, 235, 245), (0, HORIZON_Y), (WIDTH, HORIZON_Y), 2)

        # subtle diagonal scratch texture on the ice
        for sx in range(0, WIDTH, 20):
            for sy in range(HORIZON_Y, HEIGHT, 20):
                if (sx + (sy - HORIZON_Y)) % 40 == 0:
                    pygame.draw.line(self.screen, (225, 235, 250), (sx, sy), (sx + 10, sy + 10))

        # soft radial light-reflection gradient, pre-rendered once and reused every frame
        if not hasattr(self, "_ice_glow"):
            glow_h = HEIGHT - HORIZON_Y
            glow = pygame.Surface((WIDTH, glow_h), pygame.SRCALPHA)
            center = (WIDTH // 2, glow_h // 3)
            radius = min(WIDTH, glow_h) // 2
            for r in range(radius, 0, -4):
                alpha = int(28 * (1 - r / radius))
                pygame.draw.circle(glow, (255, 255, 255, alpha), center, r)
            self._ice_glow = glow
        self.screen.blit(self._ice_glow, (0, HORIZON_Y))

        self.draw_ground_polyline(RINK_TOP, BOARD, 4)
        self.draw_ground_polyline(RINK_BOTTOM, BOARD, 4)

        center_y_world = HEIGHT / 2
        blue_x_left = RINK_LEFT + (WIDTH / 2 - RINK_LEFT) * 0.62
        blue_x_right = RINK_RIGHT - (RINK_RIGHT - WIDTH / 2) * 0.62

        self.draw_ground_segment((blue_x_left, RINK_TOP), (blue_x_left, RINK_BOTTOM), BLUE, 4)
        self.draw_ground_segment((blue_x_right, RINK_TOP), (blue_x_right, RINK_BOTTOM), BLUE, 4)
        self.draw_ground_segment((WIDTH / 2, RINK_TOP), (WIDTH / 2, RINK_BOTTOM), RED, 3)

        p = self.proj((WIDTH / 2, center_y_world))
        if p:
            sx, sy, scale, _ = p
            pygame.draw.ellipse(self.screen, RED, (sx - 52 * scale, sy - 20 * scale, 104 * scale, 40 * scale), max(1, int(2 * scale)))

        for fx in (RINK_LEFT + 90, blue_x_left + 60, blue_x_right - 60, RINK_RIGHT - 90):
            for fy in (center_y_world - 110, center_y_world + 110):
                dp = self.proj((fx, fy))
                if dp:
                    sx, sy, scale, _ = dp
                    pygame.draw.circle(self.screen, RED, (int(sx), int(sy)), max(1, int(5 * scale)))

        self.draw_goal_billboard(RINK_LEFT, TEAM_HOME_LIGHT)
        self.draw_goal_billboard(RINK_RIGHT, TEAM_AWAY_LIGHT)

    def draw_ground_polyline(self, world_y, color, width):
        points = []
        for wx in range(RINK_LEFT - 40, RINK_RIGHT + 41, 16):
            p = self.proj((wx, world_y))
            if p:
                points.append((p[0], p[1]))
        if len(points) >= 2:
            pygame.draw.lines(self.screen, color, False, points, width)

    def draw_ground_segment(self, world_a, world_b, color, width):
        pa = self.proj(world_a)
        pb = self.proj(world_b)
        if pa and pb:
            pygame.draw.line(self.screen, color, (pa[0], pa[1]), (pb[0], pb[1]), width)

    def draw_goal_billboard(self, goal_x, net_color):
        center_y = HEIGHT / 2
        p = self.proj((goal_x, center_y))
        if not p:
            return
        sx, sy, scale, _ = p
        if scale <= 0.01:
            return
        width_px = GOAL_HEIGHT * scale
        height_px = 46 * scale
        rect = pygame.Rect(0, 0, width_px, height_px)
        rect.midbottom = (sx, sy)
        pygame.draw.rect(self.screen, GOAL_COLOR, rect, width=max(1, int(3 * scale)))
        for gy in range(int(rect.top) + 6, int(rect.bottom), max(2, int(14 * scale))):
            pygame.draw.line(self.screen, (120, 120, 130), (rect.left, gy), (rect.right, gy), 1)
        crease = pygame.Surface((max(1, int(width_px)), max(1, int(height_px * 0.5))), pygame.SRCALPHA)
        pygame.draw.ellipse(crease, (*net_color, 70), crease.get_rect())
        self.screen.blit(crease, (rect.left, rect.bottom - crease.get_height() // 2))

    def draw_hud(self):
        panel = pygame.Surface((WIDTH, 70), pygame.SRCALPHA)
        for y in range(70):
            t = y / 70
            shade = int(10 + 14 * (1 - t))
            pygame.draw.line(panel, (shade, shade + 2, shade + 10, 210), (0, y), (WIDTH, y))
        self.screen.blit(panel, (0, 0))

        you_label = self.big_font.render(str(self.score["left"]), True, TEAM_HOME)
        cpu_label = self.big_font.render(str(self.score["right"]), True, TEAM_AWAY)
        dash = self.big_font.render("-", True, WHITE)
        self.screen.blit(self.font.render("YOU", True, TEAM_HOME), (WIDTH / 2 - 150, 24))
        self.screen.blit(you_label, (WIDTH / 2 - 100, 14))
        self.screen.blit(dash, (WIDTH / 2 - 8, 14))
        self.screen.blit(cpu_label, (WIDTH / 2 + 30, 14))
        self.screen.blit(self.font.render("CPU", True, TEAM_AWAY), (WIDTH / 2 + 80, 24))

        if self.state == "SHOOTOUT" and self.shootout:
            period_text = "SHOOTOUT"
            seconds = max(0, self.shootout["timer"] // FPS)
        else:
            period_text = {1: "1st", 2: "2nd", 3: "3rd", 4: "OT"}[self.period]
            seconds = max(0, self.time_left // FPS)
        clock_rect = pygame.Rect(16, 10, 90, 34)
        pygame.draw.rect(self.screen, (4, 5, 10), clock_rect, border_radius=4)
        pygame.draw.rect(self.screen, (90, 95, 110), clock_rect, 1, border_radius=4)
        self.screen.blit(self.font.render(period_text, True, GOLD), (20, 14))
        self.screen.blit(self.font.render(f"{seconds:02d}s", True, WHITE), (20, 38))
        self.screen.blit(self.small_font.render(self.difficulty, True, GOLD), (20, 50))

        for p in range(1, 5):  # 1st/2nd/3rd + OT dot
            color = GOLD if p <= self.period else (70, 70, 80)
            pygame.draw.circle(self.screen, (0, 0, 0), (150 + p * 16, 25), 6, 1)
            pygame.draw.circle(self.screen, color, (150 + p * 16, 25), 5)

        carrier = self.puck.carrier
        if carrier:
            who = "You" if carrier.is_user else ("Your team" if carrier.team == "left" else "CPU")
            poss = self.font.render(f"Puck: {who}", True, (200, 200, 210))
            self.screen.blit(poss, (WIDTH - poss.get_width() - 20, 24))

        if self.message_timer > 0:
            alpha = clamp(int(255 * self.message_timer / (FPS * 2)), 0, 255)
            label = self.big_font.render(self.message, True, GOLD)
            label.set_alpha(alpha)
            label_rect = label.get_rect(center=(WIDTH / 2, HEIGHT / 2 - 60))
            # a dark backing panel so the gold text stays readable against a
            # close-up skater jersey (same gold) or bright ice behind it
            backing = pygame.Surface((label_rect.width + 40, label_rect.height + 20), pygame.SRCALPHA)
            backing.fill((4, 5, 10, int(180 * alpha / 255)))
            self.screen.blit(backing, backing.get_rect(center=label_rect.center))
            self.screen.blit(label, label_rect)

        if self.commentary_timer > 0 and self.commentary:
            alpha = clamp(int(255 * self.commentary_timer / FPS), 0, 255)
            quip = self.font.render(self.commentary, True, WHITE)
            quip.set_alpha(alpha)
            quip_rect = quip.get_rect(center=(WIDTH / 2, HEIGHT / 2 - 12))
            backing = pygame.Surface((quip_rect.width + 28, quip_rect.height + 12), pygame.SRCALPHA)
            backing.fill((4, 5, 10, int(180 * alpha / 255)))
            self.screen.blit(backing, backing.get_rect(center=quip_rect.center))
            self.screen.blit(quip, quip_rect)

        self.draw_stamina_bar()

    def draw_stamina_bar(self):
        user = self.user_skater()
        bar_w, bar_h = 200, 14
        x, y = 20, HEIGHT - 32
        pct = user.stamina / 100.0
        pygame.draw.rect(self.screen, (30, 30, 35), (x, y, bar_w, bar_h), border_radius=5)
        if pct > 0.5:
            fill_color = (90, 210, 110)
        elif pct > 0.2:
            fill_color = (230, 190, 60)
        else:
            fill_color = (220, 70, 70)
        pygame.draw.rect(self.screen, fill_color, (x, y, int(bar_w * pct), bar_h), border_radius=5)
        pygame.draw.rect(self.screen, WHITE, (x, y, bar_w, bar_h), width=1, border_radius=5)
        label = self.small_font.render("STAMINA (Shift=sprint, E=deke, Ctrl=strafe, C=check)", True, (210, 210, 215))
        self.screen.blit(label, (x, y - 16))

    def draw_sprays(self):
        # ice spray kicked up by sharp turns/hard stops, sells the "digging an edge" feel.
        # Faded by blending toward the ice color (cheaper than per-particle alpha surfaces).
        for s in self.sprays:
            p = self.proj(s["pos"])
            if not p:
                continue
            sx, sy, scale, _ = p
            fade = clamp(s["life"] / 18, 0.0, 1.0)
            color = tuple(int(ICE[i] + (255 - ICE[i]) * fade) for i in range(3))
            end = (sx - s["vel"].x * scale, sy - s["vel"].y * scale)
            pygame.draw.line(self.screen, color, (sx, sy), end, max(1, int(2 * scale)))

    def draw_hit_particles(self):
        for h in self.hit_particles:
            p = self.proj(h["pos"])
            if not p:
                continue
            hx, hy, scale, _ = p
            color = (255, 230, 120)
            end = (hx - h["vel"].x * scale, hy - h["vel"].y * scale)
            pygame.draw.line(self.screen, color, (hx, hy), end, max(1, int(2 * scale)))

    def draw_shot_reticle(self):
        user = self.user_skater()
        if self.puck.carrier is not user or user.shoot_cooldown > 0:
            return
        goal_top = HEIGHT / 2 - GOAL_HEIGHT / 2 + 10
        goal_bottom = HEIGHT / 2 + GOAL_HEIGHT / 2 - 10
        aim_y = clamp(user.pos.y + user.facing.y * 150, goal_top, goal_bottom)
        p = self.proj((RINK_RIGHT, aim_y))
        if not p:
            return
        sx, sy, scale, _ = p
        size = clamp(14 * scale, 6, 60)
        color = GOLD
        for sign in (-1, 1):
            cy = sy + sign * size
            pygame.draw.line(self.screen, color, (sx - size, cy), (sx - size + size * 0.4, cy), 2)
            pygame.draw.line(self.screen, color, (sx + size, cy), (sx + size - size * 0.4, cy), 2)
            pygame.draw.line(self.screen, color, (sx - size, cy), (sx - size, cy - sign * size * 0.4), 2)
            pygame.draw.line(self.screen, color, (sx + size, cy), (sx + size, cy - sign * size * 0.4), 2)

    def draw_skaters_and_puck(self):
        # painter's algorithm: draw farthest-from-camera first so nearer things overlap correctly
        entities = [("skater", s) for s in self.all_skaters] + [("puck", self.puck)]
        projected = []
        for kind, obj in entities:
            p = self.proj(obj.pos)
            if p is None:
                continue
            sx, sy, scale, depth = p
            projected.append((depth, kind, obj, sx, sy, scale))
        projected.sort(key=lambda e: -e[0])

        for depth, kind, obj, sx, sy, scale in projected:
            if kind == "puck":
                trail_len = len(self.puck.trail)
                for i, trail_pos in enumerate(self.puck.trail):
                    trail_proj = self.proj(trail_pos)
                    if trail_proj is None:
                        continue
                    trail_sx, trail_sy, trail_scale, _ = trail_proj
                    taper = 0.3 + 0.5 * (i / max(trail_len - 1, 1))
                    self._draw_puck_billboard(trail_sx, trail_sy, trail_scale * taper)
                self._draw_puck_billboard(sx, sy, scale)
            else:
                self._draw_skater_billboard(obj, sx, sy, scale)

    def _draw_skater_billboard(self, skater, sx, sy, scale):
        if scale <= 0.01:
            return
        r_px = clamp(skater.radius * scale * 2.1, 1.5, 90)
        speed_ratio = clamp(skater.vel.length() / skater.speed if skater.speed else 0, 0, 1)

        # fading skate trail projected as small ground dots behind the skater
        if len(skater.trail) >= 2:
            for i in range(len(skater.trail) - 1):
                tp = self.proj(skater.trail[i])
                if not tp:
                    continue
                t = i / len(skater.trail)
                alpha = int(80 * t * speed_ratio)
                if alpha <= 2:
                    continue
                tsx, tsy, tscale, _ = tp
                dot_r = max(1, int(2 * tscale))
                trail_surf = pygame.Surface((dot_r * 2 + 2, dot_r * 2 + 2), pygame.SRCALPHA)
                pygame.draw.circle(trail_surf, (*skater.color[:3], alpha), (dot_r + 1, dot_r + 1), dot_r)
                self.screen.blit(trail_surf, (tsx - dot_r - 1, tsy - dot_r - 1))

        shadow = pygame.Surface((int(r_px * 2.6) + 4, int(r_px * 0.9) + 4), pygame.SRCALPHA)
        pygame.draw.ellipse(shadow, (0, 0, 0, 90), shadow.get_rect())
        self.screen.blit(shadow, (sx - shadow.get_width() / 2, sy - shadow.get_height() / 2))

        top_y = self._draw_human_figure(skater, sx, sy, r_px, scale, speed_ratio)

        if self.puck.carrier is skater:
            # soft pulsing team-colored aura behind a crisp gold ring, instead of a flat
            # white outline - layered on a separate SRCALPHA surface since pygame.draw
            # ignores alpha when drawn straight onto the opaque main screen surface
            pulse = 0.5 + 0.5 * abs(math.sin(pygame.time.get_ticks() / 260.0))
            glow_center = (sx, sy - r_px * 2.0)
            aura_color = TEAM_HOME if skater.team == "left" else TEAM_AWAY
            base_r = r_px * 1.5 + max(2, 4 * scale)
            glow_r = max(1, int(base_r * 1.15))  # just past the ring itself - a halo, not a blob
            glow_surf = pygame.Surface((glow_r * 2, glow_r * 2), pygame.SRCALPHA)
            for mult, alpha in ((1.0, 35), (0.75, 55), (0.5, 80)):
                a = int(alpha * (0.6 + 0.4 * pulse))
                pygame.draw.circle(glow_surf, (*aura_color, a), (glow_r, glow_r), max(1, int(glow_r * mult)))
            self.screen.blit(glow_surf, (glow_center[0] - glow_r, glow_center[1] - glow_r))
            pygame.draw.circle(self.screen, GOLD, glow_center, base_r * (0.95 + 0.1 * pulse), max(1, int(2 * scale)))

        if skater.label:
            tag = skater.label if skater.is_goalie else f"{skater.label} #{skater.jersey_number}"
            font = self.small_font if scale < 1.3 else self.font
            label = font.render(tag, True, WHITE)
            self.screen.blit(label, label.get_rect(center=(sx, top_y - 10)))
        if skater.is_user:
            # controlled-player marker: gold chevron above the head, so it is
            # obvious who you control after a turnover or faceoff
            marker_y = top_y - 16
            pygame.draw.polygon(self.screen, GOLD, [
                (sx, marker_y + 8), (sx - 7, marker_y - 2), (sx + 7, marker_y - 2)])
        if skater.sprinting:
            spark = self.small_font.render("*", True, GOLD)
            self.screen.blit(spark, (sx + r_px, sy - r_px * 3.4))

    def _draw_human_figure(self, skater, sx, sy, r_px, scale, speed_ratio):
        """Draws a stylized mutant skater (horned skull, spiked jersey, clawed stick hand,
        skating legs) as a screen-space billboard anchored at the ground point (sx, sy).
        Returns the head's top y (above the horns, so name tags clear them)."""
        color = GOLD if skater.is_user else skater.color
        outline_w = max(1, int(2 * scale))
        bone_color = (195, 195, 180)
        detailed = r_px > 4  # skip spike/claw/horn detail on tiny/distant billboards - a
        # colored blob at long range already reads fine, and this is per-skater-per-frame

        leg_len = r_px * 1.9
        torso_h = r_px * 1.9
        torso_w = r_px * 1.5
        head_r = r_px * 0.62

        hip_y = sy - leg_len
        shoulder_y = hip_y - torso_h
        head_cy = shoulder_y - head_r * 1.15

        # legs: alternate stride via a phase that advances with movement, for a skating look
        stride = math.sin(skater.stride_phase) if not skater.is_goalie else 0.0
        leg_spread = r_px * (0.55 + 0.35 * speed_ratio)
        foot_l = (sx - leg_spread * (1 + 0.5 * stride), sy)
        foot_r = (sx + leg_spread * (1 - 0.5 * stride), sy)
        pants_color = (35, 35, 40)
        leg_w = max(2, int(r_px * 0.42))
        pygame.draw.line(self.screen, pants_color, (sx, hip_y), foot_l, leg_w)
        pygame.draw.line(self.screen, pants_color, (sx, hip_y), foot_r, leg_w)
        pygame.draw.circle(self.screen, (15, 15, 18), foot_l, max(1, leg_w * 0.55))
        pygame.draw.circle(self.screen, (15, 15, 18), foot_r, max(1, leg_w * 0.55))

        # torso (jersey) with jagged shoulder spikes, drawn onto its own surface - sized
        # with headroom above the body rect so the spikes aren't clipped by the surface's
        # own edge - so the spikes rotate together with the torso when it tilts into turns
        spike_margin = torso_h * 0.22 if detailed else 0
        torso_surf = pygame.Surface((max(2, int(torso_w)), max(2, int(torso_h + spike_margin))), pygame.SRCALPHA)
        body_rect = pygame.Rect(0, spike_margin, torso_w, torso_h)
        pygame.draw.rect(torso_surf, color, body_rect, border_radius=max(1, int(torso_w * 0.3)))
        pygame.draw.rect(torso_surf, BLACK, body_rect, width=outline_w, border_radius=max(1, int(torso_w * 0.3)))
        if detailed:
            for spike_x in (torso_w * 0.15, torso_w * 0.5, torso_w * 0.85):
                pygame.draw.polygon(
                    torso_surf, bone_color,
                    [(spike_x - torso_w * 0.08, spike_margin), (spike_x + torso_w * 0.08, spike_margin), (spike_x, 0)],
                )
        tilt = skater.lean * 9
        rotated_torso = pygame.transform.rotate(torso_surf, tilt)
        # the extra headroom shifts the surface's own center above the body's true center -
        # offset back down by half the margin so the body still lines up with hip_y/shoulder_y
        torso_center = (sx, (hip_y + shoulder_y) / 2 + spike_margin / 2)
        self.screen.blit(rotated_torso, rotated_torso.get_rect(center=torso_center))

        # arm + clawed hand gripping the stick, angled toward the puck side
        stick_color = (90, 65, 40)
        shoulder_x_off = torso_w * 0.42
        arm_end = (sx + shoulder_x_off * 1.6, hip_y + leg_len * 0.1)
        pygame.draw.line(self.screen, color, (sx - shoulder_x_off, shoulder_y + torso_h * 0.2), arm_end, max(1, int(r_px * 0.28)))
        if detailed:
            claw_len = r_px * 0.35
            for claw_angle in (-30, 0, 30):
                tip = Vector2(claw_len, 0).rotate(claw_angle) + arm_end
                pygame.draw.line(self.screen, bone_color, arm_end, tip, max(1, int(r_px * 0.1)))
        stick_tip = (arm_end[0] + r_px * 0.9, sy - r_px * 0.1)
        pygame.draw.line(self.screen, stick_color, arm_end, stick_tip, max(1, int(r_px * 0.18)))

        # head: lumpy bone-colored skull instead of a human helmet, with two curved horns
        pygame.draw.circle(self.screen, bone_color, (sx, head_cy), head_r)
        pygame.draw.circle(self.screen, color, (sx, head_cy), head_r * 0.72)
        pygame.draw.circle(self.screen, BLACK, (sx, head_cy), head_r, outline_w)
        top_y = head_cy - head_r
        if detailed:
            for horn_side in (-1, 1):
                horn_base = Vector2(sx + horn_side * head_r * 0.55, head_cy - head_r * 0.6)
                horn_tip = Vector2(sx + horn_side * head_r * 1.1, head_cy - head_r * 1.3)
                horn_out = Vector2(horn_side * head_r * 0.22, 0)
                pygame.draw.polygon(self.screen, bone_color, [horn_base - horn_out, horn_base + horn_out, horn_tip])
            top_y = head_cy - head_r * 1.3

        return top_y

    def _draw_puck_billboard(self, sx, sy, scale):
        if scale <= 0.01:
            return
        r_px = clamp(self.puck.radius * scale * 1.8, 1.0, 40)
        shadow = pygame.Surface((int(r_px * 2.4) + 4, int(r_px * 1.2) + 4), pygame.SRCALPHA)
        pygame.draw.ellipse(shadow, (0, 0, 0, 100), shadow.get_rect())
        self.screen.blit(shadow, (sx - shadow.get_width() / 2, sy - shadow.get_height() / 2))
        pygame.draw.circle(self.screen, PUCK_COLOR, (sx, sy), r_px)
        pygame.draw.circle(self.screen, (70, 70, 75), (sx, sy), r_px, max(1, int(scale)))
        pygame.draw.circle(self.screen, (90, 90, 95), (sx - r_px * 0.3, sy - r_px * 0.3), max(1, r_px / 3))

    def _offscreen_arrow(self, world_pos, color, label):
        """Screen-edge arrow toward something the chase camera cannot show:
        the puck when it is off-screen/behind the camera, and the goal you
        are attacking when it is out of frame. Nothing is drawn while the
        target is already visible."""
        p = self.proj(world_pos)
        if p is not None and 24 <= p[0] <= WIDTH - 24 and 90 <= p[1] <= HEIGHT - 24:
            return
        if p is not None:
            dx, dy = p[0] - WIDTH / 2, p[1] - HEIGHT / 2
        else:
            rel = Vector2(world_pos) - self.camera.pos
            dx = rel.dot(self.camera.right())
            dy = -rel.dot(self.camera.forward)  # ahead -> up-screen, behind -> down
        if dx == 0 and dy == 0:
            return
        angle = math.atan2(dy, dx)
        cx = clamp(WIDTH / 2 + math.cos(angle) * (WIDTH / 2 - 60), 40, WIDTH - 40)
        cy = clamp(HEIGHT / 2 + math.sin(angle) * (HEIGHT / 2 - 70), 100, HEIGHT - 40)
        tip = (cx + math.cos(angle) * 18, cy + math.sin(angle) * 18)
        base1 = (cx + math.cos(angle + 2.6) * 13, cy + math.sin(angle + 2.6) * 13)
        base2 = (cx + math.cos(angle - 2.6) * 13, cy + math.sin(angle - 2.6) * 13)
        pygame.draw.polygon(self.screen, color, [tip, base1, base2])
        text = self.small_font.render(label, True, color)
        self.screen.blit(text, text.get_rect(center=(cx, cy + 28)))

    def draw_puck_arrow(self):
        self._offscreen_arrow(self.puck.pos, GOLD, "PUCK")
        self._offscreen_arrow((RINK_RIGHT, HEIGHT / 2), WHITE, "GOAL")

    def draw_shootout_banner(self):
        so = self.shootout
        if not so:
            return
        phase_text = "Your shot - Space to shoot!" if so["phase"] == "you" else "CPU shot..."
        text = self.font.render(
            f"Shootout Round {so['round']}   YOU {so['you']} - {so['cpu']} CPU   {phase_text}",
            True, GOLD)
        self.screen.blit(text, text.get_rect(center=(WIDTH / 2, 84)))

    def draw_game_over(self):
        self.screen.fill(BLACK)
        winner = self.final_winner()
        if winner == "left":
            headline = "You win!"
        elif winner == "right":
            headline = "CPU wins."
        else:
            headline = "It's a tie."
        title = self.big_font.render("Full Time", True, GOLD)
        result = self.big_font.render(f"Final: {self.score['left']} - {self.score['right']}", True, WHITE)
        sub = self.font.render(headline, True, WHITE)
        self.screen.blit(title, title.get_rect(center=(WIDTH / 2, 180)))
        self.screen.blit(result, result.get_rect(center=(WIDTH / 2, 240)))
        self.screen.blit(sub, sub.get_rect(center=(WIDTH / 2, 280)))
        y = 320
        if self.commentary:
            quip = self.font.render(self.commentary, True, GOLD)
            self.screen.blit(quip, quip.get_rect(center=(WIDTH / 2, y)))
            y += 36
        if self.shootout:
            so = self.shootout
            so_line = self.font.render(
                f"Shootout: YOU {so['you']} - {so['cpu']} CPU ({so['round'] - 1} rounds)", True, GOLD)
            self.screen.blit(so_line, so_line.get_rect(center=(WIDTH / 2, y)))
            y += 30
        detail = self.font.render(
            f"Match {self.match_number}  -  Difficulty: {self.difficulty}  -  3 periods of {PERIOD_SECONDS}s"
            + (" + OT + shootout" if self.period >= 4 or self.shootout else ""),
            True, (160, 160, 170))
        self.screen.blit(detail, detail.get_rect(center=(WIDTH / 2, y)))
        y += 60
        rematch = self.font.render("R - Rematch (same difficulty)", True, WHITE)
        nxt = self.font.render("N - Next match (difficulty steps up)", True, WHITE)
        quit_hint = self.font.render("ESC - Quit", True, (160, 160, 170))
        self.screen.blit(rematch, rematch.get_rect(center=(WIDTH / 2, y)))
        self.screen.blit(nxt, nxt.get_rect(center=(WIDTH / 2, y + 30)))
        self.screen.blit(quit_hint, quit_hint.get_rect(center=(WIDTH / 2, y + 60)))

    def draw_title(self):
        self.screen.fill(BLACK)
        title = self.big_font.render("MUTANT HOCKEY LEAGUE", True, GOLD)
        subtitle = self.font.render("Behind-the-boards 3rd-person hockey. No refs. No mercy.", True, WHITE)
        team_line = self.font.render(
            "3v3 skaters + 1 goalie per side - you control one mutant (gold chevron).",
            True, WHITE)
        diff_line = self.font.render(
            f"Difficulty: {self.difficulty}  -  press 1 Rookie, 2 Pro, 3 Mutant",
            True, GOLD)
        header = self.font.render("CONTROLS (locked - same as the README)", True, (160, 160, 170))
        controls = [self.font.render(f"{key}: {action}", True, (160, 160, 170))
                    for key, action in KEY_BINDINGS]
        pad_line = self.small_font.render(
            "Gamepad: left stick / D-pad skate, A shoot, X pass, B deke, Y check, LB/RB sprint, Start pause",
            True, (160, 160, 170))
        touch_line = self.small_font.render(
            "On-screen touch controls appear only in the browser/pygbag build.",
            True, (160, 160, 170))
        start_prompt = self.big_font.render("Press ENTER or tap to start", True, GOLD)
        start_prompt.set_alpha(int(150 + 105 * abs(math.sin(pygame.time.get_ticks() / 1000.0))))

        self.screen.blit(title, title.get_rect(center=(WIDTH / 2, 56)))
        self.screen.blit(subtitle, subtitle.get_rect(center=(WIDTH / 2, 96)))
        self.screen.blit(team_line, team_line.get_rect(center=(WIDTH / 2, 130)))
        self.screen.blit(diff_line, diff_line.get_rect(center=(WIDTH / 2, 158)))
        self.screen.blit(header, header.get_rect(center=(WIDTH / 2, 190)))
        for i, line in enumerate(controls):
            self.screen.blit(line, line.get_rect(center=(WIDTH / 2, 214 + i * 24)))
        self.screen.blit(pad_line, pad_line.get_rect(center=(WIDTH / 2, 462)))
        self.screen.blit(touch_line, touch_line.get_rect(center=(WIDTH / 2, 484)))
        self.screen.blit(start_prompt, start_prompt.get_rect(center=(WIDTH / 2, 530)))

    def draw_pause(self):
        self.draw_rink()
        self.draw_skaters_and_puck()
        self.draw_hud()
        overlay = pygame.Surface((WIDTH, HEIGHT), pygame.SRCALPHA)
        overlay.fill((0, 0, 0, 170))
        self.screen.blit(overlay, (0, 0))
        title = self.big_font.render("PAUSED", True, GOLD)
        self.screen.blit(title, title.get_rect(center=(WIDTH / 2, 100)))
        for i, (key, action) in enumerate(KEY_BINDINGS):
            line = self.font.render(f"{key}: {action}", True, WHITE)
            self.screen.blit(line, line.get_rect(center=(WIDTH / 2, 150 + i * 26)))
        pad_line = self.small_font.render(
            "Gamepad: left stick skate, A shoot, X pass, B deke, Y check, LB/RB sprint",
            True, (160, 160, 170))
        self.screen.blit(pad_line, pad_line.get_rect(center=(WIDTH / 2, 430)))
        hint = self.font.render("P - Resume    R - Restart match    ESC - Quit", True, GOLD)
        self.screen.blit(hint, hint.get_rect(center=(WIDTH / 2, 470)))

    def draw(self):
        if self.state == "TITLE":
            self.draw_title()
        elif self.state == "GAME_OVER":
            self.draw_game_over()
        elif self.state == "PAUSED":
            self.draw_pause()
        elif self.state == "SHOOTOUT":
            self.draw_rink()
            self.draw_skaters_and_puck()
            self.draw_hit_particles()
            self.draw_hud()
            self.draw_puck_arrow()
            self.draw_shootout_banner()
            if self.touch_enabled:
                self.draw_touch_controls()
        else:
            self.draw_rink()
            self.draw_shot_reticle()
            self.draw_sprays()
            self.draw_skaters_and_puck()
            self.draw_hit_particles()
            self.draw_hud()
            self.draw_puck_arrow()
            if self.touch_enabled:
                self.draw_touch_controls()
        pygame.display.flip()

    async def run(self):
        running = True
        while running:
            for event in pygame.event.get():
                if event.type == pygame.QUIT:
                    running = False
                elif event.type == pygame.KEYDOWN:
                    if event.key == pygame.K_ESCAPE:
                        running = False
                    elif self.state == "TITLE" and event.key == pygame.K_RETURN:
                        self.enter_state("PLAYING")
                    elif self.state == "TITLE" and event.key in (pygame.K_1, pygame.K_2, pygame.K_3):
                        self.difficulty = DIFFICULTY_ORDER[
                            {pygame.K_1: 0, pygame.K_2: 1, pygame.K_3: 2}[event.key]]
                    elif self.state == "GAME_OVER" and event.key == pygame.K_r:
                        self.match_number += 1
                        self.start_new_game()
                    elif self.state == "GAME_OVER" and event.key == pygame.K_n:
                        self.next_match()
                    elif self.state == "PLAYING" and event.key == pygame.K_p:
                        self.enter_state("PAUSED")
                    elif self.state == "PAUSED" and event.key == pygame.K_p:
                        self.enter_state("PLAYING")
                    elif self.state == "PAUSED" and event.key == pygame.K_r:
                        self.start_new_game()
                    elif self.state in ("PLAYING", "SHOOTOUT") and event.key == pygame.K_SPACE:
                        self.user_shoot()
                    elif self.state == "PLAYING" and event.key == pygame.K_q:
                        self.user_pass()
                    elif self.state == "PLAYING" and event.key == pygame.K_TAB:
                        self.switch_control()
                    elif self.state == "PLAYING" and event.key in (pygame.K_e, pygame.K_f):
                        self.user_deke()
                    elif self.state == "PLAYING" and event.key == pygame.K_c:
                        self.user_check()
                elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1:
                    self.handle_touch_start("mouse", event.pos)
                elif event.type == pygame.MOUSEMOTION:
                    self.handle_touch_drag("mouse", event.pos)
                elif event.type == pygame.MOUSEBUTTONUP and event.button == 1:
                    self.handle_touch_end("mouse")
                elif event.type == pygame.FINGERDOWN:
                    self.touch_enabled = True  # real touch seen: show touch controls
                    self.handle_touch_start((event.touch_id, event.finger_id), (event.x * WIDTH, event.y * HEIGHT))
                elif event.type == pygame.FINGERMOTION:
                    self.handle_touch_drag((event.touch_id, event.finger_id), (event.x * WIDTH, event.y * HEIGHT))
                elif event.type == pygame.FINGERUP:
                    self.handle_touch_end((event.touch_id, event.finger_id))
            self.step()
            self.draw()
            self.clock.tick(FPS)
            await asyncio.sleep(0)  # yield to the browser's event loop under pygbag/WASM
        pygame.quit()


async def main():
    await ArcadeGame().run()


if __name__ == "__main__":
    asyncio.run(main())
