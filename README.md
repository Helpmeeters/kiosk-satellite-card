# Helpmeet: Kiosk Satellite Card

![Home Assistant Marketplace / HACS](https://img.shields.io/badge/Marketplace%20%2F%20HACS-Custom-41BDF5.svg?style=flat-square)
![GitHub Release](https://img.shields.io/github/v/release/Helpmeeters/kiosk-satellite-card?style=flat-square)
![License: MIT](https://img.shields.io/github/license/Helpmeeters/kiosk-satellite-card?style=flat-square)

A [Home Assistant Marketplace](https://www.home-assistant.io/integrations/marketplace/) / [HACS](https://hacs.xyz/) Lovelace card for managing an audio-only **Kiosk Satellite** in Home Assistant. Media playback, alarms and timers, intercom, and voice assistant controls are all in one compact, tabbed interface.

![Kiosk Satellite Card — Compact view with Ask bar open](https://raw.githubusercontent.com/Helpmeeters/kiosk-satellite-card/main/docs/images/collapsed-ask.png)

## Features

- **Compact Mode & Inline Ask** — Collapse the card into four interactive mini tiles for glanceable control, and send text queries directly to your satellite's configured voice assistant.
- **Now Playing** — Album art, track info, live progress bar, media volume slider, playback controls, and favorite button.
- **Alarms & Timers** — Side-by-side alarms and timers with inline creation, snooze, stop, and timer mute.
- **Intercom** — Dedicated intercom volume and one-tap mode switching (**Off**, **Ring**, **Answer**, **DND**).
- **Voice Agent** — Configure wake words, assistants, sensitivity, finished-speaking detection, chimes, and noise gate. When [Assist Speaker ID](https://github.com/witold-gren/home-assistant-assist-speaker-id) is installed, also displays the most recent speaker, voiceprint enrollment controls for this satellite, and automatic calibration status.
- **Header Quick Controls** — Master volume popup, mic mute toggle, battery status, firmware update indicator with diagnostics, and device power/admin menu.

## Panels

|                                                                                                                                           |                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Now Playing** ![Now Playing panel](https://raw.githubusercontent.com/Helpmeeters/kiosk-satellite-card/main/docs/images/now-playing.png) | **Alarms & Timers** ![Alarms & Timers panel](https://raw.githubusercontent.com/Helpmeeters/kiosk-satellite-card/main/docs/images/alarms-timers.png) |
| **Intercom** ![Intercom panel](https://raw.githubusercontent.com/Helpmeeters/kiosk-satellite-card/main/docs/images/intercom.png)          | **Voice Agent** ![Voice Agent panel](https://raw.githubusercontent.com/Helpmeeters/kiosk-satellite-card/main/docs/images/voice-agent.png)           |

## Installation

### Marketplace / HACS (Recommended)

![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)

*(This link opens **Marketplace** on Home Assistant 2026.11+ and **HACS** on earlier versions.)*

#### Home Assistant Marketplace (2026.11+)

1. Go to **Settings → Marketplace**.
2. In the upper-right corner, select **Add from link**.
3. Enter `https://github.com/Helpmeeters/kiosk-satellite-card` and select **Add** (if prompted for type, choose **Dashboard**).
4. Open **Helpmeet: Kiosk Satellite Card** in the list and select **Install**.

#### HACS (2026.10 and earlier)

1. Open **HACS** in Home Assistant.
2. Click the three-dot menu in the top right and select **Custom repositories**.
3. Enter `https://github.com/Helpmeeters/kiosk-satellite-card` and select **Dashboard** (or **Lovelace**) as the category.
4. Click **Add**, then search for **Helpmeet: Kiosk Satellite Card** and click **Download**.
5. Refresh your browser when prompted.

### Manual Installation

1. Download `kiosk-satellite-card.js` from the [latest release](https://github.com/Helpmeeters/kiosk-satellite-card/releases/latest).
2. Copy it to `/config/www/kiosk-satellite-card.js`.
3. In Home Assistant, go to **Settings → Dashboards → Resources**, click **Add Resource**, and enter:
   - **URL**: `/local/kiosk-satellite-card.js`
   - **Resource type**: `JavaScript Module`

## Configuration

### Visual Editor

Add **Kiosk Satellite Card** from the Home Assistant dashboard card picker and select your device in the **Kiosk satellite** dropdown.

### YAML

```yaml
type: custom:kiosk-satellite-card
device: a78b06196d065fff7a9bf5c7331e0e5e
```

| Option | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | `string` | **Yes** | `custom:kiosk-satellite-card` (legacy `custom:kiosk-redisplay` is also supported). |
| `device` | `string` | **Yes** | Device ID of an audio-only Kiosk Satellite (`kiosk_satellite` manufacturer with an `assist_satellite` entity). |

## Requirements

- A Kiosk Satellite device integrated into Home Assistant (ESPHome audio satellite).
- To **create alarms** from the card, `script.kiosk_satellite_alarms` must be configured and the kiosk's Home Assistant token must have administrator permissions. (Viewing, snoozing, and stopping alarms work directly from device entities.)

## Technical Reference

For entity pairing rules, service calls, and fallback behavior, see the [Technical Reference](docs/technical-reference.md).

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup and [SECURITY.md](SECURITY.md) for reporting vulnerabilities privately.

## Written with AI assistance

Much of this card's code, tests, and documentation was written with the help of AI coding assistants, then reviewed, tested, and directed by a human maintainer. If something looks wrong, please [open an issue](https://github.com/Helpmeeters/kiosk-satellite-card/issues).

## License

[MIT](LICENSE). Kiosk Satellite Card is part of Helpmeet, a family of Home Assistant integrations.
