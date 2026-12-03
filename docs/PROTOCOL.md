> French version: [PROTOCOL.fr.md](PROTOCOL.fr.md)
# The "ProtocolCDC" serial protocol of Naya Create keyboards

> Published copy of the specification. The paths `analysis/…` and `scripts/…` refer to the original study folder, which is not published. The traceability of (G) claims to the decompiled code (source functions, fingerprint of the analysed binary) is not published.

This document describes the USB CDC-ACM protocol that the NayaFlow configuration tool uses, through its NayaCore service (v6.11.0), to talk to Naya Create keyboards: the Left and Right halves and the Track, Touch and Tune modules. The vendor, Naya B.V., went bankrupt. The goal is interoperability: to allow a free reimplementation.

Observed keyboard firmware: 0.3.41.0, on both halves.

## Sources and conventions

Each claim carries a source marker:

| Marker | Source |
|---|---|
| **(C)** | Seen in a strace capture (`strace -f -tt -xx -s 65536`, dated from the logs). Five captures, all valid (checksum and EOT) with `scripts/decode-capture.py`. Three date from 2026-11-25: `analysis/strace-lecture.txt` (12:56:04 to 12:58:47, read only, 228 frames); `analysis/strace-ecriture.txt` (session of 14:10:50, 4 flashes, 1,750 frames); `analysis/strace-retour.txt` (session of 14:19:17, read-back of the modified state then a restore flash; capture stopped; the frozen file is 72,368,721 bytes, holds 354 frames and its last frame is at 14:20:36.758). `strace-ecriture.txt` and `strace-retour.txt` trace only flow-bg-server and NayaCore (`--seccomp-bpf`). `strace-modules.txt` and `strace-gestes.txt` date from 2026-11-26: `analysis/strace-modules.txt` (session of 11:10:27, from 11:10 to 11:20, 6 flashes of module settings and of one gesture, 1,354 frames; capture stopped; the frozen file is 171,433,574 bytes and its last frame is at 11:20:27.388); `analysis/strace-gestes.txt` (session of 12:28:44, from 12:28 to 12:36, 4 flashes of module gestures, 636 frames; capture stopped; the frozen file is 96,159,821 bytes and its last frame is at 12:36:39.159). Only the Left was plugged in during these two sessions. Added on 2026-11-30: `analysis/strace-effets.txt` (session of 09:27:14, from 09:27 to 09:32, 5 flashes, 850 frames, Left only): LED effects of a layer, first list write and first multi-packet write (§10.1). |
| **(J)** | Seen in the NayaCore logs (`…/NayaFlow/logs/core/*.log`), in particular the log of the read session (12:57:30), the one of 12:19:54 that contains the flashes of 12:30 and 12:33, the one of 12:10:45 that contains a detection text fallback, those of 14:10:50 and 14:19:17 that go with the write captures, and those of 2026-11-26 at 11:10:27 and 12:28:44 that go with the module and gesture captures. Added to these: the flow-bg-server log during the write capture (`logs/run15-strace.log`), which traces database saves and flash requests; its internal timestamps are in UTC (local time minus 1 h). Before each flash, NayaCore logs the profile it is about to write, with, for each key, its action name and its bytes ("wire" field). |
| **(B)** | Seen in the NayaFlow database `user-data.db` (always opened read-only), used to give meaning to the bytes of the capture. For writes: original state `import/NayaFlow-Beta/user-data-beta.db`, modified state `import/apres-tests-ecriture-*/user-data.db`; their difference is the ground truth for the flashes of 14:10 to 14:18. A "C+B" marker means: bytes seen in a capture, meaning established by the database. |
| **(G)** | Deduced from the Ghidra decompilation of `NayaCore.exe` v6.11.0 (`analysis/decomp/`). Only 613 functions were exported, which leaves several gaps. The mapping between each (G) claim and its source functions is not published. |
| **(U)** | Module setting definitions of the NayaFlow 1.25.1 interface, a JSON embedded in the `flow-bg-server.exe` server. For each `MS-n` identifier, they give the label, the control type, the bounds and the default value **on the interface side**. This is neither the database nor the firmware. By extension, (U) also marks the other items read in the interface (values of `animation_id` in the `app.asar` front end, profile setting definitions of the server) and what the user sees on the keyboard, by eye. |
| **(H)** | Hypothesis, not verified. |

The document describes formats, values and sequences. It does not reproduce decompiled code.

BLE addresses and device identifiers (USB serial numbers, names) are replaced with fictitious values: `aa bb cc dd ee 01` for the Left, `aa bb cc dd ee 02` for the Right. The UUIDs of layers and module configs are fictitious too, of the form `00000000-0000-4000-8000-00000000000N`: N = 1, 2 and 3 for layers 0, 1 and 2, N = 4 for config 1 (Touch module).

### What is confirmed and what is not

State established from the five captures (three from 2026-11-25, two from 2026-11-26) and their logs, completed by the one from 2026-11-30 (`strace-effets.txt`) for LED effects, the list write and the multi-packet write.

| Topic | State |
|---|---|
| Frame layout: SOF, addresses, ID, type, length, command, status, EOT | **Confirmed (C+G)** |
| Checksum: XOR of the bytes from CMD_HI to the end of DATA | **Confirmed (C)** on 4,322 frames (228 + 1,750 + 354 + 1,354 + 636), including the frames written by the host. The computing function is missing from the decompiled code (G: the parser only reads the byte) |
| Addresses: host 0x00, Left 0x50, Right 0x51 | **Confirmed (C+G)** |
| Names and codes of all categories and commands | **Confirmed (G)**. 22 (category, command) pairs observed in captures (C), including 3 REMAP writes and SET ACTIVITY TIMEOUTS |
| ID byte = number of remaining packets of a multi-packet response | **Confirmed (C+G)** |
| Status: 0 = final/OK, 1 = continue; error codes 0x11 to 0x19 | Codes from **(G)**. 0 and 1 confirmed **(C)** |
| Detection: MEDIA ID, then FW VERSION, text fallback `fwvchk` / `keyboard_mode_release_toggle` | Binary frames **(C+G)**. Text fallback **(G+J)**: executed and logged (session of 12:10:45), never captured |
| Keymap read: layer list, layer data, key records | **Confirmed (C+B+G)**: the 222 TYPEs (3 layers × 74 keys) match the database |
| Action codes (ZMK "behaviour" types, HID usages, modifiers) | Largely **confirmed (C+G)**. Combo = HID key + modifier mask **(C+B+J)**. LED sub-codes: full table **(G)**, partly cross-checked **(C+B)**; in effect selection, SWIRL and SPEC are swapped compared with the firmware (G+C+U, §9.3). Bluetooth, out and naya sub-codes: **(C)** only |
| Read of module configurations and of the LED map | Format **(C)**. Colour of an LED = hue (u16 LE, degrees, truncated) + saturation (0 to 100, truncated): **(G)**, confirmed in a write **(C)** on 2026-11-26. Switched-off LED `00 00 96` ("LED OFF"): **(G)**, confirmed on the keyboard **(C)** on 2026-11-30. Brightness (V) is never sent: **(G)** only (§9.6) |
| Settings of the Touch, Track and Tune modules | **Confirmed (C+J)** for the 15 settings: index, name and written value (§9.5). Link with the `MS-n` identifiers of the database through **(G+U)**, cross-checked by the database (B) except for Track 0x00 and 0x01. Conversion of ticks per rotation into an angle, with truncation **(C+J+G)**; switches written 1/0 **(C+J)**. Index 0x04 (MODE): never written |
| Module gestures (bindings) | Write format identical to that of a key **(C+J)**; 9 gesture indexes confirmed in writes; clearing a gesture writes none (`07 00`); two-way gestures split over two indexes following the NayaCore rule **(C+G)**. Anomalies **(C+J+B)**: a Track button hold overwrites the tap; the Tune 2-finger pinch is written nowhere; a plain LED action is sent as a null key; a modifier in square brackets is lost. Causes established by **(G)** (§9.5) |
| **Write (flash) of layer data, module config and LED map** | **Confirmed (C+J+B)**: 23 writes captured (15 flashes: 5 on 2026-11-25, 10 on 2026-11-26). One command per modified item, **differential** (only the changed records), a single packet `ID=00 STATUS=00`, acknowledgement with the same CMD and `STATUS=00`, DATA = `[index]`. Record format **identical** to the read format. Then a full read-back and SET ACTIVITY TIMEOUTS |
| Multi-packet write (> 242 bytes) | **Confirmed (C+J)** on 2026-11-30: three full LED maps, each in **one** 0x100E command of 3 packets (ID 02, 01, 00). Host STATUS `00` in each packet; intermediate acknowledgements `STATUS=01`, DATA `[map]`; final acknowledgement `STATUS=00`. The stream is cut in the middle of a record (§10.7) |
| Write of the layer list (WRITE LAYER LIST) | **Confirmed (C+J+G)** on 2026-11-30: a single entry, the one of the modified layer, acknowledgement DATA `00` (§9.1, §10.7) |
| Hold-tap with a key_press hold (mod-tap: hold = a modifier key) | **Confirmed (C+G)** on 2026-11-30, written by naya-create-web (NayaCore FUN_140372350: the hold side takes any binding): tap gives the key, hold gives the modifier, left and right modifiers, read back identical (§9.3). Written only in the form of §9.3 |
| Hold-tap with any other key_press hold (a key or a shortcut: keyboard page with any modifier mask, consumer page with mask 0) | **Confirmed (C+G)** on 2026-12-01, written by naya-create-web (firmware 0.3.41.0), same serialisation as the mod-tap (the NayaCore hold side takes any binding, G): a letter and a shortcut with modifiers on the hold side, and a letter as tap_hold, work; the hold key auto-repeats while held (§9.2, §9.3). A media (consumer) key on the hold side was not tried |
| Double tap: TYPE 0x10 wrapper on key k and on its second-set record 0x52 + k | **Confirmed (C+G)** on 2026-11-30, written by naya-create-web on layer 0: tap after the term, double tap on two quick presses, read back identical (§9.2, §9.3). Also on layer 1 on 2026-12-01 (C), with a 0x10 wrapper around a transparent tap (inner trans `0e`): repeated double taps typed the digit. The tap_hold side of the second set (a hold_tap inside the 0x52 + k wrapper) **confirmed (C+G)** on 2026-12-01, written by naya-create-web: a tap, then a press held, activates the tap_hold action; observed: the action is triggered at release |
| Per-key tapping term other than 200 ms (hold_tap term, 0x10 wrapper terms) | **Confirmed (C)** on 2026-12-01, written by naya-create-web (firmware 0.3.41.0): a double-tap key set to 1000 ms gave a clearly perceptible delay of about 1 s before the single tap came out (barely perceptible at 200 ms); in an xev trace the emitted single taps were never closer than about 930 ms apart, even when tapping faster, and each emitted tap had a fixed short press→release (about 50 to 130 ms) generated by the keyboard. Verified by use, not measured precisely. NayaCore itself only writes one global value (settings table, 200 ms by default) in every term field, so per-key values have never been written by NayaFlow. naya-create-web writes 100 to 1000 ms per key, the same value in every term field of that key (§9.3). Observed through the 0x10 wrapper terms of a double-tap key; a hold_tap term other than 200 was not tried on its own |
| LED effect of a layer (3rd byte of the list entry) | **Confirmed (C+G+U)**: 0 Solid, 1 Breathe, 2 Spectrum, 3 Swirl; read back identical; effect seen on the keyboard (§9.1) |
| Write of the config list, CLEAR ALL DATA, error responses to a write | **Not captured.** Known through (G) only |
| LED commands 0xED, including SET SCANMODE PWM, SET LED MAX BRIGHTNESS and SET LED LAYER OVERRIDE | Never sent by the NayaCore 6.11.0 flash **(G)**; no 0xED frame in the captures **(C)** (§6.5) |
| Timeouts, number of retries, response/request matching | **(G)**, partly. Several key functions are missing |
| Meaning of the BLE STATUS, TEST FLASH, battery and module responses | Partly **(C)** and **(H)** |
| SET ACTIVITY TIMEOUTS: same format as GET (3 × u32 LE), empty response | **Confirmed (C)**, sent at the end of each flash |

## 1. Transport

- Each half shows up as a USB CDC-ACM port, for example `COM33` for the Left and `COM34` for the Right under Wine (J). The baud rate probably does not matter (H): NayaCore sets neither the baud rate nor the parity, it only asserts DTR (G).
- A half can expose other ports: "SystemCDC" in text mode, MCUBoot for updates. These ports use another protocol (G) and are not described here.
- Frames often arrive split over several `read()` calls, in 2 to 5 pieces (C). The stream must therefore be reassembled byte by byte.
- **Only one request in flight per port** (G, C). NayaCore waits 15 ms before each write, sends the request, then waits for the response before the next one (G).

## 2. Frame layout

```
offset : 0    1    2    3    4     5    6       7       8       9 … LEN+5   LEN+6  LEN+7
field  : AA   SRC  DST  ID   TYPE  LEN  CMD_HI  CMD_LO  STATUS  DATA…       CHK    04
```

| Field | Size | Description | Source |
|---|---|---|---|
| SOF | 1 | Always `0xAA` | C, G |
| SRC | 1 | Sender address (§3) | C, G |
| DST | 1 | Recipient address | C, G |
| ID | 1 | Simple requests carry `0x00`. In a sequence of packets, the ID gives the **number of packets remaining after this one**: N-1, N-2, …, 0, for reads (§6.1) as for writes (C, 2026-11-30: 02, 01, 00; §10.7). NayaCore calls it "ID". | C, G |
| TYPE | 1 | Command category (§4) | C, G |
| LEN | 1 | Number of bytes from CMD_HI to the end of DATA, i.e. **3 + len(DATA)**. Minimum 3. Maximum observed and enforced by NayaCore: 0xF5 (DATA ≤ 242) | C, G |
| CMD | 2 | Command code, **big-endian** (`10 02` = 0x1002) | C, G |
| STATUS | 1 | Status, or continuation flag (§5) | C, G |
| DATA | LEN-3 | Payload | C |
| CHK | 1 | **XOR** of the LEN bytes from CMD_HI to the end of DATA. The computing function is missing from the decompiled code: the range is established by the capture only | C (4,322/4,322 frames over the five captures) |
| EOT | 1 | Always `0x04` | C, G |

A frame is therefore **LEN + 8** bytes long, and at least 11 (G: the parser requires more than 10 bytes).

Examples (C):

- `aa 00 51 00 fe 03 10 01 00 11 04`: the host sends MEDIA ID REQUEST to the Right. LEN = 3, CHK = 10⊕01⊕00 = 0x11.
- `aa 51 00 00 fe 07 10 02 00 00 03 29 00 38 04`: the Right's response to GET FW VERSION. STATUS 0, DATA `00 03 29 00`, i.e. version 0.3.41.0.

### Reception and resynchronisation (G)

1. As long as the buffer holds fewer than 11 bytes, or fewer than LEN + 8, the frame is incomplete: wait for more.
2. The parser then checks the EOT, then runs a field-by-field validator (missing from the decompiled code). Its error messages name, in order: header, sender, destination, ID, type, length, command, status, data, checksum, EOT. The exact validation rules are not known (H: SRC and DST must be 00/50/51, TYPE must be a known category).
3. If the frame is valid, LEN + 8 bytes are consumed.
4. On error ("Invalid … received. Trimming packet."), the first byte is removed, everything up to the next `0xAA` is discarded, then parsing starts again. If there is no `0xAA` left, the buffer is emptied.

## 3. Addresses

| Value | Device | Source |
|---|---|---|
| `0x00` | Host (NayaCore). The frame builder always writes SRC = 00. | C, G |
| `0x50` | Naya Create **Left** | C, G |
| `0x51` | Naya Create **Right** | C, G |

- A response swaps SRC and DST: `aa 50 00 …` (C).
- `_getDestination` (G) only knows these two addresses. For an unknown device type, it falls back to 0x50.
- No module, dongle or broadcast address appears as a destination (C, G). Modules are reached *through* the half that carries them, via the MODULES category.
- The bytes `0x40` (Left module) and `0x11` (Right module) that appear in MODULES responses are probably module identifiers (H, §6.4).
- With one fd per port (C): during detection, fd 78 = Left and fd 81 = Right. These ports are closed at 12:57:35.6, then reopened as fd 92 = Left and fd 97 = Right. The mapping is checked against the frame addresses. The numbers change from one session to the next: 77/81 then 95 (Left) / 99 (Right) in the write capture, 78/82 then 95 (Left) / 100 (Right) in the restore capture, 74 then 81 in the module capture, 75 then 81 in the gesture capture (Left only).

## 4. Categories (TYPE byte)

| TYPE | NayaCore name | Role | Source |
|---|---|---|---|
| `0x30` | REMAP | Keymap, module configs, LED map | C, G |
| `0xBE` | BLE | Bluetooth: addresses, pairing, name, profiles | C, G |
| `0xCA` | IC CHARGER | No named command | G |
| `0xDE` | MODULES | Track, Touch and Tune modules | C, G |
| `0xED` | LED | Immediate lighting | G |
| `0xEE` | POWER | Reboots | G |
| `0xF1` | FIRMWARE | No named command | G |
| `0xFA` | SPIFLASH | Diagnostics and formatting of the SPI flash | C, G |
| `0xFE` | SYSTEM | Version, battery, inactivity timeouts, etc. | C, G |
| `0xFF` | (internal) | NayaCore pseudo-commands, never sent: WAIT 0x1000, VERIFY FLASH 0x1001, ENQUEUE READ LAYERS 0x1002, GET MODULE INFO IF PRESENT 0x1003 | G |

