#!/bin/bash
# Run on a Mac or Linux computer on the same network as your Pod.
#   bash install-from-computer.sh                 install or update PodSleep
#   bash install-from-computer.sh uninstall       put Free Sleep's own screens back
#   POD=192.168.1.50 bash install-from-computer.sh   use this Pod (and remember it for next time)
# The first time it asks for your Pod's address; after that it uses the one it saved.
# Needs SSH access to the Pod (Free Sleep's setup_ssh.sh, port 8822).
cd "$(dirname "$0")"
SAVED="$HOME/.podsleep-pod"
if [ -z "$POD" ]; then
  POD="$(cat "$SAVED" 2>/dev/null)"
  if [ -n "$POD" ]; then
    echo "Using your Pod at $POD (saved from last time)."
    echo "Different Pod? Run: POD=<address> bash install-from-computer.sh"
  else
    read -r -p "Your Pod's IP address: " POD
  fi
fi
[ -n "$POD" ] || { echo "No address given."; exit 1; }
SSH="ssh -p 8822 -o ConnectTimeout=10 root@$POD"
echo "Connecting to the Pod at $POD..."
$SSH 'rm -rf /tmp/podsleep && mkdir -p /tmp/podsleep' || { echo "Couldn't connect. Check the address and that SSH is set up (Free Sleep's setup_ssh.sh)."; exit 1; }
echo "$POD" > "$SAVED"   # remembered only once the Pod has answered
if [ "$1" = "uninstall" ]; then
  scp -P 8822 uninstall.sh "root@$POD:/tmp/podsleep/" && $SSH 'bash /tmp/podsleep/uninstall.sh'
else
  echo "Copying PodSleep (about 6 MB)..."
  scp -q -P 8822 -r public server pod install.sh uninstall.sh VERSION "root@$POD:/tmp/podsleep/" && $SSH 'bash /tmp/podsleep/install.sh'
  echo "Open http://$POD:3000 (reload if it was already open)."
fi
