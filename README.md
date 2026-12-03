# naya-create-web

[Version française](README.fr.md)

A free, browser-based tool to read, back up and edit the configuration of **Naya Create** keyboards (split keyboard, Left + Right halves).

The maker, Naya B.V., went bankrupt, and its official tool, NayaFlow, only runs on Windows and macOS. This project keeps the keyboard configurable from any system, Linux included, with a static web page: no installation, no application server, no account. It talks to the keyboard over **Web Serial**.

> [!WARNING]
> - **Independent project, not affiliated with Naya.** Experimental: use at your own risk.
> - **Only one firmware version has been checked: 0.3.41.0.** It is the only version seen in the captures used to document the protocol. With any other firmware, the page stays **read-only**.

## Requirements

- A **Chromium-based desktop browser** with Web Serial: Chrome, Edge, Opera or Chromium. Firefox and Safari do not support Web Serial, and mobile browsers are not supported (no browser on iPhone or iPad provides it). Some other Chromium-based browsers, such as Brave, may disable Web Serial. Demo mode does not need Web Serial (tested with Chromium only).
- **NayaFlow closed**, as well as any other program using the keyboard: the serial port is exclusive.
- Web Serial only works in a secure context: the page must be served over **https** or from **localhost**. It does not work when opened as a `file://` URL.
- On Linux:
  - your user must be allowed to open the keyboard's serial port (`/dev/ttyACM*`), usually by belonging to the `dialout` group: `sudo usermod -aG dialout $USER`, then log out and back in;
  - unverified: Chromium installed as a **snap** may not reach serial ports until a suitable interface is connected (`snap connections chromium`, then for example `sudo snap connect chromium:raw-usb`). A Chrome or Chromium installed outside snap avoids the question.

## Running locally

The page is static (HTML, CSS and native ES modules, no dependency, no build step). Serve the repository folder with any static server, for example:

```sh
python3 -m http.server 8000
```

then open http://localhost:8000 in Chrome, Edge, Opera or Chromium. The same files can be published as they are on any https static host.

## Using it, step by step

**The screen.** A top bar (connection, keyboard status, “Changes (n)” button), a rail on the left to switch views (**Keymap**, **Modules**, **LED**, **Backup**; up and down arrow keys move between them), the main area, and a footer with the README link, the **Debug mode** switch, the **theme** icon buttons (“System theme”, “Light”, “Dark”) and the **language** choice (EN, FR).

- **Normal mode** (default) only shows what is needed to edit the keyboard, with readable labels (“Layer 1”, “Shift”) and drawn icons.
- **Debug mode** shows the technical details: `0x..` indices, bytes and frames, the detailed “Device” panel, module slots, raw data, the “Detailed editor”, the simulation checkbox and the frame log.
- Debug mode, theme and language are remembered in the browser. With no stored choice, the theme follows the system and the language follows the browser's preferred languages (English if none is supported).

