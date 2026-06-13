# Clash for Raycast

Control a local mihomo/Clash core from Raycast. The extension can install the
core, manage subscriptions, switch proxy groups, edit routing rules, and toggle
the macOS system proxy.

## Commands

- `Clash Setup`: Install or update the core and geodata, generate and validate
  the config, start or stop the background core, and repair system proxy state.
- `Clash Dashboard`: Add and update subscriptions, switch the active route,
  manage custom proxy groups, test latency, change outbound mode, and toggle the
  system proxy.
- `Clash Rules`: View built-in rule sets and add, edit, reorder, or remove
  custom routing rules.

## Quick Start

1. Open `Clash Setup`.
2. Run `Download / Update Core`.
3. Add at least one subscription from `Clash Dashboard`.
4. Generate and validate the config.
5. Start the core.
6. Enable the system proxy from `Clash Dashboard` or `Clash Setup`.

If another Clash client such as Clash Verge or ClashX Meta is already using the
same controller port, quit that app first or change the ports in Raycast
preferences.

## Configuration

Open Raycast Preferences, select `Clash for Raycast`, and adjust these settings
when needed:

- `Mixed Port`: HTTP and SOCKS proxy port used by the local core. Default:
  `7890`.
- `Controller Port`: REST API port used by the extension to control the core.
  Default: `9090`.
- `Latency Test URL`: URL used for proxy health checks. Use
  `https://cp.cloudflare.com` if the default URL is blocked on your network.
- `GitHub Download Mirror`: Mirror prefix used when direct GitHub downloads
  fail.
- `Allow LAN`: Allows other devices on your local network to use the proxy.

## Downloads and Data

The extension first reuses an existing `mihomo` binary from Homebrew or your
`PATH` when available. If no local binary is found, it downloads mihomo from the
MetaCubeX GitHub releases and downloads geodata from MetaCubeX meta-rules-dat.

Subscription URLs, generated config, downloaded geodata, logs, and the managed
core binary are stored in Raycast's extension support directory on your Mac. The
extension does not run analytics or send your configuration to any service other
than the subscription URLs and download sources you configure or use.

## Troubleshooting

- `Another Clash client owns the controller port`: Quit the other client or
  change `Controller Port`.
- `Core not installed`: Open `Clash Setup` and run `Download / Update Core`.
- `No nodes`: Update your subscription, regenerate the config, and make sure the
  core is running.
- Downloads fail: Set a GitHub mirror in preferences, or install `mihomo` with
  Homebrew and run setup again.
- System proxy points to the wrong port: Run `Re-Apply System Proxy` from
  `Clash Setup`.

## Uninstall

Run `Uninstall (Restore System Proxy)` from `Clash Setup`. This disables the
macOS system proxy and unloads the managed launch agent. Your local extension
data remains in Raycast's support directory so you can reinstall without losing
subscriptions and rules.

## License

MIT
