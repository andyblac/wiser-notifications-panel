# Wiser Notifications Panel

A Home Assistant sidebar panel for managing native Wiser notifications and
automations. The [Wiser Home](https://github.com/asantaga/wiserHomeAssistantPlatform)
integration installs and updates the panel.

Notifications are stored on the Wiser hub. The panel does not create Home Assistant automations or substitute Home Assistant notifications.

## Features

- Configure under-power and over-power equipment notifications.
- Set the power limit and period in minutes.
- Enable, disable, update, or delete existing notifications.
- Manage supported smoke alarm and sensor notification toggles.
- Enable or disable Wiser automations.
- Delete Wiser automations.
- Support multiple Wiser hubs.
- Configure the desktop column count and device order for each notification category.
- Responsive layout with native Home Assistant state labels, time units and action messages.
- Danish, Dutch, English, Finnish, French, German, Hungarian, Norwegian
  Bokmål, Portuguese, Spanish, and Swedish translations.

## Requirements

Open **Notifications** from the Wiser sidebar. The panel uses these WebSocket
commands from the Wiser Home integration.

- `wiser/hubs`
- `wiser/notifications`
- `wiser/power_notification/set`
- `wiser/power_notification/set_enabled`
- `wiser/power_notification/delete`
- `wiser/device_notification/set`
- `wiser/automation/set_enabled`
- `wiser/automation/delete`
- `wiser/panel/configure`

Write operations require a Home Assistant administrator account.

## Development

Use Node.js 22 or newer and install the dependencies with `npm ci`.

```sh
npm test
npm run build:dev
```

The built panel is written to `dist/wiser-notifications-panel.js`.

## Build commands

Builds format source files with Prettier locally. CI checks formatting before bundling. Test builds also check formatting.

Run from this repository with Node dependencies already installed:

```sh
node scripts/build.mjs --dev
node scripts/build.mjs --release
```

These commands are shared by all Wiser cards and panels. The dev command advances
the development version; the release command prepares its final release version.
The existing `npm run build:dev` and `npm run build:release` aliases also work.