1. **Try without a keyboard**: “Demo mode” (top bar) loads a sample profile (`demo/demo-profile.json`) into a fake in-memory keyboard. The whole interface works, writing included; a “DEMO — no keyboard” banner says so.
2. **Connect**: plug the Left half in over USB, click “Connect the Create Left” and choose the port. Only the left half (USB `37D1:0064`) is offered; the Right half is never opened.
3. **Read-only first**: the page detects the keyboard and reads the whole profile without writing anything. In normal mode, the top bar shows a status badge (“ready”, “read-only” or “problem”, with the reasons in its tooltip). The firmware version and the “Device” panel (read problems, reasons that block writing) only appear in debug mode.
4. **Export a backup**: in the **Backup** view, “Export JSON backup” downloads `naya-create-backup-YYYYMMDD-HHMMSS.json`. Keep it: it lets you go back. “Export the modified version” saves the pending changes; “Import a backup…” loads a backup as the version to write (differences are always computed against the keyboard read).
5. **Edit the keys** (only when writing is allowed, or in demo): in **Keymap**, pick a layer, click a key, then a tile of the **action library** (on the right, or below the board on a narrow screen). The library has the **Basic**, **Extended**, **Layers** and **Shortcuts** tabs, collapsible groups and a search by name or keyword (“copy”, “volume”). You can also drag a tile onto a key of the board: it fills that key's main (tap) action on the current layer, like a click (a key that cannot take it does not highlight). The tile fills the active slot of the key panel:
   - **Tap**, with Ctrl, Shift, Alt and Win chips to turn it into a combination;
   - **Hold**, which takes a layer (hold = layer, tap = the key; delay 200 ms by default, see “Delay” below) or a modifier (mod-tap, see below); also a key or a shortcut (see below);
   - **Double tap**: a key, a shortcut or a layer action for two quick presses (see below);
   - **Tap-hold**: tap once, then press again and hold; the chosen layer (MO) or modifier is active while held; also a key or a shortcut (see below);
   - the “Transparent” (not on layer 0), “No action” and “Revert to keyboard value” buttons.

   In the **Layers** tab, besides “Layer active while held” (MO): the “One-shot layer” (next key only), “Switch to layer” and “Toggle layer” groups. On the **Tap** slot, right-hand modifier chips (R Ctrl, R Shift, AltGr, R Win) sit next to the left ones, on keys only (not on module gestures nor with a hold).

   **Modifier on hold (mod-tap).** The **Hold** slot also takes one of the eight modifier tiles (Basic › Modifiers: Ctrl, Shift, Alt, Win, left or right): tap = the key, hold = the modifier (e.g. tap A, hold Left Shift). Same rules as a layer hold: tap = a key without modifier, hold-preferred, same delay. The encoding (hold-tap TYPE 0x03 with a key_press hold `[E0..E7] 00 07 00`) is how NayaCore serialises a modifier on the hold side; it was verified on the keyboard (see below). Debug mode shows the bytes. To undo, clear the hold (✕) or use “Revert to keyboard value”, then write again, or import your backup.

   **Tap-hold.** The **Tap-hold** slot takes the same tiles as **Hold** (a layer active while held, or one modifier). It needs a **Double tap** that is a key without modifier: without one, the tiles are refused with the reason (“Set a double tap … first”), because a tap-hold alone would be written exactly like a double tap. The two share one record: a quick second tap sends the double tap, a held second press activates the tap-hold; so while **Tap-hold** is selected without a suitable double tap, a notice under the slots says why, with a “Choose the double tap” button, and the slot itself shows an amber warning icon next to its name (“Needs a double tap” and why, on hover, focus or tap). The key's second-set record 0x52 + k then holds a hold-tap inside its 0x10 wrapper: hold side = the tap-hold, tap side = the double tap, flavour 0, the key's delay (e.g. tap “`”, double tap B, tap-hold Left Shift: `10 18 c8 00 03 01 01 00 c8 00 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00`). This format comes from the decompiled NayaCore code; it was verified on the keyboard (see below). Debug mode shows the bytes. ✕ on **Tap-hold** removes it and keeps the double tap; ✕ on **Double tap** removes both (the tooltip says so). To undo, clear it or use “Revert to keyboard value”, then write again, or import your backup.

   **Key or shortcut on hold.** The **Hold** and **Tap-hold** slots also take any other key tile (a letter, a digit, an F key, navigation, a media key…) or a shortcut tile, and, once they hold a key, their own Ctrl, Shift, Alt and Win chips (left and right). Example: tap K, hold Ctrl+Alt+K: `03 15 01 01 00 c8 00 0e 00 07 05 00 00 00 00 0e 00 07 00 00 00 00 00` (hold side = a key_press with any keyboard-page key and any modifier mask, or a media key without modifier; p2 = 0; same tap, flavour and delay rules). This form is written by naya-create-web and was verified on the keyboard (see below); debug mode shows the bytes. While the key is held, the hold key is held down and auto-repeats (a letter repeats); a shortcut is sent with its modifiers held. A bare modifier key (e.g. Left Shift) is the mod-tap; adding a chip to it makes it a key hold, removing the chip makes it the mod-tap again. To undo, clear the hold (✕), use “Revert to keyboard value” and write again, or import your backup.

   **Delay.** When the key has a **Hold** and/or a **Double tap**, the panel shows a “Delay (ms)” field (100 to 1000 ms, step 10) with quick values 150, 200, 250 and 300 ms and the value read from the keyboard (when it is another value within the range). A key read with a delay outside 100 to 1000 ms can't be edited until you choose a delay in that range. For a hold, it is how long the key must stay pressed to count as held; for a double tap, how long the keyboard waits for a second press (a single tap is sent after this delay). The value is written in every delay field of that key (the hold-tap, the key's double-tap wrapper and its second-set record), as one undoable change (“delay 200 → 250 ms”). NayaFlow always writes one delay for the whole keyboard (200 ms); the firmware does honour a per-key value (verified on the keyboard, see below). If a key read from the keyboard has different delays in its records, debug mode lists them and the field shows the key's own; changing it aligns them all. To go back, set 200 and write again, use “Revert to keyboard value” before writing, or import your backup.

   Shortcuts are described with Ctrl, as on Windows and Linux, on QWERTY positions. Everything also works from the keyboard (Tab enters the board, arrows move between keys and tiles). On layers above 0, “⌂” shows the layer 0 key at the same position. **“Find a key”** highlights on layer 0 the key you press on the Naya: detection goes through the browser, **nothing is sent to the keyboard**; Esc leaves the mode.
6. **Edit modules and LEDs**: see “Modules” and “LED” below.
7. **Review the changes**: “Changes (n)” (n = number of differences with the read) opens the “Changes to write” window (a modal dialog: the page behind is dimmed and does not move), which shows a readable summary of the changes; the commands and their hexadecimal frames only appear in debug mode. It closes with ×, Esc or a click outside the window. After a failed write the button turns red (“— write failed”) and the window reopens. In debug mode only, a “Simulation (sends nothing)” checkbox, unchecked by default, turns the button into “Simulate the write”; it is unchecked again when leaving debug mode. The undo and redo arrows next to “Changes (n)” (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z, Cmd on macOS, outside text fields) step back and forth through the last 100 edits, an imported backup included; this history is cleared when the keyboard is read again, after a write and on disconnection.
8. **Write**: click “Write to keyboard…”. In the confirmation, the collapsed “Options” block offers to **download a backup of the keyboard before writing** (the current read; a dated copy is also kept in the browser's local storage, 5 at most). The option is off by default and remembered; the “Options” block opens by itself when it is on. After the writes, the profile is read again in full and compared byte for byte; if it matches, the page sends SET ACTIVITY TIMEOUTS with the 12 bytes read at the start (as NayaFlow does) and reads them back. The read-back then becomes the new reference. Writing is **not atomic**: commands already acknowledged stay applied. After an error or a read-back mismatch, the keyboard state is unknown and writing stays locked until you reconnect; to go back, reconnect and import your backup.
9. **Frame log** (debug mode): the “Frame log” drawer at the bottom shows every frame exchanged in both directions; “Copy log” is useful when reporting a problem.

   **Macro probe** (debug mode, Backup view, connected Left only, not in demo mode): NayaFlow never sends macros to the keyboard, and firmware 0.3.41.0 does not implement the macro commands either: it answers READ MACRO LIST with 0x11 Invalid Command (checked on 2026-12-01). The probe stays available to check a later firmware. Once the profile is read, “Probe macros (read only)” asks the Left for its macro list (READ MACRO LIST 0x1005) and, only if it returns data, for macro 0 (READ MACRO DATA 0x1007). Nothing is written and the profile is not changed. The result (one line per command: status, packets, payload) appears under the button; “Copy” copies it with the raw frames, ready to paste in an issue. A late answer to the probe's own commands is set aside; any other stray frame blocks writing until you reconnect, as for any transmission incident, and the page says so.
10. **Disconnect** before unplugging the keyboard or closing the page. The page warns you if an operation is running or if changes are not written.

### Modules

The **Modules** view follows NayaFlow's screen: the list of configs (Touch, Track, Tune) on the left, the editor in the centre with the “Gestures” and “Settings” tabs. Each config's type comes from the config list read from the keyboard, never from its number.

| Module | Setting | Range (NayaFlow UI) | NayaFlow default |
|---|---|---|---|
| Touch, Track, Tune | Scroll speed | 1–100 | Touch 50, Track and Tune 10 |
| Touch, Track, Tune | Pointer speed | 1–100 | 10 |
| Touch, Track, Tune | Pointer acceleration | 1–100 | 50 |
| Touch, Track, Tune | Pointer acceleration enabled | on / off | on |
| Tune | Ticks per rotation | 5–170 | 72 |
| Tune | Tick strength | 0–100 | 75 |
| Tune | Ticks enabled | on / off | on |

- The ranges are those of the NayaFlow interface; the firmware's own limits are unknown. Out-of-range or non-integer values are refused.
- Ticks are stored as an **angle** (`Math.trunc(360 / ticks)`): the stored byte is the truth, and a tick count that does not change the angle writes nothing. NayaFlow may show another count, kept in its own database.
- “Reset” restores the value **read from the keyboard**; the NayaFlow default is shown in the tooltip.
- **Gestures**: sub-tabs by finger count (Touch), axes and buttons (Track), wheel and fingers (Tune), one row per firmware slot. Only the gestures visible and unlocked in NayaFlow can be edited, with a key, a shortcut (left modifiers) or a mouse button M1 to M4. On a combinable axis, the “Action for both directions” picker (“Combined value” in debug mode) offers NayaFlow's catalogue (scrolling, pointer movement, volume, screen brightness, arrows, LED brightness and speed) and writes both halves together. Movements, scrolling and LED actions are only written as a complete combined value. **Invert direction (experimental)**: when a combinable axis holds a combined value, its panel shows an “Invert direction” switch that writes the same value with both directions swapped (e.g. Track rotation set to vertical scroll: clockwise scrolls down instead of up), in one step that Undo reverts; switching it off writes NayaFlow's direction again. It produces the pair NayaFlow writes with its `invert` option, which has never been captured nor checked on the keyboard: an “exp.” badge marks the switch while it is on, and the change list says “(experimental)”. A combined value read in the inverted direction shows the switch on. The switch only exists for combined values, not for keys chosen one direction at a time, and not on axes without combined values (Tune 2-finger horizontal, for instance). **Tune dial (experimental)**: the dial offers the same catalogue and switch, but no combined value has ever been seen on it, so naya-create-web's writes there are not verified: any combined value on the dial carries the “exp.” badge and “(experimental)” in the change list. The first action goes to counter-clockwise, the second to clockwise (Vertical scroll: clockwise scrolls down), by convention; keys chosen per direction (e.g. Tab / Shift+Tab) work as before. Gestures hidden or locked in NayaFlow stay read-only. Gestures use the same picker as the Keymap. Above the table, an illustration drawn for the project shows the module for the sub-tab (Touch pad with its fingers, Track ball and buttons, Tune dial and touch surface): click an arrow, the fingers, the pinch or a button to select that gesture; hover and selection are linked with the table rows, and the illustration is one Tab stop (arrow keys move between gestures, Enter selects). The Track buttons are drawn as four ring segments on the right and the bottom of the ball, after a photo of the module; their numbering (1 at the top right, then clockwise to 4 at the bottom left) was confirmed on the real module. On a Track button sub-tab, a click on another button goes to its sub-tab. Around the drawing, a label per zone shows its action: icons of the modifiers and of the key (Shift+Tab = [⇧] + [⇥]), or the shortcut, mouse or media icon, then a short text; the table, the read value and the panel use the same rendering (full text in debug mode). A gesture is always selected, and its panel has the same layout as the Keymap key panel (Action card with ✕ and the Ctrl, Shift, Alt, Win chips, then “No action” and “Revert to keyboard value”). You can also click anywhere on a row of the table to select it (keyboard: Tab, then up and down arrows), then a tile in the action library on the right (below on a narrow screen). The tile applies at once (Undo goes back). The library offers what a gesture accepts: keys, shortcuts, a **Mouse** tab (buttons M1 to M4) and a **Both directions** tab (the catalogue above, which fills both directions at once, only on a two-way gesture); no layers, holds or transparent keys. Under the gestures, as the key panel under the Keymap board, the gesture panel shows the module, gesture, direction and finger count, the action in plain words with its icon, the recognised shortcut, the “both directions” value, the value read from the keyboard and a “modified” badge, then the action slot, the Ctrl, Shift, Alt and Win chips, and the “Clear” (no action) and “Revert to keyboard value” buttons. In debug mode, the old form and the combined value selector stay in “Detailed editor”.
- A slot you do not change keeps the bytes read; re-applying the same action writes nothing. Encodings are in [`docs/PROTOCOL.md`](docs/PROTOCOL.md) (§9.5).
- NayaFlow quirks seen in captures, not reproduced here: “button 1 hold → F15” on the Track was written over the **tap** slot (the hold has no slot of its own, so it is not offered); the Tune pinch alone was never written (NayaFlow only writes it as a combined value).

### LED

- One LED map per layer: the board colours each key with its LED colour. Click a key (or pick an LED by number), then choose a colour. Each of the two **light bars** (LEDs 0x58–0x6F and 0x70–0x87) takes one colour for the whole bar, as in NayaFlow. “Whole keyboard” colours every LED of the layer, or of every layer.
- **Layer effect**: four drawn buttons choose the layer's LED effect (Solid, Breathe, Spectrum, Swirl). Speed and brightness are set from the keyboard itself, with the LED actions.
- Each LED holds a hue (0–359) and a saturation (0–100), **truncated** from `#RRGGBB` as in HSV. **Brightness is not sent**: the keyboard ignores it, so colours are shown at full brightness. Black, grey and white are all written `00 00 00`, which lights the LED in white. To switch a key off, use **Switch off** (also on the light bars and in “Whole keyboard”): it writes `00 00 96`, the official “LED OFF” state of NayaFlow 1.25, verified on the keyboard. Off keys are drawn hatched, with a crossed bulb.
- Only changed LEDs are written; a large change (a bar, a whole layer) is split into several successive commands.

## Safety

- **Command whitelist**: every frame goes through a whitelist before being sent. Only reads, a few system requests, writes of layer data, module config data and LED maps, the LED effect of an existing layer, and SET ACTIVITY TIMEOUTS with the bytes read (during a write only) can leave. Nothing else (firmware update, full erase, Bluetooth, macro writes…) can be sent; the macro probe may only send READ MACRO LIST and READ MACRO DATA for index 0. The whitelist also checks the content of LED and module writes (LED numbers, hue and saturation ranges, config type, read-only or hidden gestures, allowed action shapes, value ranges).
- **Writing refused** if the read was not clean (unexpected frame, lost bytes, missing packet, abnormal structure), if the firmware is not 0.3.41.0, if the USB VID/PID or the detection echo do not match, or if a serial write stayed blocked for more than 3 s.
- **Differential write**: only changed records are sent, in the exact format observed from NayaFlow. Only action shapes already seen in captures are accepted.
- **Stop at the first unexpected reply**: any non-conforming reply stops the write. Writing is not atomic: commands already acknowledged stay applied. After an error or a read-back mismatch, writing stays locked until you reconnect; to go back, reconnect and import your backup.
- **Read-back**: after writing, the whole profile is read again and compared byte for byte with the target.
- **Backup**: export a backup at any time; an automatic backup before each write is available as an option.

## Limitations and unknowns

- No firmware update, no full erase (CLEAR ALL), no macros, no changes to the layer or config lists other than a layer's LED effect (no adding, removing or renaming layers).
- **Importing a backup** may also set, with the same rules as the editor: module settings and gestures, LED colours and effects, and on keys the actions already seen in captures (mouse: buttons only; hold-tap: hold = MO, tap without modifier, delay 100 to 1000 ms (200 by default), hold-preferred), plus mod-tap (hold = one modifier key, same tap, term and flavour) and the key hold (hold = a key or a shortcut, see above). For a key with a double tap, every delay of the key must be equal.
- Each key or module write must fit in **one packet of at most 242 bytes**: if a layer or a config carries too many changes, the plan is refused; **write in several steps**. LED colours are split automatically.
- **Layout**: key positions, sizes and outlines (simplified to polygons) were measured on screen in NayaFlow 1.25.1 and rounded (`src/ui/layout.js`). Still approximate: the position of the module slots in the centre, the assignment of 0x50 and 0x51 to the greyed “Float” row (assumed unused) and the corner shapes. “Find a key” helps check a position on your own keyboard.
- The meaning of some bytes (activity timeouts) is a **hypothesis**, marked as such in the interface. For LED saturation, a one-unit difference is possible on a few colours at an integer boundary.
- LEDs 0x4A–0x57, which are not under a key, are listed by number; their physical position is not verified.
- “Find a key” cannot find layer (MO) keys, which send no event to the computer, nor Esc, which leaves the mode; some system or browser shortcuts cannot be blocked.
- The **Right** half is never addressed; everything goes through the Left.
- If the Left seems **out of sync** (no reply, inconsistent replies): disconnect, **turn it off and on again**, and reconnect.

**Verified on a real keyboard** (one Create Left, firmware 0.3.41.0); every write was acknowledged and read back identical to the target:

- a full read, byte-identical to the state seen in the NayaFlow captures, and disconnect/reconnect without desynchronisation;
- a key write and its undo (a layer 2 key set to Mute, then restored), with the activity timeouts written back unchanged; the frames are those NayaFlow would have sent and are pinned in `test/real-flash.test.js`;
- a module setting (Touch pointer speed changed and restored), pinned in `test/modules.test.js`;
- module gestures and combined values, and LED colours on a key and on a light bar, pinned in `test/combined-values.test.js`;
- switching LEDs off (“Switch off”, `00 00 96`: two keys of layer 2, seen off on the keyboard, read back `00 00 96`), pinned in `test/led-off.test.js`;
- the toggle layer action (TYPE 0x0D, 2026-11-30: key 0x49 of layer 0 → toggle layer 1; one press turns the layer on, the next one off). On that write the keyboard added the second slot set (0x52–0x9B, all “no action”) to the layer; the post-write verification accepts exactly that addition (docs/PROTOCOL.md §9.2), and importing an older backup (or keeping an edited target across a re-read) treats those records as unchanged; pinned in `test/second-slots.test.js`;
- the one-shot layer (TYPE 0x0B: only the next key comes from the target layer) and switch to layer (TYPE 0x0C: the keyboard stays on the target layer) actions, and right-hand modifiers on a key (bits 0x10 R Ctrl, 0x20 R Shift, 0x40 AltGr, 0x80 R Win, seen by the computer as the right-hand keys), each written on a spare key (2026-11-30). Their encodings come from the NayaFlow binary analysis and the standard HID layout. Only these forms can be written (LEN 4, existing target layer; right-hand modifiers only on a plain keyboard-page key of a layer and on the hold side of a hold-tap, never in a module gesture nor in a hold-tap's tap): the key-action check (`writableKeyActionProblems` in `src/protocol/records.js`) enforces them when the write plan is built; the frame whitelist only checks the frame shape; pinned in `test/layer-actions.test.js`;
- a whole layer in one colour, sent as several successive LED commands (log not kept; the splitting is tested in `test/led-colors.test.js`);
- layer LED effects (Breathe, Swirl, Solid, on several layers; log not kept; NayaFlow's frames are reproduced in `test/layer-effects.test.js`);
- mod-tap, a hold-tap whose hold is a modifier key (TYPE 0x03 with a key_press hold `[E0..E7] 00 07 00`, 2026-11-30, e.g. tap A, hold Left Shift: `03 15 01 01 00 c8 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00`). Tap gives the key, hold gives the modifier, with left and right modifiers. The encoding comes from the analysis of NayaCore (docs/PROTOCOL.md §9.3). Only this form is verified (hold = one modifier key, tap = a key without modifier, hold-preferred, 200 ms); another key or a shortcut on hold was verified too (key hold, see below); pinned in `test/mod-tap.test.js`;
- the double tap (TYPE 0x10, 2026-11-30, a key of layer 0: tap = grave accent, double tap = B). One press gives the tap after about 200 ms, two quick presses give the double tap, and holding the key repeats the tap. The encoding comes from the analysis of NayaCore (docs/PROTOCOL.md §9.2 and §9.3); pinned in `test/double-tap.test.js`:
  - The key and its second-set record 0x52 + k are both wrapped in TYPE 0x10, with a 200 ms term.
  - The **Double tap** slot can only be used on a layer where the keyboard already holds the second slot set. On the test keyboard (firmware 0.3.41.0) that is layers 0, 1 and 2: the keyboard added the set to layers 0 and 1 after earlier writes to them (not only a toggle layer write), but whether every layer write makes it add the set is not known (see the toggle layer item above). Elsewhere it is disabled, with the reason.
  - It takes the same tiles as a plain tap: a key or combination, a media key, a shortcut, or a layer action.
  - Also verified on layer 1 (2026-12-01) with a transparent tap (the key's wrapper holds a transparent action) and a digit as double tap: repeated double taps type the digit.
  - A tap-hold read in another form than the one below (another hold, flavour, a double tap with modifiers…) is shown read-only and never written.
  - The post-write verification stays byte for byte.
  - To remove a double tap, clear it (✕ on the slot) or use “Revert to keyboard value”, then write again; or import your backup.
- the tap-hold (2026-12-01, hold side of the double tap, **Tap-hold** slot): a key with a double tap and a tap-hold, whose second-set record 0x52 + k is a 0x10 wrapper around a hold-tap (hold side = the tap-hold, tap side = the double tap). A tap, then a press held, activates the tap-hold action; as observed, the action is triggered at release. The encoding comes from the analysis of NayaCore (docs/PROTOCOL.md §9.2); only this form is verified (hold = MO of an existing layer or one modifier key, tap = a keyboard key without modifier, flavour 0, the key's delay); a letter as tap-hold was verified too (key hold, see below); pinned in `test/tap-hold.test.js`;
- the key hold (2026-12-01, a key or a shortcut on **Hold** or **Tap-hold**: hold side = key_press of any key other than a bare modifier key, docs/PROTOCOL.md §9.3): a letter and a shortcut with modifiers on **Hold**, and a letter as **Tap-hold**, written by naya-create-web. The hold key auto-repeats while held. With a double tap and no tap-hold, holding the second press repeats the double-tap key; holding a single press repeats the hold action. A media key on the hold side was not tried; pinned in `test/key-hold.test.js`;
- the per-key delay (2026-12-01, a double-tap key set to 1000 ms; NayaFlow itself only writes one delay, 200 ms, for the whole keyboard). The single tap came out after a clearly perceptible wait of about 1 s (barely perceptible at 200 ms); in an xev trace the single taps were never closer than about 930 ms apart, even when tapping faster, and each one had a short press→release (about 50 to 130 ms) generated by the keyboard. Verified by use, not measured precisely; a hold delay other than 200 ms was not tried on its own (docs/PROTOCOL.md §9.3); pinned in `test/delay.test.js`.

Checked only against capture replays and the fake keyboard: hold-tap, MO (layer) actions, and restoring a backup.

## Development

Requirements: Node (version pinned in `mise.toml`). No dependency to install.

```sh
mise install
npm test
```

**Code structure**

- `src/protocol/`, `src/model/`, `src/device/`: protocol core (framing, whitelist, records, profile, session, fake keyboard, Web Serial transport). The JSDoc at the top of each module describes its API.
- `src/model/module-settings.js`: the single table of module settings and gestures (indices, ranges, encoding, editable slots, combined values), shared by the model, the whitelist and the interface.
- `src/ui/`: interface (native ES modules, no framework). Logic without DOM (models, `format.js`, `layout.js`, `keycodes.js`…) is tested under Node; drawn icons are in `action-icons.js`, `button-icons.js` and `icons.js`.
- `src/i18n/`: `en.js` and `fr.js` dictionaries (same keys, checked by the tests).
- `test/`: `node --test test/*.test.js` (files in `test/helpers/` are not tests), including replays of real, anonymised frames (`test/fixtures/*.json`).

**Fixtures.** The fixtures are extracted from `strace` captures of NayaFlow (`strace -f -tt -xx -s 65536`). Raw captures are never committed: only the anonymised JSON files are (UUIDs replaced, BLE and other categories dropped). To regenerate them:

```sh
node tools/extract-fixtures.mjs /path/to/captures [lecture ecriture retour modules gestes gestes2 led couleurs effets]
```

Without a name, every capture is processed. The names are French and are both arguments and file names: `<name>` reads `strace-<name>.txt` and writes `test/fixtures/<name>.json`.

| Name | Content kept |
|---|---|
| `lecture` (read) | full profile read, REMAP and SYSTEM frames |
| `ecriture` (write) | key write sessions, REMAP and SYSTEM frames |
| `retour` (restore) | read-back of the modified state, then the restore write |
| `modules` | module settings writes: module config frames only |
| `gestes` (gestures) | module gesture writes: module config frames only |
| `gestes2` | combined values chosen in NayaFlow: module config frames only |
| `led` | LED combined values on gestures: module config frames only |
| `couleurs` (colours) | LED colour writes: module config and LED map frames |
| `effets` (effects) | layer LED effects: layer list frames only |

**Demo profile.** Regenerate `demo/demo-profile.json` from the `lecture` fixture with `node tools/make-demo-profile.mjs`.

See also [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Protocol documentation

The serial protocol (“ProtocolCDC”), as observed between NayaFlow and the keyboard, is documented in [`docs/PROTOCOL.md`](docs/PROTOCOL.md): framing, commands, data formats, write sequence, and what is confirmed or still a hypothesis.

## License

GPL-3.0-or-later. See [`LICENSE`](LICENSE).

## Trademarks and interoperability

“Naya” and “Naya Create” are trademarks of their respective owners; they are used here only to name the supported hardware. This project aims for interoperability with hardware whose maker has disappeared. The protocol was documented by observing the exchanges between NayaFlow and the keyboard; this repository contains **no Naya code or binaries**.

The key layout reproduces NayaFlow's from positions and sizes measured on screen; the outlines are redrawn here. The module settings screen follows NayaFlow's layout. The module setting icons are Material Icons (Apache License 2.0), see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). All other icons, including those of the Touch, Track and Tune modules, are drawn for this project.