The names of categories and commands come from the NayaCore tables (G).

## 5. STATUS byte

- **Read request**: 0x00 (C). For multi-packet REMAP reads, the host sends 0x00 for the first packet, then **0x01 to request the next packet** (C).
- **Write packet**: 0x00 for a single-packet write (C, 23 REMAP writes out of 23, plus SET ACTIVITY TIMEOUTS). Also 0x00 in **every** packet of a multi-packet write, including non-final ones (C, 2026-11-30, §10.7). Unlike reads, the host never sends 0x01.
- **Response** (G):

| Value | REMAP (0x30) | Other categories |
|---|---|---|
| `0x00` | Final Packet/Success | OK |
| `0x01` | Multi Packet/Continue: more packets follow | Continue |
| `0x11` | Invalid Command | (unknown) |
| `0x12` | Busy: the host retries | |
| `0x13` | Memory Full | |
| `0x14` | Invalid Format | |
| `0x15` | Save Failed | |
| `0x16` | Load Failed | |
| `0x17` | NVS | |
| `0x18` | No Data | |
| `0x19` | Invalid ID | |

In captures, only 0x00 and 0x01 appear (C). In write acknowledgements: 0x00 for a single packet or the last packet, 0x01 for each non-final packet (C, 2026-11-30).

## 6. Command table

Direction legend: H→K = from host to keyboard. Except KEYSCAN EVENT (an unsolicited message from the keyboard), commands are H→K requests followed by a K→H response with the same TYPE and the same CMD. "✔" in the Capt. column means the command was observed in a capture. All names come from (G).

The request and response formats only cover DATA, i.e. what follows STATUS.

### 6.1 REMAP (0x30)

| CMD | Name | Capt. | Request DATA | Response DATA |
|---|---|---|---|---|
| 0x1001 | READ LAYER LIST | ✔ | `00` | `00` + list entries (§9.1) |
| 0x1002 | WRITE LAYER LIST | ✔ | `00` + modified entries (C+G, §9.1, §10.7) | `00` (C) |
| 0x1003 | READ LAYER DATA | ✔ | `[layer]` | `[layer]` + chunk of the key stream (§9.2) |
| 0x1004 | WRITE LAYER DATA | ✔ | `[layer]` + modified records (§10.4) | `[layer]` (C) |
| 0x1005 | READ MACRO LIST | | `00` (H, probe below) | ? |
| 0x1006 | WRITE MACRO LIST | | ? | ? |
| 0x1007 | READ MACRO DATA | | `[macro]` (H, probe below: `00` only) | ? |
| 0x1008 | WRITE MACRO DATA | | ? | ? |
| 0x1009 | READ MODULE CONFIG LIST | ✔ | `00` | `00` + list entries (§9.4) |
| 0x100A | WRITE MODULE CONFIG LIST | | `00` + entries (G) | |
| 0x100B | READ MODULE CONFIG DATA | ✔ | `[config]` | `[config]` + record stream (§9.5) |
| 0x100C | WRITE MODULE CONFIG DATA | ✔ | `[config]` + modified records (§10.4) | `[config]` (C) |
| 0x100D | READ LED MAP DATA | ✔ | `[layer]` | `[layer]` + LED stream (§9.6) |
| 0x100E | WRITE LED MAP DATA | ✔ | `[layer]` + modified LED records (§10.4), in several packets beyond 242 bytes (§10.7) | `[layer]` (C) |
| 0x10CA | CLEAR ALL DATA | | `00` (G) | timeout 11.5 s (G) |

**Multi-packet reads** (C):

1. The host sends `STATUS=00, DATA=[index]`.
2. The keyboard responds with at most 242 bytes of DATA. While packets remain, it sets `STATUS=01` and `ID` = number of remaining packets.
3. The host sends the same request again with `STATUS=01` until it receives `STATUS=00` (ID=00).

Each response packet starts again with the index byte. The rest is a **continuous stream**: a record can be split between two packets. Remove the index from each packet and concatenate the rest.

Example, layer 0 (C):

| Request STATUS | Response ID | Response STATUS | LEN |
|---|---|---|---|
| 00 | 02 | 01 | 245 |
| 01 | 01 | 01 | 245 |
| 01 | 00 | 00 | 98 |

**Macros (0x1005 to 0x1008)** (G, B, H). NayaCore v6.11.0 has **no macro implementation**: the four commands exist as names only. Its REMAP write sequencer (`_remapStartStep`, FUN_1402f98c0) falls into its default case for them, its response handler (`_handleRemapReadResponse`, FUN_140308790) has no parser for a macro list or macro data, and a key action of TYPE 0x02 (macro) is serialised as `07` (none, §9.3). NayaFlow does model macros on its side (B, U): a `macros` table, step tables per kind (standard key, mouse, text, loop, wait), and a key bound to a macro carries an action named `TRIGGER_MACRO_<uuid>`. None of this reaches the keyboard. Whether firmware 0.3.41.0 answers the macro reads is unknown.

naya-create-web offers a **read-only probe** (debug mode, Backup view, “Probe macros (read only)”). It sends READ MACRO LIST with the READ LAYER LIST request shape, `aa 00 50 00 30 04 10 05 00 00 15 04` (continuation: STATUS 01, `aa 00 50 00 30 04 10 05 01 00 14 04`, at most 16 packets). Only if that list ends with STATUS 00 and a non-empty payload does it send READ MACRO DATA for macro 0, `aa 00 50 00 30 04 10 07 00 00 17 04` (continuation `… 10 07 01 00 16 04`). Each request has a 1.5 s timeout. A timeout, an error STATUS, an unexpected frame or a malformed response ends the probe; incoming bytes are then dropped for 500 ms, so that a late response is not taken for a later request. The whitelist allows exactly these four frames. WRITE MACRO LIST and WRITE MACRO DATA stay refused. Result (C, 2026-12-01, firmware 0.3.41.0): the keyboard answers READ MACRO LIST with **STATUS 0x11 (Invalid Command)**, one packet, no payload: `aa 50 00 00 30 04 10 05 11 00 04 04`. READ MACRO DATA was therefore not sent. **This firmware does not implement the macro commands**; macros stored in the keyboard are not possible with it.

### 6.2 SYSTEM (0xFE)

| CMD | Name | Capt. | Response DATA (capture) |
|---|---|---|---|
| 0x1001 | MEDIA ID REQUEST | ✔ | empty. Used for detection (§7). |
| 0x1002 | GET FW VERSION | ✔ | 4 bytes `a b c d`, i.e. version a.b.c.d (`00 03 29 00` = 0.3.41.0) |
| 0x1003 | MODULE BATTERY RECOVERY | | |
| 0x1004 | GET HW ID NUMBER | | |
| 0x1005 | SET HOST OS | | |
| 0x1006 | GET KB BATTERY LEVEL | ✔ | 2 bytes, e.g. `10 06`, `0f fd`, `10 17`. (H) voltage in mV, big-endian (4102, 4093, 4119 mV) |
| 0x1007 | SET RELEASE MODE | | |
| 0x1008 | TOGGLE KEYSCAN MODE | | |
| 0x1009 | KEYSCAN EVENT | | Unsolicited message from the keyboard, routed separately (G) |
| 0x100A | SET ACTIVITY TIMEOUTS | ✔ | Empty response, STATUS 0. Request: 12 bytes, same format as the response to 0x100B (C: `90 5f 01 00 e0 93 04 00 30 75 00 00`). Sent at the end of each flash (§10.2) |
| 0x100B | GET ACTIVITY TIMEOUTS | ✔ | 12 bytes = 3 × u32 LE: 90,000, 300,000 and 30,000. (H) milliseconds |

### 6.3 BLE (0xBE)

| CMD | Name | Capt. | Response DATA (capture) |
|---|---|---|---|
| 0x1001 | SET PAIR ADDRESS | | |
| 0x1002 | GET PAIR ADDRESS | ✔ | 6 bytes: BLE address of the other half |
| 0x1003 | UNPAIR PAIR ADDRESS | | |
| 0x1004 | UNPAIR ALL PAIRS | | |
| 0x1005 | GET ALL PAIRS | | |
| 0x1006 | GET BLE NAME | ✔ | `[length][ASCII text]`, e.g. `0b` + "DefaultName" |
| 0x1007 | SET BLE NAME | | (H) same format |
| 0x1008 | GET BLE ADDRESS | ✔ | 6 bytes |
| 0x1009 | SELECT BLE PROFILE | | |
| 0x100A | CLEAR BLE PROFILE | | |
| 0x100B | SELECT BLE OUT | | |
| 0x100C | GET BLE STATUS | ✔ | 239 structured bytes: increasing counter, own address, peer address, per-profile blocks (H). Polled every 5 to 6 s on the Left. |
| 0x100D | GET DONGLE ADDR | | |
| 0x100E | GET SLOTX ADDR | | |
| 0x100F | GET BLE FW VERSION | ✔ | 1 byte (`02`) |
| 0x1010 | CLEAR ALL SPLIT LINKS | | |

Cross-check (C): the BLE address of the Left (anonymised here as `aa bb cc dd ee 01`) equals the PAIR ADDRESS of the Right. The reverse also holds: the BLE address of the Right (anonymised as `aa bb cc dd ee 02`) equals the PAIR ADDRESS of the Left. In other words, the PAIR ADDRESS of one half is the BLE address of the other.

### 6.4 MODULES (0xDE)

| CMD | Name | Capt. | Response DATA (capture) |
|---|---|---|---|
| 0x1001 | SEND HANDSHAKE | ✔ | 2 bytes: `01 40` (Left) or `01 11` (Right). (H) module present + module identifier. Response in about 100 ms. |
| 0x1002 | MODULE DETECT | | |
| 0x1003 | CHECK HANDSHAKE | | Not implemented in NayaCore (G) |
| 0x1005 | MODULE FWUP | | |
| 0x1006 | RESET MODULE | | |
| 0x1007 | GET ADDRESS | | |
| 0x1008 | GET MODULE FW VERSION | ✔ | 6 bytes: `40 00 00 02 03 03` (Left) or `11 00 00 02 03 03` (Right). (H) module identifier, 2 unknown bytes, then version 2.3.3. |
| 0x1009 | GET BATTERY | | |
| 0x100A | MODULE FILE FW VERSION | | |
| 0x100B | GET PRECISE BATTERY LEVEL | ✔ | 3 bytes, e.g. `10 36 00` or `10 9f 00`. (H) mV big-endian + 1 byte. The Left also returned `10 0f 00` and `10 1c 00`. |

### 6.5 SPIFLASH (0xFA), POWER (0xEE), LED (0xED)

| TYPE | CMD | Name | Capt. |
|---|---|---|---|
| FA | 0x1001 | TEST FLASH | ✔ |
| FA | 0x1002 | FORMAT PARTITION | |
| FA | 0x1006 | ERASE CHIP | |
| EE | 0x10AE | MCU BOOT RESET | |
| EE | 0x10BE | DFU RESET | |
| EE | 0x10CE | NORMAL RESET | |
| ED | 0x1003 to 0x1014 | LEDs ON, LEDs OFF, TOGGLE LEDs, LEDs INCREMENT, LEDs DECREMENT, LED ADJUST BRIGHTNESS, LEDs RED, LEDs GREEN, LEDs BLUE, LEDs WHITE, LEDs EFFECT CYCLE, LEDs HUE SATURATION, LEDs HALT, LEDs RESUME, SELECT LEDs EFFECT, SET SCANMODE PWM, SET LED MAX BRIGHTNESS, SET LED LAYER OVERRIDE (in code order) | |
| ED | 0x1050 | LEDs RGB BRIGHTNESS | |
| ED | 0x10D1 | FORCE LEDs ON | |
| ED | 0x10D2 | FORCE LEDs OFF | |

**Response to TEST FLASH** (C, cross-checked with the log):

- The first two bytes concern the Slot1 partition: `[status][?]`.
- Then come 6-byte blocks per partition, in the order Layout (NVS), Log, Reserve, Setting, M_Firmware.
- A block holds `[status][RC open][RC mount][RC file open][RC file read][RC file write]`.
- Statuses: 0 = Not Detected, 1 = Detected, 3 = Mounted.
- The Left returns 5 blocks (32 bytes); the Right returns 3 (20 bytes), with Layout at status 0.

Timeouts: 20 s for SPIFLASH, 11.5 s for POWER (G).

**LED commands (0xED).** None appears in the captures (C). Their DATA starts with a "target" byte, followed by the arguments (G): a step or a brightness ≤ 100 for 0x1006 to 0x1008; `[H hi][H lo][S]` for HUE SATURATION, H big-endian ≤ 360 and S ≤ 100; an effect for SELECT LEDs EFFECT. NayaCore never builds SELECT LEDs EFFECT on its own (G); the effect of a layer goes through the layer list (§9.1), not through 0xED.

- **SET SCANMODE PWM (0x1012), SET LED MAX BRIGHTNESS (0x1013) and SET LED LAYER OVERRIDE (0x1014) are never sent by NayaCore 6.11.0** (G). The flash plans them at the end of the sequence (§10.2), but only if a table of minimum versions declares them supported. For 0xED, this table only knows 0x1003 to 0x1011, 0x1050, 0x10D1 and 0x10D2. The three commands are therefore always skipped.
- Their values come from the profile settings, table `settings` of the database (G): PWM scanmode, maximum brightness, led_layer_override. The table is empty in the current database (B). Planned arguments: `FF` then the value (G); this DATA format remains (H).
- Two NayaCore bugs, without effect as long as these commands are not sent (G): the maximum brightness is converted to decimal text and then parsed back as hexadecimal (100 would give `01 00`, 50 would give 0x50 = 80); led_layer_override is only true if the database holds "on", whereas the interface only writes "until_keyboard_restart" or "until_layer_change" (G+U).

## 7. Initialisation sequence

### 7.1 Detection ("broker"), one port at a time

Sources: (C) for the capture from 12:57:33 to 12:57:35, (G) for the detection logic, (J) for the text fallback seen in the log of 12:10:45.

1. "Pre-checking buffer state" (J): NayaCore reads whatever is left on the port.
2. **MEDIA ID REQUEST.** NayaCore sends the fixed frame `aa 00 5X 00 fe 03 10 01 00 11 04`. X is 0 or 1 depending on the type of half, which NayaCore already knows, probably from USB enumeration (H).
3. The half is recognised if the buffer contains exactly the echo `aa 5X 00 00 fe 03 10 01 00 11 04`. The side is read from the SRC byte. The log then shows "ProtocolCDC Left detected on port COM33" (J).
4. **GET FW VERSION.** NayaCore sends `aa 00 5X 00 fe 03 10 02 00 12 04`. The expected response starts with `aa 5X 00 00 fe 07 10` and is 15 bytes long. Bytes 9 to 12 give the version. No minimum version is checked at this point (G).
5. Waits: up to 3 retransmissions of the binary frames (G). The log of 12:10:45 (J) shows a detection timer of about 4 s ("Starting detection timer" at 12:10:46.9, "No protocol response received" at 12:10:50.9) before switching to the text fallback.
6. **Text fallback, if there is no binary response** (G+J). The port is then queried as a "SystemCDC" console, in ASCII. This fallback was actually executed and logged on 2026-11-25 at 12:10:45 (J), but never captured with strace. Delays seen in the log:
   - 0.5 s after the timer ends: `\r\n` is sent ("Sending newline to empty Create buffer");
   - 0.5 s later: `fwvchk\r\n` is sent;
   - about 2.5 s later: **`keyboard_mode_release_toggle\r\n`** is sent. The log calls it "keyboard mode toggle"; the exact text comes from (G). It is a text command, not a frame;
   - about 2.5 s later: `fwvchk\r\n` is sent again;
   - about 2.5 s later, with no response: "Detection failed or completed with errors", then "Broker failed to detect port type".

   Context of this session: the previous log (12:03:01) ends at 12:10:30 on timeouts, without a clean shutdown (J). According to the operator (neither capture nor log), NayaCore had been killed and had left the keyboard in an inconsistent state, which was then fixed by switching the Left off and on again.
   
   (G) A text response containing "Protocol" signals an outdated ProtocolCDC: NayaCore closes the port ("Outdated ProtocolCDC detected"). A malformed binary response `aa 5X 00 00 fe … 04` gives the "DEFECTIVE" diagnosis. The regular expressions that recognise the SystemCDC variants were not found.
7. Once detection succeeds, the port is closed and then reopened by the final ProtocolCDC worker (C: fd 78/81 → 92/97).

### 7.2 Session, once the ports are reopened (C)

Observed from 12:57:38 to 12:57:50:

1. Left: TEST FLASH.
2. Left: BLE GET BLE ADDRESS, GET PAIR ADDRESS, GET BLE NAME, GET BLE FW VERSION, GET BLE STATUS.
3. Left: **profile read** (§8): READ LAYER LIST, READ LAYER DATA ×3, READ MODULE CONFIG LIST, READ MODULE CONFIG DATA ×4, READ LED MAP DATA ×3, then SYSTEM GET ACTIVITY TIMEOUTS.
4. Left: MODULES SEND HANDSHAKE, GET MODULE FW VERSION, GET PRECISE BATTERY LEVEL. SYSTEM GET KB BATTERY LEVEL.
5. Right: TEST FLASH, GET BLE ADDRESS, GET PAIR ADDRESS, GET BLE FW VERSION, then the same MODULES and battery commands.
6. **Periodic polling**, about every 5 to 10 s, on both halves:
   - BLE GET BLE STATUS, on the Left only;
   - MODULES SEND HANDSHAKE, GET MODULE FW VERSION, GET PRECISE BATTERY LEVEL;
   - SYSTEM GET KB BATTERY LEVEL.

