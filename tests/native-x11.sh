#!/usr/bin/env bash
# Always run on a private display, clipboard and data profile.
set -euo pipefail
if [[ ${1-} != --inside-xvfb ]]; then
  unset WAYLAND_SOCKET WAYLAND_DISPLAY
  export XDG_SESSION_TYPE=x11 WINIT_X11_SCALE_FACTOR=1
  exec timeout 65s xvfb-run -a -s '-screen 0 1600x1000x24 -nolisten tcp' dbus-run-session -- bash "$0" --inside-xvfb
fi
sandbox=$(mktemp -d "$PWD/target/native-x11.XXXXXX")
export MYSTIC_DATA_DIR="$sandbox/data" XDG_RUNTIME_DIR="$sandbox" HOME="$sandbox"
wm= app=
cleanup() {
  if [[ -n $app ]]; then kill "$app" 2>/dev/null || true; fi
  if [[ -n $wm ]]; then kill "$wm" 2>/dev/null || true; fi
  rm -rf "$sandbox"
}
trap cleanup EXIT
openbox --sm-disable >target/native-wm.log 2>&1 & wm=$!
sleep .5
launch() {
  local name=$1
  "target/apps/mystic.$name/mystic" >"target/native-$name.log" 2>&1 & app=$!
  id=$(timeout 8s xdotool search --sync --onlyvisible --pid "$app" | head -1)
  xdotool windowactivate --sync "$id"
  sleep .6
}
close_wait() {
  for _ in {1..50}; do
    if ! kill -0 "$app" 2>/dev/null; then
      wait "$app"
      app=
      return
    fi
    sleep .1
  done
  echo "Application did not close" >&2
  return 1
}
geometry() {
  local expected=$1
  for _ in {1..50}; do
    if xdotool getwindowgeometry "$id" | grep -q "Geometry: $expected"; then
      return
    fi
    sleep .1
  done
  xdotool getwindowgeometry "$id" >&2
  return 1
}
click() {
  xdotool mousemove --window "$id" "$1" "$2"
  sleep .1
  xdotool click 1
  sleep .2
}
capture() {
  if command -v import >/dev/null; then
    import -window "$id" "target/native-$1.png"
  fi
}
launch daybook
geometry 920x600
capture daybook
click 385 140
xdotool type --delay 36 "Native test"
xdotool key --delay 80 ctrl+a
xdotool key --delay 80 ctrl+c
sleep .3
[[ $(timeout 3s xclip -o -selection clipboard) == 'Native test' ]]
printf 'Release candidate' | xclip -i -selection clipboard
sleep .25
xdotool key --delay 80 ctrl+v
sleep .25
xdotool key Return
sleep .6
grep -q 'Release candidate' "$MYSTIC_DATA_DIR/mystic.daybook/storage.json"
xdotool windowsize "$id" 1160 720
geometry 1160x720
sleep .35
capture daybook-wide
xdotool key alt+F4
close_wait
launch daybook
capture daybook-reopen
xdotool key alt+F4
close_wait
echo 'Native Daybook passed keyboard, mouse, OS clipboard, save, resize and restart'
launch studio
geometry 900x620
capture studio
click 828 23
geometry 1600x1000
sleep .35
capture studio-large
click 1528 23
geometry 900x620
click 780 23
xwininfo -id "$id" | grep -q 'Map State: IsUnMapped'
xdotool windowmap --sync "$id" windowactivate --sync "$id"
sleep .35
geometry 900x620
click 876 23
close_wait
echo 'Frameless Studio passed maximize, restore, minimize and close'
