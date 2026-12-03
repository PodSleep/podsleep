# PodSleep

A new set of screens for [Free Sleep](https://github.com/throwaway31265/free-sleep), the open-source software that runs an Eight Sleep Pod on your own network.

**[Try the demo](https://podsleep.github.io/podsleep/)** on your phone. It uses sample data and isn't connected to a Pod. The demo counts visits with [GoatCounter](https://www.goatcounter.com) (no cookies, no personal data); the app on your Pod doesn't.

![PodSleep screens: Home, Cold Shot, the schedule editor, Sleep, and Settings › Scene](docs/podsleep/screens.jpg)

> **Not affiliated with or endorsed by Eight Sleep.** Like Free Sleep itself, using it may void your Pod's warranty. Use at your own risk; see [LICENSE.md](LICENSE.md).

## What it adds

- **The bed, lit by temperature.** Each side of a photo-real bed glows in its temperature's colour: deep blue at 13°, through cyan and a neutral lavender, to coral-red at 43.5°. Tap a side to select it, turn it on or turn it off.
- **Room scenes.** The room around the bed follows the sun where you are, from dawn to the small hours. Or pick one in Settings › Scene.
- **A draggable dial** and − / + buttons for the selected side.
- **Cold Shot and Heat Boost.** The coolest or warmest setting for 15 minutes, then back to where you were. The timer runs on the Pod, so it carries on if your phone sleeps or the Pod restarts.
- **Nap.** 15 to 90 minutes. The side comes on at its current temperature, the Pod's alarm wakes you at the end, and the side turns off again if it was off before. Runs on the Pod.
- **Backup alarm.** Per side, 5 to 30 minutes after your main alarm. Settings › Alarm.
- **Night check.** Each afternoon the Pod looks at the whole of last night again and saves any night Free Sleep missed or cut short (see [Known issues](#known-issues)).
- **Schedule** built around a night: bed-on time, wake-up, a temperature range and suggested changes through the night, plus your own changes. Deep sleep, Later in the night and your own changes can be moved in 15-minute steps. Copy a night to any other nights in one go. Schedule opens on the night in progress, so changes made after midnight go to the right night.
- **Away**, per side, at the bottom of Schedule.
- **Turning a side on during a scheduled night** starts at the temperature the schedule wants at that moment.
- **Sleep** (if Free Sleep's sleep tracking is on): live heart rate, HRV and breathing, each night's chart (tap it to read a point), and weekly or monthly averages. Settings › Sleep tracking shows whether each side's data is coming in.
- **Settings** for units, night mode, scene, background, alarm feel, water and priming, Pod light and more. The time zone follows your phone. Tap controls are hidden on covers that don't have them (Pod 3).
- **Commands for buttons and automations** (see [below](#buttons-and-automations)).
- Works offline on your home network; add it to your phone's home screen and it opens full-screen. If the Pod stops answering, PodSleep says so and keeps trying.

## Before you install

- Free Sleep is installed and working (tested with **3.0.3**) (`http://<pod-ip>:3000` opens).
- SSH to the Pod works on port 8822. If it doesn't, run Free Sleep's `scripts/setup_ssh.sh` on the Pod first (see Free Sleep's install guide). Test with `ssh -p 8822 root@<pod-ip> echo ok`.
- Tested on a **Pod 3**. Pod 4 and Pod 5 should work but haven't been tested yet; reports welcome.
- The Windows installer hasn't been tested on a real PC yet; reports welcome.

## Install

1. Download the latest `podsleep-<version>.zip` from [Releases](../../releases/latest) and unzip it.
2. **Mac or Linux:** open Terminal in the unzipped folder and run
   ```
   bash install-from-computer.sh
   ```
   **Windows 10 or 11:** open PowerShell in the unzipped folder and run
   ```
   powershell -ExecutionPolicy Bypass -File .\install-from-windows.ps1
   ```
3. Enter your Pod's IP address when asked. You're only asked the first time; after that it uses the saved address and tells you which Pod it's installing to (to use a different Pod, run `POD=<address> bash install-from-computer.sh`, or `-Pod <address>` on Windows). It takes under a minute and ends with *"PodSleep installed. Cold Shot / Heat Boost: working. Night analysis: working. Backup alarm and Nap: working."*
4. Open `http://<pod-ip>:3000` on your phone. To keep it on your home screen: iPhone, Share › Add to Home Screen; Android (Chrome), menu › Add to Home screen.

**After every Free Sleep update, run the install again.** Free Sleep updates replace PodSleep's files.

**Updating PodSleep:** download the new zip and run the installer again. Your schedules, settings and sleep data stay as they are.

### What the installer changes on the Pod

- Backs up Free Sleep's own screens to `/home/dac/podsleep-backup`.
- Replaces `server/public` (the screens) with PodSleep's.
- Adds PodSleep's server add-ons: `/api/boost` (Cold Shot / Heat Boost) and `/api/podsleep/...` (Nap, backup alarm, night check, commands), plus two marked lines in `server/dist/setup/routes.js` to load them.
- Copies the night check script to `/home/dac/podsleep/analyze_night.py`. It uses Free Sleep's own sleep-detection code. It only adds a night Free Sleep missed, or replaces a shorter record of the same night; nothing else is changed.
- Restarts Free Sleep and checks it comes back. If it doesn't, it puts Free Sleep back by itself.

Your schedules, settings and sleep data aren't touched.

## Buttons and automations

Each command is one web address on your home network that works as GET or POST, so a Bluetooth button app, phone routine (for example Samsung Routines with HTTP Shortcuts) or Home Assistant can call it:

```
http://<pod-ip>:3000/api/podsleep/command/<command>?side=left|right|both
```

| Command | What it does |
|---|---|
| `bed-on`, `bed-off` | Turns the side on or off. On during a scheduled night, it starts at the schedule's temperature. |
| `warmer`, `cooler` | 1 °C (2 °F) up or down. Turns the side on if it was off. |
| `cold-shot`, `heat-boost` | 15 minutes at the coolest or warmest, then back to how it was. |
| `stop-boost` | Ends Cold Shot / Heat Boost now and puts the bed back. |
| `nap` | A nap with an alarm at the end. One side only; add `&minutes=` with 10, 15, 20, 30, 45, 60 or 90 (default 30). |
| `stop-nap` | Ends the nap now, without the alarm. |

Each replies with `{ "ok": true, "message": "..." }`, so the app calling it can show or speak the result. Anyone on your home network can use these addresses, as with the rest of Free Sleep.

## Remove

Mac or Linux: `bash install-from-computer.sh uninstall`
Windows: `powershell -ExecutionPolicy Bypass -File .\install-from-windows.ps1 uninstall`

This puts Free Sleep's own screens back and removes PodSleep's add-ons and their saved state (naps, backup alarm, night check).

## Known issues

- **Free Sleep doesn't detect some nights.** On some Pods, Free Sleep's sleep analyser logs *"No sleep periods found"* even though heart-rate readings are recorded, or cuts a night short at a break. PodSleep's night check (each day after 1 pm) re-analyses last night with the sensors lined up to the second and breaks of up to 45 minutes allowed, and saves the night. Until it has run, the Sleep tab shows that night's readings from 7 pm to noon without claiming a time in bed. You can run it straight away from Settings › Sleep tracking.
- Nap and alarms use the Pod's own vibration alarm. The app doesn't play a sound, because a web page can't do that reliably on a locked phone.
- If a future Free Sleep version changes its routes file, the installer installs the screens and skips the add-ons, and the app says so when you tap Cold Shot or Nap.

## Building from source

This repository is a fork of Free Sleep. PodSleep's screens live in `app/src/ps`; the server add-ons are in `server/src/routes/boost` and `server/src/routes/podsleep`; the night check script is `podsleep/pod/analyze_night.py`; install scripts are in `podsleep/`.

```
cd app && npm ci && cd ../server && npm ci && cd ..
bash podsleep/build-release.sh        # makes podsleep/release/podsleep-<version>.zip
cd app && VITE_ENV=demo npm run dev     # try it in a browser with demo data
```

## Support

Best effort. Open an issue with your Pod model, Free Sleep version and what the installer printed. No guarantee of a fix or a reply.

## Credits and licence

Built on [Free Sleep](https://github.com/throwaway31265/free-sleep) by throwaway31265 and contributors, under the MIT licence; PodSleep's changes are released under the same licence. See [LICENSE.md](LICENSE.md) and [NOTICE.md](NOTICE.md). Free Sleep's original README is kept at [docs/FREE_SLEEP_README.md](docs/FREE_SLEEP_README.md).

PodSleep's look was inspired by the design of [Eight+](https://github.com/nexon3223/eight-plus) by u/Extension-Albatross9. No Eight+ code is used. If you run Home Assistant, Eight+ does a lot more (Autopilot, sleep reports, iPhone widgets); PodSleep is for people who want Free Sleep on their phone without Home Assistant.

Eight Sleep and Pod are trademarks of Eight Sleep, Inc., used here only to say what this works with.
