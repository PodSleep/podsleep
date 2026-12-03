#!/bin/bash
# PodSleep installer. Runs ON the Pod as root (install-from-computer.sh copies it there and runs it).
# Safe to run again, including after a Free Sleep update (updates replace PodSleep's files).
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
SERVER=/home/dac/free-sleep/server
BACKUP=/home/dac/podsleep-backup
ROUTES="$SERVER/dist/setup/routes.js"
VERSION="$(cat "$HERE/VERSION" 2>/dev/null || echo unknown)"

[ -d "$SERVER/public" ] && [ -f "$ROUTES" ] || { echo "Free Sleep not found at $SERVER. Install Free Sleep first."; exit 1; }
echo "Installing PodSleep $VERSION"

# 1. Back up Free Sleep's own screens (skipped if PodSleep is already installed).
mkdir -p "$BACKUP"
if ! grep -q PodSleep "$SERVER/public/index.html"; then
  rm -rf "$BACKUP/public"; cp -a "$SERVER/public" "$BACKUP/public"
fi
cp -a "$ROUTES" "$BACKUP/routes.js.before-install"
echo "Backup of Free Sleep's screens: $BACKUP"

restore() {
  echo "Putting Free Sleep back..."
  rm -rf "$SERVER/public"; cp -a "$BACKUP/public" "$SERVER/public"
  cp -a "$BACKUP/routes.js.before-install" "$ROUTES"
  sed -i '/\/\/ PodSleep$/d' "$ROUTES"
  sed -i '/\/\/ PodSleep$/d' "$ROUTES"
  rm -rf "$SERVER/dist/routes/boost" "$SERVER/dist/routes/podsleep"
  chown -R dac:dac "$SERVER/public" "$ROUTES"
  systemctl restart free-sleep
}

# 2. New screens.
rm -rf "$SERVER/public"
cp -a "$HERE/public" "$SERVER/public"

# 3. Server add-ons: Cold Shot / Heat Boost timer, and the daily night analysis.
mkdir -p "$SERVER/dist/routes/boost" "$SERVER/dist/routes/podsleep" /home/dac/podsleep
cp "$HERE/server/dist/routes/boost/boost.js" "$SERVER/dist/routes/boost/boost.js"
cp "$HERE"/server/dist/routes/podsleep/*.js "$SERVER/dist/routes/podsleep/"
cp "$HERE/pod/analyze_night.py" /home/dac/podsleep/analyze_night.py
# Replace any earlier PodSleep lines with the current ones.
sed -i '/\/\/ PodSleep$/d' "$ROUTES"
if grep -q "^import logger from '../logger.js';" "$ROUTES" && grep -q "app.use('/api/', alarm);" "$ROUTES"; then
  sed -i "s#^import logger from '../logger.js';#import logger from '../logger.js';\nimport podsleep, { startPodSleep } from '../routes/podsleep/index.js'; // PodSleep#" "$ROUTES"
  sed -i "s#^\(\s*\)app.use('/api/', alarm);#\1app.use('/api/', podsleep); // PodSleep\n\1startPodSleep(); // PodSleep\n\1app.use('/api/', alarm);#" "$ROUTES"
else
  echo "This Free Sleep version's routes file looks different. Screens installed; Cold Shot / Heat Boost and night analysis skipped."
fi
echo "$VERSION" > /home/dac/podsleep-version
chown -R dac:dac "$SERVER/public" "$SERVER/dist/routes/boost" "$SERVER/dist/routes/podsleep" "$ROUTES" "$BACKUP" /home/dac/podsleep-version /home/dac/podsleep

# 4. Restart Free Sleep and check it comes back. If it doesn't, put Free Sleep back automatically.
systemctl restart free-sleep
for i in $(seq 1 45); do
  sleep 2
  if curl -fs http://localhost:3000/api/boost >/dev/null; then
    if curl -fs http://localhost:3000/api/podsleep/night-analysis >/dev/null; then NIGHT_STATUS="working"; else NIGHT_STATUS="not answering"; fi
    if curl -fs http://localhost:3000/api/podsleep/backup-alarm >/dev/null && curl -fs http://localhost:3000/api/podsleep/nap >/dev/null; then EXTRAS_STATUS="working"; else EXTRAS_STATUS="not answering"; fi
    echo "PodSleep $VERSION installed. Cold Shot / Heat Boost: working. Night analysis: $NIGHT_STATUS. Backup alarm and Nap: $EXTRAS_STATUS."; exit 0
  fi
  if curl -fs http://localhost:3000/ | grep -q PodSleep; then READY=1; fi
done
if [ -n "$READY" ]; then echo "PodSleep $VERSION installed, but Cold Shot / Heat Boost isn't answering."; exit 2; fi
echo "Free Sleep didn't come back after installing."
restore
echo "Free Sleep restored. Nothing else was changed."; exit 3