**The profile (keymap) is only read and written on the Left** (C for the read and for the write; J: "FlashKeymapToBoard for 1 devices", Left device). The Right receives no REMAP command from it, nor SET ACTIVITY TIMEOUTS; during a flash, it keeps receiving the periodic polling on its own port.

## 8. Profile read

The order is confirmed by the capture (C) and the log of 12:57:30 (J):

1. **READ LAYER LIST**, log "Read layer list data for 3 layers".
2. **READ LAYER DATA** for each layer, log "Read (74) keys for layer: n".
3. **READ MODULE CONFIG LIST**, log "… for 4 modules".
4. **READ MODULE CONFIG DATA** for each config.
5. **READ LED MAP DATA** for each layer. The log shows "Reading data for 3 layer indices" a second time.

The command `python3 -I scripts/decode-capture.py --keymap <capture>` reassembles and splits these streams.

## 9. REMAP data formats

### 9.1 Layer list (C, G)

DATA = `00`, followed by entries `[index][b1][b2][nameLen][name × nameLen]`.

- In captures, each entry is `[i] [i] [effect] 10 [16-byte UUID]` (C); the effect is 00 except during the tests of 2026-11-30. The "name" is the layer UUID in NayaFlow, as raw bytes: for example `00000000-0000-4000-8000-000000000001` (fictitious value) = "QWERTY", layer 0 (B).
- **b1 = `order_id`** of the layer in the database (G). The key of the entry is also `order_id`: NayaCore therefore always writes b0 = b1 (G), which all captures show (C). It is not a DISABLED/TRANSPARENT flag specific to the layer, as was once assumed.
- **b2 = LED effect of the layer** (C+G+U):

| b2 | Effect | `animation_id` in the database | Seen on the keyboard (C+U, 2026-11-30) |
|---|---|---|---|
| `00` | Solid | `solid`, NULL, empty or unknown | Fixed colour from the LED map |
| `01` | Breathe | `breathe` | The brightness of each key rises and falls |
| `02` | Spectrum | `spectrum` | All keys change colour together, over time |
| `03` | Swirl | `swirl` | Scrolling rainbow |

- Source of the value (G+U): the text column `layers.animation_id`, which the interface fills in lowercase. NayaCore compares it case-insensitively. Any other value gives 0, without a message. If the column is missing (old database), the log shows "No animation_id found in the layers table. Defaulting to SOLID."; a NULL value produces no message (G).
- Proof (C+J+U): capture of 2026-11-30 (§10.1). Layer 2 is set to Breathe, Spectrum, Swirl then Solid, with a flash each time. Each flash writes a single entry, b2 = 01, 02, 03 then 00. The read-back returns the same b2, and the log reports no mismatch. The effect changes on the keyboard at each flash.
- This numbering is the one of the upstream ZMK effect enumeration (SOLID 0, BREATHE 1, SPECTRUM 2, SWIRL 3). The NayaCore key action table swaps it for Swirl and Spectrum (§9.3).
- No other per-layer effect parameter: no speed, no brightness, no effect colour (G). Colour goes through the LED map (§9.6); speed and brightness, through LED key actions (§9.3).
- At most 30 layers (index ≤ 0x1D) (G).

### 9.2 Layer data: record stream (C, G)

The reassembled stream is a sequence of records:

```
[key index : 1] [TYPE : 1] [LEN : 1] [DATA : LEN]
```

**Indexes 0x00 to 0x49 (74 keys).** They map directly to `keys.position_id` in the NayaFlow database (C+B: the TYPEs of the 222 records of the 3 layers match `key_bindings.action_type`).

**Indexes 0x4A to 0x51: module slots.** This is **not** TLV: each record is 3 bytes, `[index][value][00]` (C, G).

- Value 1 to 3: module config index (§9.4). In order (C+B, cross-checked with `module_config_bindings`):
  - 0x4A and 0x4B: touch, left and right;
  - 0x4C and 0x4D: track;
  - 0x4E and 0x4F: tune;
  - 0x50 and 0x51: unused.
- Value 0x00: no module, on the base layer.
- Value **0x78**: unassigned on a non-base layer. (H) inherit, like a transparent key.

**Indexes 0x52 to 0x9B: second set of slots** for key `index − 0x52`, for double-tap and tap-hold (G). In captures, only layer 2 contains them, all at `07 00` (none). Layers 0 and 1 stop at 0x51.

**Sub-slots of a key and the two records** (G: NayaCore `Key::serializeBindingData`, FUN_140371770; sub-slot map FUN_1401669d0). A key k (0x00 to 0x49) has four sub-slots: tap (0), hold (1), double_tap (2) and tap_hold (3). Record k carries the pair (tap, hold); record 0x52 + k carries the pair (double_tap, tap_hold). Each pair is serialised the same way:

- both actions: hold_tap, TYPE 0x03 LEN 0x15 (§9.3), hold side then tap side;
- one action: its plain record;
- none: record k is `07 00` (none), or `0e 00` (trans) on a non-base layer as today; record 0x52 + k is `07 00`, meaning "no double tap".

If the key has a double_tap or a tap_hold binding, **both** outputs (record k and record 0x52 + k) are wrapped in TYPE 0x10 (§9.3). Without either, record k stays plain.

NayaCore's full-write path never emits 0x52 or above: its loop (FUN_1402fda70) stops at 0x51. The all-`07 00` second set seen on layer 2, added to layer 0 on 2026-11-30 and to layer 1 by 2026-12-01 (below), is therefore filled in by the firmware.

**Double tap verified on the keyboard** (C, firmware 0.3.41.0, 2026-11-30, written by naya-create-web). On layer 0, one WRITE LAYER DATA (0x1004) carried key k wrapped, `k 10 07 c8 00 01 35 00 07 00` (tap: usage 0x35, grave accent), and its second-set record `(52+k) 10 07 c8 00 01 05 00 07 00` (double tap: usage 0x05, b), both with the 200 ms term. The write was acknowledged and the read-back matched the target. On the keyboard:

- one press gives the tap action, once the term (about 200 ms) has passed;
- two quick presses give the double-tap action;
- holding the key auto-repeats the tap action (repeated single taps).

**Also verified on layer 1, with a transparent tap** (C, firmware 0.3.41.0, 2026-12-01, written by naya-create-web). Record k was a 0x10 wrapper around an inner trans (`0e`), and record 0x52 + k a 0x10 wrapper around a digit key. Repeated double taps typed the digit correctly. A wrapper with an inner trans is therefore verified, as well as a double tap outside layer 0.

The second-set frame is the one predicted from the decompiled code (§9.3, example "double tap b"), byte for byte. The tap_hold side of record 0x52 + k comes from the decompiled code (G) and was **verified on the keyboard on 2026-12-01** (C, firmware 0.3.41.0, written by naya-create-web, format below). A tap_hold alone would serialise exactly like a double tap (plain record in 0x52 + k), so the firmware could not tell them apart; naya-create-web therefore writes a tap_hold only together with a double tap, as the hold_tap pair: hold side = tap_hold (MO of an existing layer, or one modifier key `[E0..E7] 00 07 00`, or any other key or shortcut: a letter verified as tap_hold on 2026-12-01, §9.3), tap side = double_tap (a key without modifier), flavour 0, inside the 0x10 wrapper with the key's term (same value in the wrapper and in the hold_tap, and on record k). Example, key k = grave accent with double tap b and tap_hold LSHIFT, 200 ms: record k unchanged `k 10 07 c8 00 01 35 00 07 00`, record `(52+k) 10 18 c8 00 03 01 01 00 c8 00 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00`. Observed behaviour (C, 2026-12-01): one tap, then a second press held, activates the tap_hold action; the action is triggered at release (as observed, not measured). naya-create-web only writes on a layer whose read already holds 0x52 + k, and it never adds records.

**Key_press on the hold side, observed** (C, firmware 0.3.41.0, 2026-12-01, written by naya-create-web). A key_press of a letter on the hold side of the wire hold_tap (record k) works: holding the key sends the letter, which auto-repeats while held. With a double tap and no tap_hold on the same key, holding the second press repeats the double-tap key; holding a single press repeats the hold action. A shortcut with modifiers on the hold side, and a letter as tap_hold (hold side of the second-set pair), work too. naya-create-web no longer marks these key holds as experimental (§9.3).

**The keyboard fills this set in by itself** (C, firmware 0.3.41.0, 2026-11-30, written by naya-create-web; NayaCore never emits it, see above). WRITE LAYER DATA (0x1004) for layer 0 with a single record, `49 0d 04 01 00 00 00` (key 0x49 → toggle_layer 1), was acknowledged. The read-back of layer 0 then held every previous record unchanged, key 0x49 updated, and 74 new records 0x52 to 0x9B, each `07 00` (none). Before the write, layer 0 stopped at 0x51. Layer 1 was filled in the same way (C, 2026-12-01): it had no 0x52 to 0x9B records at first and held them, all `07 00`, after an earlier write by naya-create-web to layer 1. The fill is therefore neither specific to layer 0 nor to the toggle_layer action. It is still not known whether every layer write triggers it. The write itself worked: one press turns layer 1 on, the next one turns it off. naya-create-web accepts exactly this addition in its post-write verification (records 0x52 to 0x9B absent from the target, all `07 00`; everything else compared byte for byte) and keeps the read-back, with them, as the new reference.

### 9.3 Action codes (TYPE of a record)

These are the NayaCore ZMK "behaviours" (G: table initialiser and serialisation functions). The parameters are `param1` (u32 LE) then, if LEN = 8, `param2` (u32 LE, signed for the mouse).

| TYPE | Behaviour | LEN | Parameters | NayaFlow action | Source |
|---|---|---|---|---|---|
| 0x00 | bluetooth | 8 | p1 = sub-command, p2 = argument: `3,n` = BT_DEVICE_n (n = 1 to 4), `0,0` = BT_CLEAR | `bluetooth` | C+B (values in the capture, names from the database), G (behaviour) |
| 0x01 | key_press | 4 | HID usage LE16, HID page (0x07 keyboard, 0x0C consumer), modifier mask | `key`, `modifier` (usages 0xE0 to 0xE7), `shortcut_alias`, `combo` | C, G |
| 0x02 | macro | | Never sent: NayaCore replaces it with 0x07 | `macro` | G |
| 0x03 | hold_tap ("mod_tap") | 21 | See below | `layer_polite_hold` as hold with a key as tap; any binding as hold (G), e.g. `modifier` | C, G; key_press hold: C (2026-11-30, written by naya-create-web), G; key_press hold other than a modifier key: C (2026-12-01, written by naya-create-web), G |
| 0x04 | grave_escape | | Never sent | | G |
| 0x05 | mo | 4 | p1 = layer index | `layer_polite_hold` as press (MO_LAYER_<uuid>) | C, G |
| 0x06 | naya_integrations | 4 | p1: `0x191` = MODULE_FORCE_CHARGING | `naya` | C+B (value in the capture, name from the database), G (behaviour) |
| 0x07 | none | 0 | — | `none` / DISABLE, or key not defined on the base layer | C, G |
| 0x08 | outputs | 4 | p1: 1 = USB_DEVICE, 2 = BT_OUT | `out` | C+B (values 1 and 2 in the capture, layer 2, keys 0x30 and 0x2F; names from the database) |
| 0x09 | rgb_ug | 8 | See below | `LED` | C, G |
| 0x0A | sticky_key | | Never sent | | G |
| 0x0B | sticky_layer | 4 | p1 = layer | `layer_polite_oneshot` | G; verified on the keyboard on 2026-11-30 (C, written by naya-create-web, firmware 0.3.41.0: one-shot layer, only the next key comes from the target layer) |
| 0x0C | to_layer | 4 | p1 = layer | `layer_rude_toggle` | G; verified on the keyboard on 2026-11-30 (C, written by naya-create-web, firmware 0.3.41.0: the keyboard stays on the target layer) |
| 0x0D | toggle_layer | 4 | p1 = layer | `layer_polite_toggle` | G; verified on the keyboard on 2026-11-30 (C, written by naya-create-web: `49 0d 04 01 00 00 00` on layer 0, one press turns layer 1 on, the next one off; see §9.2 for the second slot set added on that write) |
| 0x0E | trans | 0 | — | Transparent, or key not defined on a non-base layer: a binding deleted in NayaFlow is written this way (C+B+J, §10.5) | C, G |
| 0x0F | mouse | 8 | p1 = sub-type, p2 = signed value: 0 X, 1 Y, 2 static position, 3 buttons (mask 1/2/4/8/0x10 = M1 to M5), 4 vertical wheel (+ = up), 5 and 7 static scroll, 6 horizontal wheel (+ = right), 8 zoom | `mouse`, `value` (modules) | C (0, 1, 3, 4, 6), G. Button M2 = `03 00 00 00 02 00 00 00`, written on a key (C+J, §10.5) |
| 0x10 | double-tap wrapper | 3 + inner LEN | Tapping term (u16 LE), then the inner record without its LEN byte (see below) | Key with a `double_tap` or `tap_hold` binding (§9.2) | G (FUN_140371770); verified on the keyboard on 2026-11-30 (C, written by naya-create-web: tap and double tap of a key on layer 0, §9.2). The tap_hold side (a hold_tap inside the 0x52 + k wrapper) verified on 2026-12-01 (C, written by naya-create-web, §9.2) |

**HID key (TYPE 0x01).** The 4 bytes are: HID usage in bytes 0-1 (little-endian), HID page in byte 2, modifier mask in byte 3 (C+G). The modifiers are the standard HID ones: 0x01 LCTRL, 0x02 LSHIFT, 0x04 LALT, 0x08 LGUI; 0x10 to 0x80 for their right-hand equivalents (right-hand part from the standard HID layout; verified on the keyboard on 2026-11-30: C, written by naya-create-web on a plain key, firmware 0.3.41.0, each bit seen as ControlRight, ShiftRight, AltRight, MetaRight). Examples confirmed against the database (C+B):

| Bytes | Action |
|---|---|
| `29 00 07 00` | ESC |
| `3d 00 07 04` | LALT + F4 |
| `2b 00 07 03` | LCTRL + LSHIFT + TAB |
| `26 00 07 02` | "(" (9 + LSHIFT) |
| `50 00 07 09` | LGUI + LCTRL + LEFT |
| `e1 00 07 00` | LSHIFT |
| `30 00 0c 00` | C_POWER |
| `e9 00 0c 00` | C_VOL_UP |
| `2c 00 07 01` | LCTRL + SPACE |
| `0e 00 07 03` | LSHIFT + LCTRL + K, NayaFlow action `combo` (C+B+J: written by the flash of 14:17:57, §10.5). A combo is encoded exactly like a shortcut: the order of modifiers in NayaFlow does not matter |

**Hold-tap (TYPE 0x03, LEN 21 = 0x15)** (C, G):

| Bytes | Content |
|---|---|
| 0 | TYPE of the "hold" action |
| 1 | TYPE of the "tap" action |
| 2 | Flavour: 0 = hold-preferred (default), 1 = balanced, 2 = tap-preferred, 3 = tap-unless-interrupted |
| 3-4 | Tapping term, u16 LE (200 ms by default) |
| 5-12 | p1 and p2 of the hold action |
| 13-20 | p1 and p2 of the tap action |

Example (C), key 7 of layer 0: `05 01 00 c8 00 | 02 00 00 00 00 00 00 00 | 28 00 07 00 00 00 00 00`. This reads: hold = MO layer 2 ("System"), tap = RETURN, 200 ms.

**Per-key term** (G for the format, C for the behaviour). NayaCore always writes its global tapping term (settings table, 200 ms by default, §10.2) in every term field: bytes 3-4 of a hold_tap, and the term of a 0x10 wrapper on record k and on record 0x52 + k (see below); it never writes a per-key value. naya-create-web can write a **per-key** term of 100 to 1000 ms: for one key, the same value in every term field (hold_tap, inside a 0x10 wrapper too, wire wrapper and second-set wrapper). The firmware honours it: verified on 2026-12-01 (C, written by naya-create-web, firmware 0.3.41.0) on a double-tap key set to 1000 ms. The single tap came out after a clearly perceptible delay of about 1 s (barely perceptible at 200 ms); in an xev trace the emitted single taps were never closer than about 930 ms apart, even when tapping faster, and each emitted tap had a fixed short press→release (about 50 to 130 ms) generated by the keyboard. Verified by use, not measured precisely; a hold_tap term other than 200 was not tried on its own.

**Hold-tap with a key_press hold ("mod-tap")** (C, G). NayaCore serialises the hold side of a hold-tap like any binding (FUN_140372350): a `modifier` binding (a single modifier key) gives hold TYPE 0x01 and, as p1, the 4-byte key_press payload of the modifier key itself, `[usage E0..E7] 00 07 00` (LCTRL E0, LSHIFT E1, LALT E2, LGUI E3, RCTRL E4, RSHIFT E5, RALT E6, RGUI E7; page 0x07, mask 0x00), p2 = 0. This is the representation of a plain modifier key (e.g. `01 04 e1 00 07 00` for LSHIFT, table above). Example, tap A with hold LSHIFT, hold-preferred, 200 ms: `01 01 00 c8 00 | e1 00 07 00 00 00 00 00 | 04 00 07 00 00 00 00 00`. Never seen in a NayaFlow capture. **Verified on the keyboard on 2026-11-30** (C, written by naya-create-web, firmware 0.3.41.0): tap gives the key, hold gives the modifier, with left and right modifiers; read back identical. naya-create-web writes it only in this exact form (hold usage E0..E7, page 07, mask 00, p2 = 0; flavour 0, term 200 ms by default or a per-key term of 100 to 1000 ms (see above), tap = a key without modifier).

