# shellcheck shell=bash
# Module kids: run by install.sh (helpers from install.sh and scripts/lib.sh; MODULE_DIR is this folder).
# Players' progress and files, owned by the app's user (pip, 10001) and private to it.
install -d -m 700 -o 10001 -g 10001 "${KIDS_DATA:-$SSD_DATA/kids}"

# The kids' page, with a button for each other module that's on and has a kids-button.html (gametime, ...).
install -d -m 755 /opt/obento/generated/kids-page
kids_page="$(mktemp)"
buttons="$(mktemp)"
for m in $(modules_on); do
  [[ -f "$REPO_DIR/modules/$m/kids-button.html" ]] && cat "$REPO_DIR/modules/$m/kids-button.html" >> "$buttons"
done
sed -e "/@MODULE_BUTTONS@/{r $buttons" -e 'd' -e '}' "$REPO_DIR/modules/kids/page/index.html" > "$kids_page"
install_conf 644 root "$kids_page" /opt/obento/generated/kids-page/index.html
rm -f "$kids_page" "$buttons"
