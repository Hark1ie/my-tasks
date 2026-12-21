#!/usr/bin/env python3
"""Records a short demo video of My Tasks on the test phone.

Reuses the walk-through steps from screens.py, with animations on and the
screen recorded (screenrecord stops at 3 minutes, so it records in parts).
"""
import os
import subprocess
import time

import screens
from screens import MINE, shell

OUT = "out/demo"


def main():
    os.makedirs(OUT, exist_ok=True)
    screens.OUT = OUT
    app = MINE
    app.dir = os.path.join(OUT, "shots")
    os.makedirs(app.dir, exist_ok=True)
    shell("settings put global window_animation_scale 1; settings put global transition_animation_scale 1; settings put global animator_duration_scale 1")
    shell("settings put system screen_off_timeout 1800000")
    time.sleep(25)
    if not app.install():
        print("install failed", flush=True)
        return
    rec = subprocess.Popen([
        "adb", "shell",
        "for i in 1 2 3 4; do screenrecord --bit-rate 8000000 --time-limit 175 /sdcard/demo$i.mp4; done",
    ])
    time.sleep(2)
    app.step("launch", app.launch)
    app.step("dismiss dialogs", app.dismiss_dialogs)
    app.step("add tasks", app.add_tasks)
    app.step("tick", app.tick)
    app.step("open task", app.open_task)
    app.step("long press menu", app.long_press_menu)
    app.step("new task", app.new_task)
    app.step("drawer", app.drawer)
    app.step("close drawer", app.back)
    app.step("widget preview", app.widget_preview)
    time.sleep(2)
    shell("pkill -2 screenrecord")
    time.sleep(4)
    rec.kill()
    for i in range(1, 5):
        subprocess.run(["adb", "pull", f"/sdcard/demo{i}.mp4", os.path.join(OUT, f"demo{i}.mp4")])
    print("done", flush=True)


if __name__ == "__main__":
    main()