**Hold-tap with any other key_press hold ("key hold")** (C, G; written by naya-create-web, **verified on the keyboard on 2026-12-01**, firmware 0.3.41.0). Same serialisation as the mod-tap, with the 4-byte payload of any plain key on the hold side: `[usage LE16] [page] [mask]`, keyboard page (0x07) with any usage a plain key accepts and any modifier mask 0x00 to 0xFF (left and right modifiers), or consumer page (0x0C) with mask 0x00; p2 = 0. Same flavour (0), term (100 to 1000 ms, 200 by default) and tap rules as above. Example, tap K with hold Ctrl+Alt+K (LCTRL 0x01 | LALT 0x04 = 0x05), 200 ms: `03 15 01 01 00 c8 00 | 0e 00 07 05 00 00 00 00 | 0e 00 07 00 00 00 00 00`. Observed behaviour (C, 2026-12-01): a letter on the hold side and a shortcut with modifiers on the hold side work, and so does a letter as tap_hold (§9.2); the hold key auto-repeats while held (a letter repeats). With a double tap and no tap_hold on the same key, holding the second press repeats the double-tap key; holding a single press repeats the hold action. A media (consumer) key on the hold side was not tried. The verified forms (MO, a bare modifier key `[E0..E7] 00 07 00`) are not affected; a modifier key with a non-zero mask is a key hold. naya-create-web no longer marks the key hold as experimental (it did until this verification). A usage unknown to the tables, a consumer key with a mask, a non-zero p2, or a hold TYPE other than MO and key_press (mouse, LED, TO, TG, OSL…) stay refused. A power key (keyboard POWER 0x66, consumer C_POWER 0x30; the tables hold no sleep or wake usage) is refused on the hold side, an accidental long press would fire it; it stays accepted on a plain key and on the tap side.

**LED (TYPE 0x09)**: p1 = operation, p2 = argument. Full table of the NayaCore LED actions (G: table read from the binary). Rows marked ✔ were also seen in a capture against the database (C+B), on keys or in module combined values.

| NayaFlow action | p1 | p2 | Capt. |
|---|---|---|---|
| LED_EFFECT_ON_OFF | 0x00 | 0 | ✔ |
| LED_BRIGHTNESS_UP | 0x07 | 0 | ✔ |
| LED_BRIGHTNESS_DOWN | 0x08 | 0 | ✔ |
| LED_SPEED_UP | 0x09 | 0 | ✔ |
| LED_SPEED_DOWN | 0x0A | 0 | ✔ |
| LED_EFFECT (next effect) | 0x0B | 0 | ✔ |
| LED_SOLID, LED_BREATHE, LED_SWIRL, LED_SPEC (effect selection) | 0x0D | 0, 1, 2, 3 | ✔ |
| LED_COLOR_RED | 0x0F | `0x00006464`: H 0, S 100, V 100 | ✔ |
| LED_COLOR_ORANGE | 0x0F | `0x001E6464`: H 30 | |
| LED_COLOR_YELLOW | 0x0F | `0x003C6464`: H 60 | |
| LED_COLOR_GREEN | 0x0F | `0x00786464`: H 120 | ✔ |
| LED_COLOR_CYAN | 0x0F | `0x00B46464`: H 180 | |
| LED_COLOR_BLUE | 0x0F | `0x00F06464`: H 240 | ✔ |
| LED_COLOR_MAGENTA | 0x0F | `0x010E6464`: H 270 | |
| LED_COLOR_PINK | 0x0F | `0x012C6464`: H 300 | |
| LED_COLOR_WHITE | 0x0F | `0x00000064`: S 0, V 100 | ✔ |

- **Colour (p1 = 0x0F).** The bytes of p2, in frame order (little-endian), are `[V][S][H lo][H hi]` (G). WHITE, written `64 00 00 00`, proves it: for white, S = 0, so byte 0 is V. This order is not the one of the LED map (§9.6), which starts with H and does not carry V.
- MAGENTA is 270° in the NayaCore table, not 300° as one would expect (G: value read; never captured). PINK is 300°.
- **Effect selection (p1 = 0x0D): SWIRL and SPEC are swapped.** NayaCore writes LED_SWIRL with p2 = 2 and LED_SPEC with p2 = 3 (G, C+B). Yet the firmware numbers the effects Solid 0, Breathe 1, Spectrum 2, Swirl 3: this is proven for the layer effect (C+U, §9.1), and it is also the order of ZMK, where p1 0x0D is the "effect" command (RGB_EFS_CMD = 13). A "LED_SWIRL" key would therefore give Spectrum, and "LED_SPEC" would give Swirl (H: not tested on the keyboard). A third-party tool should therefore write p2 = 3 for Swirl and p2 = 2 for Spectrum (H).
- There is no LED_TOGGLE: toggling is LED_EFFECT_ON_OFF (G: the string is absent from the binary).
- p1 values 0x01 to 0x06, 0x0C and 0x0E are not used by NayaCore (G). (H) By analogy with ZMK's RGB_UG, the firmware may handle them.

**Double-tap wrapper (TYPE 0x10)** (G; verified on the keyboard on 2026-11-30, C, written by naya-create-web, §9.2; the tap_hold side verified on 2026-12-01, C, written by naya-create-web):

```
[index] 10 [LEN] [term u16 LE] [inner TYPE] [inner parameters]
```

- The inner record is the plain pair encoding of §9.2 without its LEN byte: LEN = 2 + 1 + inner LEN.
- The term is NayaCore's global tapping term: 200 ms by default, read from an empty settings table. It is the same value as in hold_tap. naya-create-web can write a per-key term instead (100 to 1000 ms, honoured by the firmware, verified on 2026-12-01; see "Per-key term" above).
- Examples, with a = usage 0x04 and b = usage 0x05 (page 07, no modifier):
  - record k, tap a: `k 10 07 c8 00 01 04 00 07 00`;
  - record 0x52 + k, double tap b: `(52+k) 10 07 c8 00 01 05 00 07 00` (written and verified on the keyboard, §9.2);
  - record k, tap usage 0x35 (grave accent): `k 10 07 c8 00 01 35 00 07 00` (written and verified on the keyboard with the previous one, §9.2);
  - record k when the key only has a double tap: `k 10 03 c8 00 07` (inner none);
  - inner hold_tap: LEN 0x18 (2 + 1 + 21).
- naya-create-web writes these forms only:
  - record k: a wrapper of an action allowed on a plain key, of none, of trans (not on layer 0; verified on the keyboard on 2026-12-01, §9.2), or of an allowed hold_tap (MO hold, or a modifier key hold; EXPERIMENTAL: a key or shortcut hold, §9.3);
  - record 0x52 + k: a wrapper of an action allowed on a plain key, or of none, or `07 00` to clear; or a wrapper of a hold_tap = double tap + tap_hold that passes exactly the hold_tap rules of record k (hold MO of an existing layer or one modifier key, or any key or shortcut, tap a key without modifier, flavour 0, term equal to the wrapper's). A tap_hold is never written without a double tap. No trans.
  - Both records are wrapped, or neither.
  - The term must be 100 to 1000 ms (default 200), and equal on record k, on record 0x52 + k and in a hold_tap inside record k. Any edit of the key aligns them on the key's term (record k first).
  - It writes only on a layer whose read already holds 0x52 + k.

**Codes forced to none**: WINDOWS_OS, MAC_OS, TUNE_MODE_L/R and SCROLL_DIRECTION_L/R are sent as TYPE 0x07 (G).

### 9.4 Module config list (C, G)

Same structure as the layer list: DATA = `00`, followed by entries `[index][b1][type][nameLen][name]`. In captures (C; names from the database, B):

| Index | Bytes | Content |
|---|---|---|
| 0 | `00 00 80 05 00 00 00 00 00` | "Empty" config: type 0x80, name of 5 null bytes (H) |
| 1 | `01 01 00 10` + UUID | "Naya Touch Windows", type 0 = TOUCH |
| 2 | `02 02 01 10` + UUID | "Naya Track", type 1 = TRACK |
| 3 | `03 03 02 10` + UUID | "Naya Tune", type 2 = TUNE |

Types 0, 1 and 2 first came from matching against the database (B). They have since been confirmed: the log prefixes the settings and gestures of each config with TOUCH, TRACK or TUNE, and each setting changed in NayaFlow is written to the config of the matching type (C+J, §10.1).

### 9.5 Module config data (C, G)

After the config index byte, the stream contains 40 records (indexes 0x00 to 0x27), in the format `[index][TYPE][LEN][data]`. An index ≥ 0x28 is rejected by NayaCore (G). Config 0 contains 40 records `[i] 00 00`.

**Settings and bindings are told apart by the index, not by TYPE or LEN** (G).

- The first indexes are **setting slots**: 5 for Touch and Track (0x00 to 0x04), 8 for Tune (0x00 to 0x07). The number per type comes from the capture (C); the classification rule, from NayaCore (G).
- A setting is only read if its TYPE is 0x01. Its value is a little-endian integer of LEN bytes; LEN is 1 in all captures (C). NayaCore sign-extends each byte: a value ≥ 0x80 would be read back wrongly (G).
- Beyond the setting slots, any record other than `00 00` is a **binding**. `[i] 00 00` is an empty slot (C: Touch 0x1F to 0x27, Track and Tune 0x24 to 0x27). Classifying by TYPE and LEN would mistake these empty slots for bluetooth bindings (TYPE 0x00).

**Settings table.** The index names form a table shared by the three types (G: strings from the binary). The log shows them in uppercase, prefixed with the type, with the value already converted, for example "TUNE:TICK_ANGLE (0x5) = {3}" (J). Labels, controls, bounds and defaults are those of the interface (U).

| Index | Name (G, J) | Label in NayaFlow (U) | Touch | Track | Tune | Written value | Interface bounds and default (U) |
|---|---|---|---|---|---|---|---|
| 0x00 | POINTER_SPEED | Pointer speed | MS-3 | MS-9 | MS-13 | Integer, as is | 1 to 100; default 10 |
| 0x01 | SCROLL_SPEED | Scroll speed | MS-2 | MS-7 | MS-12 | Integer, as is | 1 to 100; default 50 (Touch), 10 (Track, Tune) |
| 0x02 | POINTER_ACCELERATION | Pointer acceleration | MS-4 | MS-8 | MS-14 | Integer, as is | 1 to 100; default 50 |
| 0x03 | POINTER_ACCELERATION_TOGGLE | Pointer acceleration ON/OFF | MS-5 | MS-10 | MS-15 | "on" → 1, "off" → 0 | Switch; default "on" |
| 0x04 | MODE | none | — | — | — | 0 on all three configs (C) | No interface setting |
| 0x05 | TICK_ANGLE | Ticks per rotation | | | MS-16 | Angle of one tick = integer part of 360 / ticks per rotation | 5 to 170 ticks per rotation; default 72 |
| 0x06 | TICK_CURRENT | Set tick strength | | | MS-17 | Integer, as is | **0** to 100; default 75 |
| 0x07 | TICK_TOGGLE | Toggle ticks | | | MS-18 | "on" → 1, "off" → 0 | Switch; default "on" |

Example (C): changing the Touch pointer speed from 1 to 37 and its acceleration from 20 to 43 writes, in config 1, `00 01 01 25 02 01 01 2b` (§10.1).

Status of this table:

- **Indexes, names and written values: (C+J)** for the 15 settings. The capture of 2026-11-26 (§10.1) changes each of them in NayaFlow: the value appears at the expected index in the write, in the read-back and in the logged profile, which names the index.
- **Link between the interface label and the `MS-n` identifier: (U).** **Link between `MS-n` and the index: (G)**, through the NayaCore function that adds the settings read from the database to a config (disassembled, outside the Ghidra export). Per type, it only accepts the identifiers of the table; any other identifier is rejected ("Invalid correlation id for … config"). There is no MS-1, MS-6 or MS-11 (G, U).
- Cross-check against the database (B): the final state of `module_settings` matches the last write for Touch (1, 30, 50, "on") and Tune (10, 1, 50, "on", 25 ticks, 100, "on"), whose values are distinct. For Track, the final database holds 10 for MS-7 as for MS-9: it does not tell 0x00 and 0x01 apart. It remained to confirm that the value 41 written at 0x00 was indeed entered in "Pointer speed" and the value 19 written at 0x01 in "Scroll speed". The tester does not remember (2026-11-26); in NayaFlow, the "Scroll speed" field is shown before "Pointer speed". The chain label → `MS-n` → index (U+G, the same as for Touch and Tune, where distinct values verify it) gives Pointer speed = 0x00. **Confirmed physically on 2026-11-26 (moving the pointer)**: the Track pointer speed, set from naya-create-web (index 0x00), does act on the pointer.

Conversions:

- **Ticks per rotation → angle (Tune 0x05).** NayaCore computes the angle from the database value, and truncates it to an integer (G). The capture confirms it (C+J): 100 ticks give `03` (360 / 100 = 3.6; rounding to nearest would give 4); 25 ticks give `0e` = 14 (14.4); 36 ticks give 10. The round trip is not exact: to read back, ticks ≈ 360 / angle. The interface warns that the value may be rounded (U). NayaCore applies **no bound** to the number of ticks (G): only the interface bounds (5 to 170, U) limit it. A value of 0 in the database would cause a division by zero, whose converted low byte is 0x00 (G, theoretical case).
- **Switches** (index 0x03 and Tune 0x07). They are stored in the database as the string "on" or "off" (B, U) and written as 1 or 0 (C+J: "off" writes `00`, "on" writes `01`). Only the exact string "on" gives 1; any other value, including "On", gives 0 (G).
- **Sliders.** They are stored in the database as a decimal string (B), and the value is sent as is (C). A non-numeric string counts as 0 (G).
- **Only the settings present in `module_settings` go into the profile** (J+B). The log only lists those that have a row in the database; a setting never touched in NayaFlow has no row, and is never written. So no Track setting appears in the log before the Track rows are created, just before the flash of 11:13:44.
- **NayaCore never writes index 0x04 (MODE)** (C+J): no `MS-n` identifier leads to it (G), and it appears in no write.
- **Bounds.** The bounds in the table are those of the interface (U). The firmware bounds are not known.

**Bindings.** The records that follow the setting slots are bindings, with the same TYPEs as keys. Examples (C):

- Tune: `08 01 04 2c 00 07 01` = LCTRL + SPACE (1-finger tap); `22 … 2b 00 07 00` = TAB (clockwise rotation); `23 … 2b 00 07 02` = LSHIFT + TAB.
- Track: buttons `03/1`, `03/4`, `03/2`, `03/8` for button_1 to button_4; axes `0/±1` and `1/±1`.

A module binding is written exactly like a key binding (C+J): assigning F13 to the Tune 1-finger tap writes `08 01 04 68 00 07 00` (TYPE 0x01, usage 0x68, page 0x07), and restoring LCTRL + SPACE writes `08 01 04 2c 00 07 01` again (§10.1). The consumer page is written the same way: `10 01 04 6f 00 0c 00` = C_BRIGHTNESS_INC.

**Gestures confirmed in writes** (C+J, captures of 2026-11-26, §10.1). Each gesture changed in NayaFlow is written at the index the log gives it, then read back identical:

| Config | Index (log name) | Gesture in NayaFlow | Written (C) |
|---|---|---|---|
| Touch | 0x11 (PINCH_2) | pinch, 2 fingers | `11 01 04 68 00 07 00` (F13) |
| Touch | 0x12 (SPREAD_2) | spread, 2 fingers | `12 01 04 69 00 07 00` (F14) |
| Touch | 0x19 (TAP_4) | tap, 4 fingers | cleared: `19 07 00`; restored: `19 01 04 2b 00 07 00` |
| Track | 0x0B (BUTTON_1) | hold of button 1 (see below) | `0b 01 04 6a 00 07 00` (F15) |
| Tune | 0x08 (TAP_1) | tap, 1 finger | `08 01 04 68 00 07 00` (F13) |
| Tune | 0x10 (UP_2) and 0x11 (DOWN_2) | vertical, 2 fingers, combined "SCROLL_UP − SCROLL_DOWN" | `10 0f 08 04 00 00 00 ff ff ff ff` (SCROLL_DOWN) and `11 0f 08 04 00 00 00 01 00 00 00` (SCROLL_UP) |
| Tune | 0x15 (PINCH_OUT_2) | spread, 2 fingers | `15 01 04 6c 00 07 00` (F17) |
| Touch | 0x11 and 0x12 | pinch and spread, 2 fingers, combined V_VOLUME then V_LED_BRIGHTNESS | `11 01 04 ea 00 0c 00` (C_VOL_DOWN), `12 01 04 e9 00 0c 00` (C_VOL_UP); `11 09 08 08 00 00 00 00 00 00 00` (LED_BRIGHTNESS_DOWN), `12 09 08 07 00 00 00 00 00 00 00` (LED_BRIGHTNESS_UP) |
| Track | 0x09 (ROTATE_CW) and 0x0A (ROTATE_CCW) | rotation, combined V_MOUSE_HORIZONTAL then V_MOUSE_VERTICAL | `09 0f 08 00 00 00 00 ff ff ff ff` (MOUSE_LEFT), `0a 0f 08 00 00 00 00 01 00 00 00` (MOUSE_RIGHT); `09 0f 08 01 00 00 00 01 00 00 00` (MOUSE_DOWN), `0a 0f 08 01 00 00 00 ff ff ff ff` (MOUSE_UP) |
| Tune | 0x14 (PINCH_IN_2) and 0x15 | pinch and spread, 2 fingers, combined V_VOLUME, then no action, then V_LED_SPEED | `14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00`; `14 07 00`, `15 07 00`; `14 09 08 09 00 00 00 00 00 00 00` (LED_SPEED_UP), `15 09 08 0a 00 00 00 00 00 00 00` (LED_SPEED_DOWN) |
| Tune | 0x18 (UP_3) | up, 3 fingers: C_VOLUME_UP, then LED_BRIGHTNESS_UP (plain LED action) | `18 01 04 e9 00 0c 00`, then `18 01 04 00 00 00 00` (null key) |

- **Clearing a gesture writes none (`07 00`)** (C+J), not `00 00` nor trans: this also holds for a slot that was already `07 00` originally (Touch 0x11 and 0x12, Tune 0x15 on restore). A slot at `07 00` accepts a new binding.
- **Two-way gestures.** A combined gesture "A − B" takes two indexes: the 1st action goes to the low index of the pair that NayaCore associates with the gesture, the 2nd to the high index (G). The write confirms it (C): for the Tune 2-finger vertical (pair 0x10/0x11), SCROLL_UP, the 1st action, is written at 0x11 and SCROLL_DOWN at 0x10. The log names (UP_2 at 0x10) therefore do not follow the direction of the action.
  (G) For a pair, NayaCore splits `action_code` on "-": 2 segments "A - B" give two combo keys, square brackets removed; 3 segments "TYPE - A - B", one shared type, taken from the 1st segment with its case; 4 segments "TA - TB - A - B", one type per action. With 1 segment, or 5 or more, nothing is written and nothing is logged.
- **Columns `invert`, `direction`, `threshold` and `mode` of `module_bindings`** (G, never captured). NayaCore selects them, but only reads `behavior`, `action_code`, `invert` and `action_type` by name. **`direction`, `threshold` and `mode` have no effect** on the written bytes. **`invert` ≠ 0 swaps the two actions of a two-way gesture**: the 1st goes to the high index, the 2nd to the low index. It has no effect on a single-slot gesture or on the Track buttons. naya-create-web writes this swapped pair (its “Invert direction” switch, on a combined value: same bytes as NayaFlow with `invert = 1`, both halves in the same command). It is experimental: no inverted pair has been captured, and its effect on the keyboard is not yet verified (H).
- **Hold of a Track button: overwrite** (C+J+B). Assigning F15 to the "hold" of button 1 writes F15 at 0x0B, the BUTTON_1 slot, in place of the tap (M1, `0b 0f 08 03 00 00 00 01 00 00 00`), which the log also replaces.
  Cause (G): NayaCore does associate a sub-slot with each button gesture (tap 0x000B, hold 0x010B, double tap 0x020B, tap-hold 0x030B; likewise for buttons 2 to 4, at 0x0C to 0x0E), but does not serialise it. **The tap, hold, double tap and tap-hold of button n all land on the same index, 0x0B + (n − 1)**, and each binding read replaces the previous one: a slot holds only one action. The `module_bindings` rows are read unsorted (G); their order is in practice the insertion order (H), hence the hold, created after the tap, wins. NayaCore never writes a hold_tap (0x03) in a module config (G). (H) A third-party tool could try a hold_tap in the layer format (`0b 03 15 …`) in a button slot, with no guarantee that the firmware accepts it. Double tap has no known encoding. NayaCore rejects double tap on Touch and Tune (G: "Encountered unsupported double tap behaviour …"), not on Track.
- **Combined values: NayaFlow catalogue** (frontendType "value" of `flow-bg-server.exe`; C for the values written in captures). The actionCode is "1st − 2nd"; the 1st action goes to the low index of the gesture (rule above):

  | actionId | 1st action | 2nd action | Written in a capture (C) |
  |---|---|---|---|
  | V_SCROLL_VERTICAL | SCROLL_UP `0f 08 04 00 00 00 01 00 00 00` | SCROLL_DOWN `0f 08 04 00 00 00 ff ff ff ff` | Tune 2-finger vertical; Track rotation (from naya-create-web, 15:07) |
  | V_SCROLL_HORIZONTAL | SCROLL_LEFT `0f 08 06 … ff ff ff ff` | SCROLL_RIGHT `0f 08 06 … 01 00 00 00` | seen in reads only |
  | V_MOUSE_VERTICAL | MOUSE_DOWN `0f 08 01 … 01 00 00 00` | MOUSE_UP `0f 08 01 … ff ff ff ff` | Track rotation |
  | V_MOUSE_HORIZONTAL | MOUSE_LEFT `0f 08 00 … ff ff ff ff` | MOUSE_RIGHT `0f 08 00 … 01 00 00 00` | Track rotation |
  | V_VOLUME | C_VOL_DOWN `01 04 ea 00 0c 00` | C_VOL_UP `01 04 e9 00 0c 00` | Touch and Tune pinch/spread |
  | V_BRIGHTNESS | C_BRIGHTNESS_DEC `01 04 70 00 0c 00` | C_BRIGHTNESS_INC `01 04 6f 00 0c 00` | Tune 2-finger vertical (restore G4) |
  | V_VERTICAL | DOWN `01 04 51 00 07 00` | UP `01 04 52 00 07 00` | no |
  | V_HORIZONTAL | LEFT `01 04 50 00 07 00` | RIGHT `01 04 4f 00 07 00` | no |
  | V_LED_BRIGHTNESS | LED_BRIGHTNESS_DOWN `09 08 08 00 00 00 00 00 00 00` | LED_BRIGHTNESS_UP `09 08 07 00 00 00 00 00 00 00` | Touch pinch/spread |
  | V_LED_SPEED | LED_SPEED_UP `09 08 09 00 00 00 00 00 00 00` | LED_SPEED_DOWN `09 08 0a 00 00 00 00 00 00 00` | Tune pinch/spread |

  An LED combined value is written as rgb_ug (TYPE 0x09), like an LED key in a layer (C, `strace-led.txt`). The 2-finger pinch/spread of the Touch (pair 0x11/0x12) and of the Tune (pair 0x14/0x15) accept a combined value (C, `strace-gestes2.txt`).
- **Combined values on the Tune dial (0x22/0x23): written by naya-create-web, not verified** (H). No capture or read shows a combined value on the dial; only one key per direction has been seen there (e.g. TAB `01 04 2b 00 07 00` at 0x22 and Shift+TAB `01 04 2b 00 07 02` at 0x23). naya-create-web nevertheless offers the whole catalogue there, marked experimental, both halves in the same command, in either direction (like `invert`, above). Its orientation is a convention, not an observation: the 1st action goes to 0x23 (COUNTER_CLOCKWISE_ROTATE), the 2nd to 0x22 (CLOCKWISE_ROTATE), following the index of the dial's pair in the slot table. V_SCROLL_VERTICAL thus writes `23 0f 08 04 00 00 00 01 00 00 00` (counter-clockwise = SCROLL_UP) and `22 0f 08 04 00 00 00 ff ff ff ff` (clockwise = SCROLL_DOWN). The Track rotation is the mirror (1st action at 0x09, ROTATE_CW). To check on the keyboard: that the dial runs a combined value at all, and in which direction.
- **Tune 2-finger pinch (0x14): combined value only** (C+J+G). Assigned on its own (F16), the pinch is written nowhere: only the spread is, at 0x15 (gesture capture). NayaCore associates the pinch on its own (`pinch:tune:2_fingers`) with the same value as the combined "pinch and spread" gesture (`pinch&spread:tune:2_fingers` = 0x1514), not with a single slot as for the spread (G: value read). This would be a typo for 0x1414: the Touch has `pinch` = 0x1111 and `spread` = 0x1212, the Tune `spread` = 0x1515 (H, very likely). The two bytes of 0x1514 differ: the gesture is therefore handled as a pair, and a single key (F16, a single segment) produces nothing there, without a message (G). This is what the capture shows. A third-party tool can write a single binding directly at 0x14 (H: this index accepts a binding as a combined value, C). As a combined value, however, 0x14 is written together with 0x15 in the same command: V_VOLUME (`14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00`), then no action on both (`14 07 00`, `15 07 00`), then V_LED_SPEED (C, `strace-gestes2.txt` and `strace-led.txt`). On the Touch, the pinch has its own slot and is also written on its own, at 0x11.
- **Modifier in square brackets not sent** (C+J+B). On restore, the Touch 4-finger tap is stored in the database and logged as "[LALT] + TAB", but written `2b 00 07 00`: TAB alone, without a modifier. The Touch originally held `2b 00 07 08` (LGUI + TAB). Cause (G): on a single slot, NayaCore splits the code on "+" and looks up each modifier in its table, whose keys are `LALT`, `LCTRL`… without square brackets. "[LALT]" is not found there and counts as 0: the modifier is lost. Only the handling of two-way gestures removes the square brackets.
- **Plain LED action in a module** (C+B+J). Tune gestures 0x18 and 0x19 (UP_3, DOWN_3) hold LED_BRIGHTNESS_UP and LED_BRIGHTNESS_DOWN in the database and in the log, but are `01 04 00 00 00 00` on the keyboard, a null key_press. The write confirms it: setting LED_BRIGHTNESS_UP back on 0x18 writes `18 01 04 00 00 00 00` (C, `strace-gestes2.txt`, flash 3). On a key, the same action is written as rgb_ug (TYPE 0x09), and so is an LED **combined value** (V_LED_BRIGHTNESS, V_LED_SPEED, see above). The same slot 0x18 accepts a key: C_VOLUME_UP is written there as `18 01 04 e9 00 0c 00` (C).
  Cause (G): **a case bug in NayaCore.** For module configs (and only for them), NayaCore lowercases `action_type` before looking it up in its type table, which is case-sensitive and whose key is `LED` (and `Value` for values). "led" is not in it, and an unknown type counts as `key`. The name "LED_BRIGHTNESS_UP" does not exist in the HID key table: p1 = 0, hence `01 04 00 00 00 00`. Layers do not go through lowercasing (an LED key is written as rgb_ug), and combined values take their type from the 1st segment of `action_code`, case preserved: both work. (H) `Value` would suffer the same fate on a single-slot gesture, if the interface allows it.
  **Correct encoding** for a third-party tool: rgb_ug, `[index] 09 08 [p1 u32 LE] [p2 u32 LE]`, with p1 and p2 from §9.3. For example, LED_BRIGHTNESS_UP on Tune 0x18: `18 09 08 07 00 00 00 00 00 00 00`. This is the format of LED combined values, which the firmware already accepts in a module config (C). The effect on the keyboard of a plain LED action written this way has not been tested (H, strong).

The meaning of each index depends on the module type. The log (J) names some of them, those that carry a binding in the profile (including those assigned during the captures of 2026-11-26):

- Touch: 0x0D to 0x10 UP_2, DOWN_2, LEFT_2, RIGHT_2; 0x11 PINCH_2; 0x12 SPREAD_2; 0x13 TAP_3; 0x15 to 0x18 UP_3 to RIGHT_3; 0x19 TAP_4; 0x1B to 0x1E UP_4 to RIGHT_4;
- Track: 0x05 to 0x08 UP, DOWN, LEFT, RIGHT; 0x09 ROTATE_CW; 0x0A ROTATE_CCW; 0x0B to 0x0E BUTTON_1 to BUTTON_4;
- Tune: 0x08 TAP_1; 0x0A to 0x0D UP_1 to RIGHT_1; 0x0E TAP_2; 0x10 to 0x13 UP_2 to RIGHT_2; 0x14 PINCH_IN_2; 0x15 PINCH_OUT_2; 0x16 TAP_3; 0x18 to 0x1B UP_3 to RIGHT_3; 0x22 CLOCKWISE_ROTATE; 0x23 COUNTER_CLOCKWISE_ROTATE.

The other indexes are not named by the log. On Track, indexes 0x10 to 0x13 carry scroll bindings (C), but no NayaFlow name or gesture leads to them (G).

### 9.6 LED map per layer (C, G)

Stream of fixed 4-byte records: `[LED index][3 bytes]`. Indexes go from 0 to 0x87 (136 LEDs, G).

- **LED index = `keys.position_id`** for keys (C+B: changing the colour of keys 16 and 30 of layer 2 writes LEDs 0x10 and 0x1E, §10.5).
- **LEDs 0x58 to 0x87** (G). `position_id` 88 (0x58) and 89 (0x59) are not keys. NayaCore copies the colour of position 88 to the 24 LEDs 0x58 to 0x6F, and that of position 89 to the 24 LEDs 0x70 to 0x87. (H) These are two light bars. Only positions < 0x4A also have a keymap entry (§9.2).

**Colour: `[LED index][H lo][H hi][S]`** (C+G).

| Bytes | Content | Source |
|---|---|---|
| 1-2 | **H**: HSV hue in degrees (0 to 359), u16 little-endian, **truncated** towards zero | C+G |
| 3 | **S**: HSV saturation, from 0 to 100, **truncated**. It is not the brightness | C+G |
| — | **V** (brightness): **never sent**. NayaCore computes it implicitly, then drops it | G |

NayaCore converts the `#RRGGBB` colour from the database (`keys.color_hex`) to standard HSV, keeps H and S, and truncates both (G). Special cases (G):

| Colour in the database | Bytes | Remark |
|---|---|---|
| Black, white, any grey (`#000000`, `#ffffff`, `#808080`…) | `00 00 00` | Indistinguishable. On the keyboard, the LED stays **lit in white** (C, seen by the tester on 2026-11-30: key set to `#000000` from naya-create-web). To switch a single LED off, the value is `00 00 96` ("LED OFF", below), not black |
| `#800000` (dark red) | `00 00 64` | Like `#ff0000`: V is lost (G; not captured, the NayaFlow colour picker did not allow entering it) |
| Empty, NULL or invalid hexadecimal | `00 00 64` | Red, with "Invalid hex color code" in the log |
| `#xxxxxx`, case-insensitive | `00 00 96` | Sentinel value, H = 0 and S = 150 (outside 0-100): the official **"LED OFF"** state of NayaFlow 1.25 (G: palette swatch `led-off` with colour `#xxxxxx`, tooltip "Turns LED OFF when applied with Brush or Fill All"; release notes 1.25.0 "Colour Mapping LED OFF State", NayaCreate firmware 3.41.0, read here as 0.3.41.0). Rendering **confirmed (C)** on 2026-11-30: the LED is switched off, the read-back returns `00 00 96` and the acknowledgement is `[map]` (below) |
| Short `#RGB` or `#AARRGGBB` | wrong | Read as an integer: the bytes are shifted. Only `#RRGGBB` is correct |

Two different colours can therefore give the same bytes: `#4080C0` and `#336699` both give `d2 00 42` (210°, 66; G). NayaCore never converts the LED map back to a colour: the database remains the source (G). For a third-party tool, reading back an LED gives at best **HSV(H, S, 100%)**.

**Switching one LED off** (G+C): write `[LED] 00 00 96`, exactly. Real write of 2026-11-30 (C, naya-create-web, layer 2, LEDs 0x01 and 0x11, previously `00 00 00`): DATA `02 01 00 00 96 11 00 00 96`, acknowledgement DATA `02`, both keys seen off on the keyboard, read-back `01 00 00 96` and `11 00 00 96`. It is the only out-of-range value to send: whether the firmware tests `S == 150` or `S > 100` is not known. naya-create-web writes it with "Switch off" (LED tab), and its whitelist refuses every other out-of-range value (`00 00 97`, `00 00 65`, H = 360…).

**Write (WRITE LED MAP DATA, 0x100E)** (C): DATA = `[map no.]` then `([LED no.][H lo][H hi][S])*`, modified LEDs only (§10.4). The acknowledgement has DATA `[map no.]`. Colour capture (2026-11-26, `analysis/strace-couleurs.txt`, flash of 18:19:52, §10.1), map of layer 2:

| LED | Colour in the database | Bytes written | What this establishes |
|---|---|---|---|
| 0x45 | `#8000FF` | `0e 01 64` | H = 270 = 0x010E: u16 little-endian, high byte at 1 |
| 0x46 | `#FF8080` | `00 00 31` | Byte 3 = S = 49 (49.8 truncated; rounding would give 50, and V would be 100 = 0x64) |
| 0x47 | `#FF0000` | `00 00 64` | Pure red: H = 0, S = 100 |

Full DATA: `02 45 0e 01 64 46 00 00 31 47 00 00 64`; acknowledgement: DATA `02`. The read-back that follows returns these bytes. Older colours (C+B): `#FFA500` (orange, 38.8°, S = 100) gives `26 00 64`.

## 10. Write ("flash")

This section relies on three captures (C): `analysis/strace-ecriture.txt`, which contains 4 flashes from 14:12 to 14:18, `analysis/strace-retour.txt`, which contains a restore flash at 14:19:58, `analysis/strace-modules.txt`, which contains 6 module config flashes on 2026-11-26, from 11:12 to 11:19, and `analysis/strace-gestes.txt`, which contains 4 module gesture flashes on 2026-11-26, from 12:30 to 12:36. It also relies on the logs of these four sessions (J) and on the difference between the original database and the modified database (B). Added to these are the captures of 2026-11-26 cited in §10.1 and, on 2026-11-30, `analysis/strace-effets.txt`, with its log. All observed writes are differential. Until 2026-11-30, they were small and fitted in a single packet. The capture of 2026-11-30 shows the first list write (WRITE LAYER LIST) and the first multi-packet write (§10.7). The write of the config list and CLEAR ALL DATA are only known from the decompiled code.

### 10.1 Captured flashes and ground truth

The difference between the two databases (B) only gives the final state. The log and the capture also show an intermediate step: before being deleted, the binding of key 30 went through M2 (right click). Times are those of the log (`update_keymap` command).

| Flash | Duration (J) | Logged steps (J) | Captured writes (C), DATA after the index byte | Change (B, J) |
|---|---|---|---|---|
| 1: 14:12:41 | 1,853 ms | "Writing data for 1 layer indices" (layer data) | WRITE LAYER DATA, layer 2: `1e 0f 08 03 00 00 00 02 00 00 00` | "System" layer, key 30: DISABLE → M2. Intermediate state, absent from the final database. The profile logged at 14:12:41 holds "tap: (M2)" |
| 2: 14:13:31 | 2,009 ms | "Writing data for 1 module config indices" | WRITE MODULE CONFIG DATA, config 1: `01 01 01 23` | Touch module, MS-2: 30 → 35. The renaming of the module "Naya Touch Windows" → "Naya Touch" goes with this flash, without any matching frame: only `01 01 01 23` is written (§10.6) |
| 3: 14:15:33 | 2,142 ms | "Writing data for 1 layer indices" (colour step) | WRITE LED MAP DATA, layer 2: `1e 00 00 64` | Colour of key 30: `#FFA500` → `#ff0000`. The 2 palette colours were created in the database 2 s earlier (`created_at` timestamp, in UTC, i.e. local time minus 1 h) |
| 4: 14:17:57 | 2,068 ms | 2 × "Writing data for 1 layer indices" (layer data, then colours) | WRITE LAYER DATA, layer 2: `10 01 04 0e 00 07 03 1e 0e 00`, then WRITE LED MAP DATA, layer 2: `10 00 00 64` | Key 16: DISABLE → combo LSHIFT + LCTRL + K (binding created in the database 1 s earlier, same UTC conversion). Key 30: M2 → no binding. Colour of key 16 → `#ff0000` |
| Restore: 14:19:58 | 2,099 ms | "1 layer indices", "1 module config indices", "1 layer indices" | WRITE LAYER DATA, layer 2: `10 07 00 1e 07 00`; WRITE MODULE CONFIG DATA, config 1: `01 01 01 1e`; WRITE LED MAP DATA, layer 2: `10 26 00 64 1e 26 00 64` | Back to the original state |

Cross-checks (C):

- After each flash, the read-back (§10.2) returns exactly the written state.
- At startup, the session of 14:19:17 reads the keyboard, which then carries the changes. Compared with `strace-lecture.txt` (original state), this read differs in only 5 places:
  - layer 2, key 16: `01 04 0e 00 07 03`;
  - layer 2, key 30: `0e 00`;
  - config 1, setting 0x01: 35;
  - LED map of layer 2, LEDs 0x10 and 0x1E: `00 00 64`.
  
  Everything else is byte-identical, including the two lists (layers and configs): their 8 reads in the three captures of 2026-11-25 give the same bytes, as do their 7 reads in the capture of 2026-11-26. The stream of layer 2 goes from 696 to 700 bytes.
- After the restore flash, the read-back is identical to `strace-lecture.txt`.

**Module config flashes (2026-11-26).** They change settings, then a gesture, of the Touch (config 1), the Track (config 2) and the Tune (config 3). Times are those of the log (`update_keymap` command). Each flash only sends WRITE MODULE CONFIG DATA (8 in all, no other type of write), each in a single packet, acknowledged `[config index]`. In the writes column, the bytes are the DATA after the index, split by record.

| Flash | Duration (J) | Captured writes (C) | Change in NayaFlow (J, B) |
|---|---|---|---|
| M1: 11:12:02 | 2,102 ms | Config 1: `00 01 01 25`, `02 01 01 2b` | Touch: Pointer speed 1 → 37, Pointer acceleration 20 → 43 |
| M2: 11:13:11 | 1,609 ms | Config 1: `03 01 01 00` | Touch: Pointer acceleration ON/OFF → off |
| M3: 11:13:44 | 1,711 ms | Config 2: `00 01 01 29`, `01 01 01 13`, `02 01 01 2f`, `03 01 01 00` | Track: 41, 19, 47, acceleration off. First Track rows in the database (B) |
| M4: 11:15:18 | 2,112 ms | Config 3: `00 01 01 29`, `01 01 01 13`, `02 01 01 2f`, `03 01 01 00`, `05 01 01 03`, `06 01 01 3d` | Tune: Pointer speed 41, Scroll speed 1 → 19, Pointer acceleration 47, acceleration off, 36 → 100 ticks per rotation (angle 3), tick strength 100 → 61 |
| M5: 11:16:40 | 1,870 ms | Config 3: `07 01 01 00`, `08 01 04 68 00 07 00` | Tune: ticks disabled; 1-finger tap LCTRL + SPACE → F13 |
| M6: 11:19:30 | 2,083 ms | Config 1: `00 01 01 01`, `02 01 01 32`, `03 01 01 01`; config 2: `00 01 01 0a`, `01 01 01 0a`, `02 01 01 32`, `03 01 01 01`; config 3: `00 01 01 0a`, `01 01 01 01`, `02 01 01 32`, `03 01 01 01`, `05 01 01 0e`, `06 01 01 64`, `07 01 01 01`, `08 01 04 2c 00 07 01` | Restore, in three writes (configs 1, 2 and 3, in that order; log "Writing data for 3 module config indices"). Two settings kept on purpose: Touch acceleration at 50 (instead of 20) and 25 ticks per rotation (angle 14, instead of 10) |

Cross-checks (C+J):

- The profile logged before each flash gives, for each index, the name and the converted value: for example "TOUCH:POINTER_ACCELERATION_TOGGLE (0x3) = {0}" at flash M2, "TUNE:TICK_ANGLE (0x5) = {3}" at flash M4 and "TUNE:TAP_1 (0x8)", followed by the binding "(F13)", at flash M5.
- The capture contains 7 full profile reads: one at startup, then a read-back after each of the 6 flashes. Each read-back returns exactly the written state, with no other change; layers and LED maps stay identical throughout.
- The startup read is byte-identical to the one in `strace-lecture.txt`. The last read-back differs from it in only two places, the two kept settings: config 1, index 0x02 = 50 (instead of 20); config 3, index 0x05 = 14 (instead of 10). The keyboard state after this capture is therefore no longer exactly the original state of the 2026-11-25 captures.

**Module gesture flashes (2026-11-26, afternoon).** Same procedure: only WRITE MODULE CONFIG DATA (7 in all), each in a single packet, acknowledged `[config index]`. Between the two captures, the Track scroll speed (config 2, index 0x01) had been changed from 10 to 33 from naya-create-web, without going through NayaFlow.

| Flash | Duration (J) | Captured writes (C) | Change in NayaFlow (J, B) |
|---|---|---|---|
| G1: 12:30:37 | 1,958 ms | Config 1: `11 01 04 68 00 07 00`, `12 01 04 69 00 07 00`, `19 07 00`; config 2: `01 01 01 0a` | Touch: 2-finger pinch → F13, spread → F14, 4-finger tap cleared. Config 2: NayaCore sets the Track scroll speed back to 10, its database value, although the user did not touch it (log "Writing data for 2 module config indices") |
| G2: 12:31:56 | 1,728 ms | Config 2: `0b 01 04 6a 00 07 00` | Track: hold of button 1 → F15. Written in place of the M1 tap (§9.5) |
| G3: 12:33:27 | 2,111 ms | Config 3: `10 0f 08 04 00 00 00 ff ff ff ff`, `11 0f 08 04 00 00 00 01 00 00 00`, `15 01 04 6c 00 07 00` | Tune: 2-finger vertical → combined "SCROLL_UP − SCROLL_DOWN"; pinch → F16 (never written); spread → F17 |
| G4: 12:36:04 | 1,853 ms | Config 1: `11 07 00`, `12 07 00`, `19 01 04 2b 00 07 00`; config 2: `0b 0f 08 03 00 00 00 01 00 00 00`; config 3: `10 01 04 6f 00 0c 00`, `11 01 04 70 00 0c 00`, `15 07 00` | Restore, in three writes (configs 1, 2 and 3). Pinch and spread cleared (written `07 00`), 4-finger tap restored (logged "[LALT] + TAB", written as TAB alone), button 1 → M1, Tune 2-finger vertical → C_BRIGHTNESS_INC / C_BRIGHTNESS_DEC |

Cross-checks (C+J):

- The capture contains 5 full profile reads: one at startup, then a read-back after each of the 4 flashes. Each read-back returns exactly the written state; layers, LED maps and lists do not change.
- The startup read is identical to the last read-back of `strace-modules.txt`, except Track 0x01 = 33 (set in between). The last read-back differs from the startup read in only two places: Touch 0x19 = `2b 00 07 00` (instead of `2b 00 07 08`, LGUI + TAB) and Track 0x01 = 10 (instead of 33).

**Combined value flashes (2026-11-26, `strace-gestes2.txt`, 14:22-14:28).** 3 flashes, 8 WRITE MODULE CONFIG DATA, each in a single packet and acknowledged; 4 full reads (one at startup, one after each flash), each identical to the written state. Before the capture, naya-create-web had written Touch 0x19 = LGUI + TAB and Track 0x01 = 33 (14:14).

| Flash | Captured writes (C) | Change in NayaFlow |
|---|---|---|
| V1 | Config 1: `19 01 04 2b 00 07 00`; config 2: `01 01 01 0a`; config 3: `14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00`, `18 01 04 e9 00 0c 00` | Tune 2-finger pinch/spread → V_VOLUME; Tune 3-finger up → C_VOLUME_UP. NayaCore also rewrites Touch 0x19 (TAB, without the LGUI) and Track 0x01 = 10, values from its database |
| V2 | Config 1: `11 01 04 ea 00 0c 00`, `12 01 04 e9 00 0c 00`; config 2: `09 0f 08 00 00 00 00 ff ff ff ff`, `0a 0f 08 00 00 00 00 01 00 00 00` | Touch pinch/spread → V_VOLUME; Track rotation → V_MOUSE_HORIZONTAL |
| V3 | Config 1: `11 07 00`, `12 07 00`; config 2: `09 0f 08 01 00 00 00 01 00 00 00`, `0a 0f 08 01 00 00 00 ff ff ff ff`; config 3: `14 07 00`, `15 07 00`, `18 01 04 00 00 00 00` | Touch and Tune pinch/spread cleared; Track rotation → V_MOUSE_VERTICAL; Tune 3-finger up → LED_BRIGHTNESS_UP, written as a null key |

Then, from naya-create-web (15:07, identical read-back): config 1 `19 01 04 2b 00 07 08` (LGUI + TAB); config 2 `01 01 01 21`, `09 0f 08 04 00 00 00 01 00 00 00`, `0a 0f 08 04 00 00 00 ff ff ff ff` (Track rotation → V_SCROLL_VERTICAL).

**LED combined value flash (2026-11-26, `strace-led.txt`, 15:13:56; NayaCore log of 2026-11-26 15:12).** 1 flash, 3 acknowledged writes, one read before and one after, identical to the written state:

| Flash | Captured writes (C) | Change in NayaFlow |
|---|---|---|
| L1 | Config 1: `11 09 08 08 00 00 00 00 00 00 00`, `12 09 08 07 00 00 00 00 00 00 00`, `19 01 04 2b 00 07 00`; config 2: `01 01 01 0a`, `09 0f 08 01 00 00 00 01 00 00 00`, `0a 0f 08 01 00 00 00 ff ff ff ff`; config 3: `14 09 08 09 00 00 00 00 00 00 00`, `15 09 08 0a 00 00 00 00 00 00 00` | Touch pinch/spread → V_LED_BRIGHTNESS; Tune pinch/spread → V_LED_SPEED. NayaCore also rewrites, from its database, Touch 0x19 (TAB), Track 0x01 = 10 and the Track rotation (V_MOUSE_VERTICAL), which naya-create-web had changed |

**Colour flash (2026-11-26, `analysis/strace-couleurs.txt`, 18:19:52).** 1 flash, 3 writes, each in a single packet and acknowledged; the read-back that follows is identical to the written state:

| Flash | Captured writes (C) | Change in NayaFlow |
|---|---|---|
| C1 | Config 2: `09 0f 08 01 00 00 00 01 00 00 00`, `0a 0f 08 01 00 00 00 ff ff ff ff`; config 3: `14 09 08 09 00 00 00 00 00 00 00`, `15 09 08 0a 00 00 00 00 00 00 00`; LED map 2: `45 0e 01 64`, `46 00 00 31`, `47 00 00 64` | Colours of LEDs 0x45, 0x46 and 0x47 of layer 2: `#8000FF`, `#FF8080`, `#FF0000` (§9.6). NayaCore also rewrites configs 2 and 3 from its database: Track rotation (V_MOUSE_VERTICAL), Tune pinch/spread (V_LED_SPEED) |

**Effect flashes (2026-11-30, `analysis/strace-effets.txt`, 09:27 to 09:32; NayaCore log of 2026-11-30 09:27:14).** 5 flashes, 8 acknowledged writes, 6 full reads (one at startup, one after each flash). Times and durations are those of the log (J).

| Flash | Duration (J) | Captured writes (C) | Change |
|---|---|---|---|
| E0: 09:29:29 | 2,282 ms | Config 2: `00 01 01 0a`, then 6 bindings (0x09 to 0x0E); LED maps 0, 1 and 2: all 136 LEDs of each, one 3-packet command per map (§10.7) | First flash of the session, before any effect change. The keyboard held a state set outside NayaFlow (H: from naya-create-web): 136 LEDs at `81 00 64` (129°) on all three maps, Track 0x00 = 5, rotation as scroll, buttons in another order. NayaCore brings it back to its database: LEDs `26 00 64` (`#FFA500`), except 0x45 to 0x47 of map 2 (§9.6); Track 0x00 = 10, rotation V_MOUSE_VERTICAL, buttons 0x0B to 0x0E. Log: "Writing data for 1 module config indices", then "Writing data for 3 layer indices" (colours) |
| E1: 09:29:52 | 1,949 ms | Layer list: `02 02 01 10` + UUID of layer 2 | Layer 2 "System" → Breathe |
| E2: 09:30:12 | 2,157 ms | Layer list: `02 02 02 10` + UUID | → Spectrum |
| E3: 09:30:32 | 2,252 ms | Layer list: `02 02 03 10` + UUID | → Swirl |
| E4: 09:30:59 | 1,926 ms | Layer list: `02 02 00 10` + UUID | → Solid |

Frame of E1 to E4 (C), E = effect: `aa 00 50 00 30 18 10 02 00 | 00 | 02 02 E 10 <16-byte UUID of layer 2> | CHK 04`. LEN = 0x18: 3 + `00` + one 20-byte entry. Acknowledgement: `aa 50 00 00 30 04 10 02 00 00 12 04`, DATA `00`, in 32 to 145 ms.

Cross-checks (C+J):

- E1 to E4 only write the list: the log shows "Writing list for 1 layer indices", then "No data to write" for all other steps. Only the modified entry is sent; layers 0 and 1 are not rewritten.
- Each READ LAYER LIST that follows returns layer 2 with the written b2, and layers 0 and 1 unchanged (`00 00 00 10`, `01 01 00 10`). The log reports no verification mismatch.
- Apart from the layer list, the read-backs after E0, …, E4 are identical to each other and to the state written by E0. At the end, layer 2 is back to Solid: the keyboard is in the database state.
- Effect seen on the keyboard after each flash (U): see §9.1.

### 10.2 Flash sequence (C, J)

1. NayaFlow sends the `update_keymap` command to NayaCore (J). NayaCore reads the profile from the database again (about 180 ms), then compares it with the profile read from the keyboard and kept in cache. **No keyboard read precedes the write** (C): on the Left port, the first frame sent, 340 to 840 ms after the command depending on the flash, is already a write (checked for the 15 flashes of 2026-11-25 and 2026-11-26, and for the 5 of 2026-11-30). A flash therefore requires a profile read beforehand, at session startup or at the previous flash (G: "Keymap profile missing or not read; cannot flash keymap to board.").
2. **WRITE LAYER LIST**, if a list entry has changed: UUID, `order_id` or effect (G). A single command carries all modified entries (G). Observed on 2026-11-30 for an effect change: one entry, one packet (C, §10.1).
3. **WRITE LAYER DATA**, one command per layer with a changed binding.
4. **WRITE MODULE CONFIG LIST**, if the config list has changed. Never observed.
5. **WRITE MODULE CONFIG DATA**, one command per modified config.
6. **WRITE LED MAP DATA**, one command per layer with a changed colour. The log calls this step "color data", but it also shows "Writing data for N layer indices".
7. **Full read-back** (§8): READ LAYER LIST, READ LAYER DATA for each layer, READ MODULE CONFIG LIST, READ MODULE CONFIG DATA for each config, READ LED MAP DATA for each layer. Here: 1 + 8 + 1 + 4 + 9 requests. NayaCore then compares what it reads back with what it meant to write (G: lists, keys, configs, LEDs and `led_layer_override`). A successful verification leaves no trace in the log (J); a mismatch makes "Profile verification FAILED" appear there (G).
8. **SYSTEM SET ACTIVITY TIMEOUTS** (C), with the same 12 bytes as those read at startup: 90,000, 300,000 and 30,000 (3 × u32 LE). NayaCore reads "idle" and "sleep" timeouts from the `settings` table of the database, with default values if they are missing (G); here, the table is empty (B). That these are the values sent in this command remains a hypothesis (H). The same table also holds the tapping term, the tap hold flavour and three LED profile settings: PWM scanmode, maximum brightness, led_layer_override (G). These three are never sent (§6.5).
9. **SYSTEM GET ACTIVITY TIMEOUTS** (C).
10. NayaCore answers "success" to NayaFlow (J), 7 to 90 ms after the response to GET ACTIVITY TIMEOUTS (C+J): about 79, 62, 8, 10 and 9 ms for flashes 1 to 4 and the restore flash of 2026-11-25; 87, 7, 7, 90, 8 and 20 ms for flashes M1 to M6 of 2026-11-26; 86, 7, 46 and 21 ms for flashes G1 to G4.

Full order planned by NayaCore (G), consistent with all captures (C): WRITE LAYER LIST, WRITE LAYER DATA, WRITE MODULE CONFIG LIST, WRITE MODULE CONFIG DATA, WRITE LED MAP DATA, read-back, then SET and GET ACTIVITY TIMEOUTS. Next in the code come SET LED MAX BRIGHTNESS (0x1013), SET LED LAYER OVERRIDE (0x1014) and SET SCANMODE PWM (0x1012), always skipped (§6.5).

Observed rules (C):

- Steps without changes are skipped (log "No data to write for …") and send **no frame**. A flash without any change still reads back the whole profile: this is the case of the flash of 12:27:51 (J, 1,562 ms), which wrote nothing. The flashes of 12:30:09 and 12:33:34, one layer written each, took 1,472 and 2,179 ms (J).
- A colour change alone does not cause a WRITE LAYER DATA (flash 3), and vice versa (flash 1).
- A layer effect change only sends a WRITE LAYER LIST: no layer data, no LED map (flashes E1 to E4 of 2026-11-30).
- The whole flash goes through the Left port. Only one request is in flight at a time: the host waits for the acknowledgement before the next request, then leaves a gap of about 25 ms. Periodic polling continues on the Right port meanwhile.
- Acknowledgement delay: 119 to 128 ms for WRITE LAYER DATA; 4 to 117 ms for WRITE LED MAP DATA; 4 to 128 ms for WRITE MODULE CONFIG DATA, most often in two groups (about 4 to 19 ms, or 118 to 128 ms; once 69 ms), with no apparent link to the size of the write; about 2 ms for SET ACTIVITY TIMEOUTS; 32 to 145 ms for WRITE LAYER LIST; 2 to 4 ms for an intermediate acknowledgement of a multi-packet write, and about 5 ms for the final acknowledgement (2026-11-30). (H) The longest delay matches the save to flash memory.
- Each frame is sent in a single `write()`.

Full example, flash 4 (C):

| Time | Direction | Frame |
|---|---|---|
| 14:17:58.074 | H→K | `aa 00 50 00 30 0e 10 04 00 02 10 01 04 0e 00 07 03 1e 0e 00 19 04` (WRITE LAYER DATA, layer 2) |
| 14:17:58.201 | K→H | `aa 50 00 00 30 04 10 04 00 02 16 04` (acknowledgement) |
| 14:17:58.227 | H→K | `aa 00 50 00 30 08 10 0e 00 02 10 00 00 64 68 04` (WRITE LED MAP DATA, layer 2) |
| 14:17:58.344 | K→H | acknowledgement `… 10 0e 00 02 …` |
| 14:17:58.365 to 14:17:59.562 | | full read-back |
| 14:17:59.593 | H→K | `aa 00 50 00 fe 0f 10 0a 00 90 5f 01 00 e0 93 04 00 30 75 00 00 e6 04` (SET ACTIVITY TIMEOUTS) |
| 14:17:59.595 | K→H | `aa 50 00 00 fe 03 10 0a 00 1a 04` (empty response) |
| 14:17:59.618 | | GET ACTIVITY TIMEOUTS and its response, then end of the flash |

### 10.3 Written packets and acknowledgements (C)

| Field | Written packet (H→K) | Acknowledgement (K→H) |
|---|---|---|
| SRC / DST | `00` / `50` | `50` / `00` |
| ID | `00` (single packet); N-1 … 0 for multiple packets (§10.7) | `00` |
| TYPE | `30` | `30` |
| CMD | 0x1002, 0x1004, 0x100C or 0x100E | same CMD |
| STATUS | `00`, in each packet | `00` (success); `01` after a non-final packet |
| DATA | `[index]` + records (§10.4) | `[index]` alone, echoed (LEN = 4) |

- The index is the one of the layer (0x1004, 0x100E) or of the config (0x100C), as for reads. For WRITE LAYER LIST, it is the static byte `00`, returned alone in the acknowledgement (C, 2026-11-30).
- Until 2026-11-26, the largest observed write had a LEN of 39 (36 bytes of DATA: config 3 at flash M6). On 2026-11-30, a full LED map (544 bytes) is sent in one 3-packet command, LEN 0xF5, 0xF5 and 0x42 (§10.7).
- From naya-create-web (C, 2026-11-26 and 2026-11-28): a WRITE LED MAP DATA of LEN 0x68 (101 bytes of DATA, 25 LEDs) on 2026-11-26 at 19:51, then a full layer (136 LEDs) sent in **3 successive and independent 0x100E commands** of 60, 60 and 16 LEDs (LEN 0xF4, 0xF4, 0x44), each in a single packet (ID 0) and acknowledged `[map]`, on 2026-11-28. The keyboard applied all of them (seen on the keyboard; log not kept). This is not a multi-packet write in the sense of §2. NayaCore, for its part, sends a full map in a single multi-packet command (C, 2026-11-30, §10.7); both ways are accepted.
- The acknowledgement contains no other data: verification goes through the read-back of step 7.

### 10.4 Content: differential write, same format as reads (C, J)

- **Only the modified records are sent**, not the whole layer or config: 1 to 8 records per write in the captures of 2026-11-25 and 2026-11-26 (1 or 2 for layers and LED maps), instead of all those of the layer: 82 for layers 0 and 1 (0x00 to 0x51), 156 for layer 2 (0x00 to 0x9B, with the second set of slots). A write can still cover everything when everything differs: at flash E0 of 2026-11-30, the 136 LEDs of the three maps differed from the database (`81 00 64` on the keyboard, `26 00 64` in the database), and all 136 were sent. In the same flash, config 2 only received its 7 differing records. So this is not the "full write" mode below.
- **The difference is computed against the state read from the keyboard**, not against the previous database state. The restore flash shows it: NayaCore restarted at 14:19:17 and the original database was restored, but the keyboard still carries the changes. The three writes of the flash of 14:19:58 are exactly the gap between the startup read and the database (C+B). The target is therefore always the profile of the NayaFlow database, not the user's intent: at flash G1, a Track scroll speed set on the keyboard outside NayaFlow (33) is brought back to its database value (10), although the user had only changed Touch gestures (C+J).
- **The format is identical to the read format** (§9.2, §9.5, §9.6), byte for byte. For a key: `[index][TYPE][LEN][data]`. For a module setting: `[index][01][01][value]`. For an LED: `[LED][3 bytes]`. Each written record is also identical to the "wire" field of the logged profile, for example `1001040e000703` for key 16 (J), and to what the read-back returns at the same index.
- Records are sent in increasing index order (key 16, then 30; settings 0x00 to 0x07, then binding 0x08). A single config write can mix settings and bindings (flash M5: `07 01 01 00` then `08 01 04 68 00 07 00`). When several configs change, each gets its own command, in increasing config index order (flash M6: configs 1, 2, then 3).
- A record can change length. For example, `1e 07 00` (3 bytes) becomes `1e 0f 08 …` (11 bytes). The keyboard reinserts the record into the layer: the host does not need to rewrite what follows.
- (G, not observed) Without a cached profile, or after CLEAR ALL DATA, NayaCore writes everything: all records of each layer and LEDs 0 to 0x87. Its full-write loop (FUN_1402fda70) stops at 0x51 (keys 0x00 to 0x49, module slots 0x4A to 0x51): it never emits the second set 0x52 to 0x9B. The all-`07 00` second set read from the keyboard is firmware fill (§9.2). Layers present on the device but removed from the profile receive a default layer ("wipe list").

### 10.5 Encodings matched to ground truth (C+B, J)

The key and colour changes all concern layer 2, "System" (index 2 of the list, fictitious `layer_id` `00000000-0000-4000-8000-000000000003`), which is not the base layer. The module changes concern configs 1 (Touch), 2 (Track) and 3 (Tune).

| Change in NayaFlow (B) | Command | Written record (C) | Interpretation |
|---|---|---|---|
| Key 16: DISABLE (original state, restored by the restore flash) | WRITE LAYER DATA | `10 07 00` | TYPE 0x07 none, no parameter |
| Key 16: combo LSHIFT + LCTRL + K | WRITE LAYER DATA | `10 01 04 0e 00 07 03` | TYPE 0x01 key_press: usage 0x000E (K), page 0x07, modifiers 0x03 = LCTRL + LSHIFT |
| Key 30: M2 (intermediate state, J) | WRITE LAYER DATA | `1e 0f 08 03 00 00 00 02 00 00 00` | TYPE 0x0F mouse: p1 = 3 (buttons), p2 = 2 (M2) |
| Key 30: binding deleted | WRITE LAYER DATA | `1e 0e 00` | TYPE 0x0E trans |
| Colour of keys 30 then 16: `#ff0000` | WRITE LED MAP DATA | `1e 00 00 64`, `10 00 00 64` | LED = `position_id`. Hue 0, then saturation 100 |
| Original colour `#FFA500` (restore) | WRITE LED MAP DATA | `10 26 00 64 1e 26 00 64` | Hue 38, then saturation 100 (§9.6) |
| Touch MS-2: 30 → 35 | WRITE MODULE CONFIG DATA, config 1 | `01 01 01 23` | Setting 0x01 (SCROLL_SPEED), TYPE 0x01, LEN 1, value 35 (`1e` = 30 on restore) |
| Touch MS-3: 1 → 37; MS-4: 20 → 43 | WRITE MODULE CONFIG DATA, config 1 | `00 01 01 25`, `02 01 01 2b` | Settings 0x00 (POINTER_SPEED) and 0x02 (POINTER_ACCELERATION), values as is |
| Touch MS-5: "on" → "off", then "on" on restore | WRITE MODULE CONFIG DATA, config 1 | `03 01 01 00`, then `03 01 01 01` | Setting 0x03 (POINTER_ACCELERATION_TOGGLE): "off" = 0, "on" = 1 |
| Track: 41, 19, 47, acceleration "off" | WRITE MODULE CONFIG DATA, config 2 | `00 01 01 29`, `01 01 01 13`, `02 01 01 2f`, `03 01 01 00` | Settings 0x00 to 0x03, same names and same order as on the Touch (§9.5) |
| Tune MS-16: 36 → 100 ticks per rotation, then 25 | WRITE MODULE CONFIG DATA, config 3 | `05 01 01 03`, then `05 01 01 0e` | Setting 0x05 (TICK_ANGLE) = integer part of 360 / ticks: 3 (3.6), then 14 (14.4) |
| Tune MS-17: 100 → 61; MS-18: "on" → "off" | WRITE MODULE CONFIG DATA, config 3 | `06 01 01 3d`; `07 01 01 00` | Settings 0x06 (TICK_CURRENT), as is, and 0x07 (TICK_TOGGLE) |
| Tune, 1-finger tap: LCTRL + SPACE → F13, then restore | WRITE MODULE CONFIG DATA, config 3 | `08 01 04 68 00 07 00`, then `08 01 04 2c 00 07 01` | Binding 0x08 (TAP_1): TYPE 0x01 key_press, exactly like a key |
| Touch, 2-finger pinch / spread: F13 / F14, then cleared | WRITE MODULE CONFIG DATA, config 1 | `11 01 04 68 00 07 00`, `12 01 04 69 00 07 00`, then `11 07 00`, `12 07 00` | Bindings 0x11 (PINCH_2) and 0x12 (SPREAD_2). A cleared gesture is written as none |
| Touch, 4-finger tap: cleared, then "[LALT] + TAB" | WRITE MODULE CONFIG DATA, config 1 | `19 07 00`, then `19 01 04 2b 00 07 00` | Binding 0x19 (TAP_4). The modifier in square brackets is not written |
| Track, hold of button 1: F15, then restore | WRITE MODULE CONFIG DATA, config 2 | `0b 01 04 6a 00 07 00`, then `0b 0f 08 03 00 00 00 01 00 00 00` | F15 replaces the M1 tap at 0x0B (BUTTON_1); the restore writes M1 again |
| Tune, 2-finger vertical: "SCROLL_UP − SCROLL_DOWN", then restore | WRITE MODULE CONFIG DATA, config 3 | `10 0f 08 04 00 00 00 ff ff ff ff`, `11 0f 08 04 00 00 00 01 00 00 00`, then `10 01 04 6f 00 0c 00`, `11 01 04 70 00 0c 00` | 1st action (SCROLL_UP) at 0x11, 2nd at 0x10; restore on the consumer page (C_BRIGHTNESS_INC, C_BRIGHTNESS_DEC) |
| Tune, 2-finger pinch / spread: F16 / F17, then cleared | WRITE MODULE CONFIG DATA, config 3 | `15 01 04 6c 00 07 00`, then `15 07 00` | Only the spread is written, at 0x15 (PINCH_OUT_2); nothing is written at 0x14 |
| Tune, 2-finger pinch and spread: V_VOLUME, no action, V_LED_SPEED | WRITE MODULE CONFIG DATA, config 3 | `14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00`; `14 07 00`, `15 07 00`; `14 09 08 09 …`, `15 09 08 0a …` | As a combined value, 0x14 is written, always together with 0x15; 1st action at 0x14 |
| Touch, 2-finger pinch and spread: V_VOLUME, V_LED_BRIGHTNESS | WRITE MODULE CONFIG DATA, config 1 | `11 01 04 ea 00 0c 00`, `12 01 04 e9 00 0c 00`; `11 09 08 08 …`, `12 09 08 07 …` | 1st action at 0x11; an LED combined value is written as rgb_ug |
| Track, rotation: V_MOUSE_HORIZONTAL, V_MOUSE_VERTICAL | WRITE MODULE CONFIG DATA, config 2 | `09 0f 08 00 … ff ff ff ff`, `0a 0f 08 00 … 01 00 00 00`; `09 0f 08 01 … 01 00 00 00`, `0a 0f 08 01 … ff ff ff ff` | 1st action at 0x09 (ROTATE_CW) |
| Tune, 3-finger up: C_VOLUME_UP, then LED_BRIGHTNESS_UP | WRITE MODULE CONFIG DATA, config 3 | `18 01 04 e9 00 0c 00`, then `18 01 04 00 00 00 00` | A key is written normally; a plain LED action is sent as a null key |

- **Deleting a binding is not the same as DISABLE.**
  - DISABLE is the none behaviour (`07 00`): the key does nothing.
  - A key without any binding, i.e. without a row in `key_bindings`, is written `0e 00`, i.e. transparent: on a non-base layer, it lets the lower layer through. This is consistent with the "transparent as default: 1" setting of the logged profile (J).
  - On the base layer, a key without a binding would be written as none (G, §9.3). This case was not observed (H).
  - Another explanation had been considered: a per-layer byte in the list. It does not hold: this byte is `order_id` (G, §9.1). The "base layer" rule and the "transparent as default" setting remain to be told apart, by a deletion on layer 0 (§12, item 5).
- **A combo has no TYPE of its own.** It is an HID key (TYPE 0x01) whose byte 3 carries the modifier mask, exactly like a shortcut (§9.3).
- **The colour of a key** is written in the LED map of its layer, at the LED index equal to its position, not in the key record. For the format, see §9.6.
- **A module setting** is written in the module config (WRITE MODULE CONFIG DATA), at the setting index (§9.5). Config 1 is the Touch module's (fictitious UUID `00000000-0000-4000-8000-000000000004`, §9.4), config 2 the Track's, config 3 the Tune's. Only the records of the modified settings are sent, and only for settings that have a row in `module_settings` (J+B). Index 0x04 (MODE) is never written.
- **A module gesture** is written like a key: `[gesture index][TYPE][LEN][data]`, in the same command as the settings of the same config (C+J). Twelve gesture indexes were written in captures, across the three modules: Touch 0x11, 0x12, 0x19; Track 0x09, 0x0A, 0x0B; Tune 0x08, 0x10, 0x11, 0x14, 0x15, 0x18 (§9.5). Clearing a gesture writes none (`07 00`).

### 10.6 What is not sent to the keyboard (C+J+B)

- **The name of a module.** Renaming "Naya Touch Windows" → "Naya Touch" sends no frame: no WRITE MODULE CONFIG LIST in the captures, and the log shows "No data to write for module config list" at each flash. The config list only carries the UUID (§9.4), and the read-back is unchanged. The name lives only in the database.
  - The renaming went with flash 2 (J): the flow-bg-server log (`logs/run15-strace.log`, lines 479-481) shows at 14:13:30 a save "Processing update for table moduleConfigs" (the renamed config) and "Processing upsert for table moduleSettings" (MS-2), followed at 14:13:31 by the flash request. This flash only writes `01 01 01 23` (C).
  - A save "Processing update for table keys" happens at 14:14:15 (J, same log, lines 608-611), with no flash request afterwards: the next one is that of flash 3, at 14:15:33. No write appears between flashes 2 and 3 (C). The content of this save is not identified (H).
- **The palette.** The 2 colours added in `color_swatches` send no frame. The keyboard only receives the colour of each key, through the LED map.
- **Layer names**: the list only carries UUIDs (§9.1).
- **The Right** receives nothing (§7.2).

### 10.7 Multi-packet write, lists and CLEAR ALL DATA

Packet splitting and WRITE LAYER LIST are known from the decompiled code (G) and confirmed by the capture of 2026-11-30 (C). WRITE MODULE CONFIG LIST, CLEAR ALL DATA and error responses were never captured.

**Multi-packet write** (G, confirmed by C).

- Each write command has a static part, repeated in each packet, and a dynamic part split into chunks.
- DATA of a packet = static part + next chunk, 242 bytes at most.
- With N packets, the ID byte is N-1, N-2, …, 0. At most 256 packets per command (G).
- The host STATUS is `00` in **every** packet, including non-final ones (C). The keyboard acknowledges each non-final packet with `STATUS=01`, DATA = static part; the last one with `STATUS=00` (C). The host waits for each acknowledgement before the next packet (C).
- The dynamic part is a continuous stream, cut without regard for records: a record can span two packets (C). The keyboard joins the stream back together, as the host does for reads (§6.1).

Example (C, 2026-11-30, flash E0): LED map 0, all 136 LEDs (544 bytes) in one 0x100E command.

| Packet | ID | LEN | Host STATUS | DATA | Acknowledgement |
|---|---|---|---|---|---|
| 1 | 02 | 0xF5 | 00 | `00` + `00 26 00 64 01 26 00 64 … 3b 26 00 64 3c` (241 bytes) | `aa 50 00 00 30 04 10 0e 01 00 1f 04`: STATUS 01, DATA `00` |
| 2 | 01 | 0xF5 | 00 | `00` + `26 00 64 3d 26 00 64 … 78 26` (241 bytes) | same, STATUS 01 |
| 3 | 00 | 0x42 | 00 | `00` + `00 64 79 26 00 64 … 87 26 00 64` (62 bytes) | STATUS 00, DATA `00` |

LED 0x3C is split between packets 1 and 2 (`3c` | `26 00 64`), LED 0x78 between packets 2 and 3 (`78 26` | `00 64`). Maps 1 and 2: same split, static part `01` then `02`. The read-back that follows returns exactly the written bytes.

**Content of the list commands and of CLEAR ALL DATA.**

| Command | Static | Dynamic |
|---|---|---|
| WRITE LAYER LIST 0x1002 | `00` | Entries from §9.1, `[order_id][order_id][effect][10][UUID]`, for the modified layers only (G; C for one entry). A deleted layer is written `[i] 00 00 00`, at the end (G) |
| WRITE MODULE CONFIG LIST 0x100A | `00` | Entries from §9.4. A deleted config is written `[i] 00 00 00` (G) |
| CLEAR ALL DATA 0x10CA | `00` | nothing. Timeout of 11.5 s. Clears the cached profile: the next write is therefore a full one (H) |

**Responses to a written packet.**

| Response STATUS | Effect |
|---|---|
| 0x01 | The host sends the next packet (C, 2026-11-30) |
| 0x00 | Command complete (C) |
| 0x12 Busy | The host resends the command |
| 0x11, 0x13 to 0x18 | Command failure, with one message per code ("'Memory full' response received…") |
| 0x19 Invalid ID | Outside the main switch that handles write responses: it falls into the default case, "Unknown status received". The message "'Invalid ID' response received" only exists in the handling of read responses |

## 11. Errors, timeouts and retransmissions

- **Response timeout** (G), per message:
  - 1.5 s by default and for REMAP;
  - 11.5 s for CLEAR ALL DATA and for POWER;
  - 20 s for SPIFLASH.
  
  The log shows "Protocol CDC operation timed out." when it is exceeded.
- **Response/request matching** (G): there is only one command in progress per port. A response whose TYPE and CMD do not match is **discarded**, with the message "Message does not match command. Expected: …, Received: …". The ID does not seem to be used for matching (H).
- **Retries at two levels** (G):
  - **per message** (`repeatLastMessage`): the message is put back at the head of the queue and resent as long as its counter allows, then "Max message retries reached";
  - **per command** (`_doCommand`): the whole command is resent as long as its own counter allows, otherwise it fails.
  
  The initial counter values were not found. The logs show "retries left for command: 0".
- **STATUS ≠ 0** on a simple command (outside REMAP): immediate failure, without retry ("ERROR status received. STATUS: …").
- **STATUS 0x12 (Busy)** in REMAP: the command is retried.
- **STATUS 0x01 in the acknowledgement of a write**: this is not an error, but the request for the next packet (C, 2026-11-30, §10.7). It arrives within 2 to 4 ms; the host sends the next packet about 25 ms later.
- **Desynchronisation.** An earlier log (12:14) shows responses shifted by one request ("Expected: [TEST FLASH], Received: [GET FW VERSION]") and invalid EOTs: the host and the keyboard get out of sync when the port is shared or slow. Resynchronisation is done by searching for the next `0xAA` (§2).

## 12. Open questions and captures to do

Resolved by the write captures: STATUS and ID of a written packet, keyboard response, differential write and format of the written stream, mapping of MS-2, nature of the colour (not RGB (C+B); hue (H)), SET ACTIVITY TIMEOUTS. Resolved by the module capture of 2026-11-26: indexes, names and encoding of the 15 module settings, conversion of ticks per rotation (truncation), encoding of switches, format of a module gesture (§9.5). Resolved by the gesture capture of 2026-11-26: indexes of nine gestures in writes, clearing of a gesture (none), split of a two-way gesture (§9.5). Resolved by the `strace-gestes2.txt` and `strace-led.txt` captures of 2026-11-26: catalogue of combined values (mouse, keys, LED as rgb_ug), write of the Tune pinch 0x14 (combined value only, with 0x15), plain LED action written as a null key (§9.5). Resolved by the colour capture of 2026-11-26: 16-bit hue and byte 3 = saturation in the LED map (§9.6). Resolved by the effect capture of 2026-11-30: meaning of bytes b1 (`order_id`) and b2 (LED effect) of the layer list, effect numbering seen on the keyboard, write of the layer list, multi-packet write (host STATUS `00` everywhere, intermediate acknowledgements `01`, record split between two packets) (§9.1, §10.7). Resolved by a write from naya-create-web on 2026-11-30: the double tap (TYPE 0x10 wrapper on key k and on its second-set record 0x52 + k) works on the keyboard (§9.2).

1. **Multi-packet write**: resolved on 2026-11-30 for LED maps (§10.7). Host STATUS `00` in each packet, intermediate acknowledgement `01`, split record joined back by the keyboard. The same case remains to be seen on layer data (0x1004), where a variable-length record would be split. To do: a flash that changes enough keys of one layer to exceed 242 bytes, for example about thirty hold-taps.
2. **List writes**: WRITE LAYER LIST is captured for an effect change, one entry at a time (§10.1). Still never observed: adding, deleting or moving a layer (entry `[i] 00 00 00`), and WRITE MODULE CONFIG LIST. To do: add or delete a layer, or a module config, then capture.
3. **Full write**: capture a flash after CLEAR ALL DATA, or a first flash on a blank keyboard, to see the write of all records of a layer (82, or 156 with the second set of slots) and the "wipe list". Warning: this is a destructive operation.
4. **Error responses** (0x11 to 0x19, Busy) to a write: never observed.
5. **Key without a binding on the base layer**: written as none (`07 00`) according to (G), not verified. Only the case of a non-base layer (written `0e 00`) is confirmed. To do: delete a binding on layer 0 and capture. This will also tell apart the "base layer" rule and the "transparent as default" setting (§10.5). Byte b1 of the list plays no role here: it is `order_id` (G, §9.1).
6. **Module configs.** The settings are resolved: the 15 Touch, Track and Tune settings are linked to their index (C+J) and to their `MS-n` identifier (G+U), tick conversion included (§9.5). For Track 0x00 and 0x01, it remained to confirm which label received 41 and which 19. The input could not be confirmed, but index 0x00 was checked physically (pointer movement) on 2026-11-26. Still open:
   - the role of index 0x04 (MODE), which no NayaFlow setting feeds and which NayaCore never writes;
   - Track indexes 0x10 to 0x13, which carry scroll bindings on the keyboard but which no NayaFlow gesture reaches;
   - the sub-slots of the Track buttons (hold, double tap, tap-hold): NayaCore maps them all to the same slot (G, §9.5). It remains to see whether the firmware accepts a hold_tap in a button slot (H), and double tap has no known encoding;
   - the slots of the gestures hidden in the interface (double tap, 3- and 4-finger pinch and spread on the Touch, etc.) and the indexes that the log does not name;
   - the plain LED action in a module and the modifier in square brackets ("[LALT]"): causes established (G, §9.5). It remains to check on the keyboard that a plain LED action written as rgb_ug (`18 09 08 07 00 00 00 00 00 00 00`) works (H, strong);
   - the `invert`, `direction`, `threshold` and `mode` columns of `module_bindings`: only `invert` has an effect, swapping the two actions of a pair (G, §9.5). To confirm by capture: `invert = 1` on the Tune 2-finger vertical should write SCROLL_UP at 0x10. naya-create-web already writes this swapped pair (experimental, §9.5); to check on the keyboard: the direction actually reverses;
   - combined values on the Tune dial (0x22/0x23): never captured; naya-create-web writes them (experimental, §9.5). To check on the keyboard: the dial runs them, and which way clockwise goes (1st action at 0x23 by convention);
   - the firmware bounds: only the interface bounds are known (U).
7. **LED map**: the format is resolved (§9.6): u16 LE hue and saturation, confirmed in writes (C). Still open: the dropping of V, known through (G) only (to do: capture `#800000`, expected `00 00 64`, entered outside the NayaFlow picker); whether the firmware switches off on `S == 150` only or on any `S > 100` (H; only `00 00 96` is ever written). Resolved on 2026-11-30 (C): the "LED OFF" sentinel `00 00 96` switches the LED off, greys `00 00 00` light it in white; the role of LEDs 0x58 to 0x87 (H: two light bars).
8. **Activity timeouts**: which of the 3 values of SET ACTIVITY TIMEOUTS is the "idle" timeout, which the "sleep" timeout, and the meaning of the third. To do: change these settings in NayaFlow, then capture.
9. **Macros** (0x1005 to 0x1008): **not supported by firmware 0.3.41.0**: READ MACRO LIST answers 0x11 Invalid Command (C, 2026-12-01, read-only probe, §6.1). No macro was created during the tests. NayaCore v6.11.0 implements none of the four commands and serialises TYPE 0x02 as `07` (G, §6.1): NayaFlow macros never reach the keyboard. Whether firmware 0.3.41.0 answers READ MACRO LIST is unknown. To do: run the read-only probe of naya-create-web (§6.1) and record the response (Invalid Command 0x11, No Data 0x18, a list, or no response).
10. **Second set of slots (0x52 to 0x9B)**: the double tap is verified on the keyboard (C, 2026-11-30, written by naya-create-web, §9.2): tap after the term, double tap on two quick presses, auto-repeat of the tap when held, read-back identical. Also verified on layer 1 (C, 2026-12-01), with a wrapper around a transparent tap. The firmware added the second set to layers 0 and 1 after writes to them, so the fill is not specific to layer 0 nor to one action type. The tap_hold side (a hold_tap inside the 0x52 + k wrapper, §9.2) is verified too (C, 2026-12-01, written by naya-create-web): a tap, then a press held, activates the tap_hold action, triggered at release as observed. Still open: a capture of a NayaFlow flash that defines a double tap; whether every layer write makes the firmware add the second set (§9.2).
11. **Bluetooth, out and naya sub-codes**: only those present in the current keymap are known (C). Their full tables are not in the exported decompiled code. The LED table, however, is known (G, §9.3); what remains are the LED p1 values that NayaCore does not use (0x01 to 0x06, 0x0C, 0x0E), to test by direct write (H). Also to check on the keyboard: an LED_SWIRL key (p2 = 2) should give Spectrum, and LED_SPEC (p2 = 3) Swirl (H, §9.3).
12. **Other SYSTEM and BLE writes** (SET HOST OS, SET BLE NAME, SELECT BLE PROFILE…): never captured.
13. **Text detection** (fwvchk, keyboard_mode_release_toggle): executed and logged on 2026-11-25 at 12:10:45 (J), but never captured with strace; the expected text responses are therefore not known. It was triggered on a keyboard left in an inconsistent state after an abrupt shutdown of NayaCore. (H) It could also be used for old firmware or a special mode.
14. **Field validator** and **checksum computation**: missing from the decompiled code (the parser only reads the CHK byte). The XOR range is therefore established by the captures only (C, 4,322 frames out of 4,322, including the frames written by the host).
15. **Profile LED settings** (PWM scanmode, maximum brightness, led_layer_override): never sent by NayaCore 6.11.0 (G, §6.5), so never captured. The DATA format (`FF` then the value) is (H). To test by direct sending, for example `aa 00 50 00 ed 05 10 14 00 ff 01 fa 04` (SET LED LAYER OVERRIDE to 1), then the same with `00`. (H) led_layer_override would decide whether an LED action done with a key keeps its effect until the keyboard restarts (0), or only until the next layer change (1), where the layer effect (b2) would come back.
16. **"Single command" LED commands 0xED**: NayaCore can relay them, but their origin on the NayaFlow side is not traced (G, U). None was captured.

## Appendix: decoding tool

`scripts/decode-capture.py` (Python ≥ 3.8, standard library, `python3 -I`):

- reads a strace capture;
- reassembles the streams per descriptor and per direction, handling `<unfinished …>` and `<… resumed>` and ignoring `ERESTARTSYS`;
- splits the frames, checks CHK and EOT, and reports unknown SRC/DST, unknown TYPE or LEN > 0xF5 ("OK (cadrage)", i.e. "OK (framing)", only guarantees the framing);
- reports invalid escapes, strings truncated by strace (`-s` too small) and missing `-tt`/`-ttt` timestamps;
- prints one frame per line.

It only handles `read`, `write` and `close`: `readv`, `writev`, `pread64`, `recv` and similar calls are only reported.

REMAP blocks (multi-packet reads and writes) are reassembled in all modes. Labels of a dubious block (the tool prints them in French):

| Label | Case |
|---|---|
| INCOMPLET (incomplete) | Missing packet; missing acknowledgement, i.e. next REMAP request started towards the same device before the acknowledgement ("accusé manquant … : écriture suivante commencée", i.e. "missing acknowledgement …: next write started"); block not finished at the end of the capture |
| DÉSORDONNÉ (out of order) | Duplicate, ID order, orphan acknowledgement; malformed acknowledgement: ID ≠ 00, no DATA, or DATA other than `[index]` (LEN ≠ 4); final acknowledgement (STATUS 00) received before the packet with ID 00 was sent |
| ERREUR (error) | Error STATUS (0x11 to 0x19). Conservative choice: a Busy (0x12) followed by a successful resend still gives an ERREUR block (the resend forms a second, complete block) and exit code 1 |
| MALFORMÉ (malformed) | The reassembled stream does not split exactly: truncated TLV record, module slot 0x4A to 0x51 shorter than 3 bytes, LED map whose length is not a multiple of 4, truncated list entry, unsplit remainder |

Exit code, whatever the mode: 0 without anomaly; 1 for invalid frames, bytes outside frames, dubious strace lines or at least one dubious block (INCOMPLET, DÉSORDONNÉ, ERREUR or MALFORMÉ); 2 if the capture is missing or unusable.

| Option | Effect |
|---|---|
| `--summary` | Counts the commands, the REMAP read blocks and the REMAP writes |
| `--keymap` | Reassembles and decodes, in chronological order: the reads of layers, module configs and LED maps (a read-back of the same index forms a separate block); the REMAP writes (WRITE LAYER LIST/DATA, WRITE MODULE CONFIG LIST/DATA, WRITE LED MAP DATA, CLEAR ALL DATA), i.e. the H→K packets of one command (ID N-1 … 0, index byte removed from each packet) with their K→H acknowledgements. Written records are decoded like read ones. An LED map is summarised by value, with its indexes given as ranges (example: `26 00 64  teinte= 38  octet 3=100  : 134 LED : 0x00-0x0f, 0x11-0x1d, 0x1f-0x87`, then `00 00 64  teinte=  0  octet 3=100  : LED 16 (0x10), 30 (0x1e)`; "teinte" = hue, "octet" = byte). Each block is marked "complet" (complete) or with one or more labels (see below) |
| `--fd N` | Filters on one descriptor |
| `--max-bytes N` | Truncates the data display |
| `--invalid-only` | Only shows invalid frames |

Results on the six captures (exit code 0 in all three modes, no dubious or MALFORMÉ block):

| Capture | Valid frames | Read blocks | REMAP writes |
|---|---|---|---|
| `strace-lecture.txt` | 228 / 228 | 10 complete | 0 |
| `strace-ecriture.txt` | 1,750 / 1,750 | 50 complete | 5 complete |
| `strace-retour.txt` (frozen, 72,368,721 bytes) | 354 / 354 | 20 complete | 3 complete |
| `strace-modules.txt` (frozen, 171,433,574 bytes) | 1,354 / 1,354 | 70 complete | 8 complete |
| `strace-gestes.txt` (frozen, 96,159,821 bytes) | 636 / 636 | 50 complete | 7 complete |
| `strace-effets.txt` (2026-11-30, 86,619,465 bytes) | 850 / 850 | 60 complete | 8 complete, of which 3 in 3 packets |

