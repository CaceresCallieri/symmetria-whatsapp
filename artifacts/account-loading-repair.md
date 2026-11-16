# Account loading repair

## Findings

The affected host is `arch-laptop.tail2106c5.ts.net`, with local hostname `arch`
and user `jc`. Its application checkout is
`/home/jc/projects/symmetria-whatsapp-electron`.

The original process ran for approximately 39 hours. Only the Personal
WebContentsView existed. Its URL was empty, and `isLoadingMainFrame()` returned
true. The account creation loop awaited that navigation, so it never created
the Work view. Selecting an account hid the shell placeholder and exposed the
blank view.

A HEAD request through the same Electron session returned HTTP 200. Stopping
and retrying the navigation restored both accounts in approximately two
seconds. Their persistent sessions did not need repair or deletion. The
original browser or network trigger remains unknown: the desktop launcher
sent stdout and stderr to `/dev/null`, and the app kept no diagnostic log.

## Changes

- Each account starts its navigation independently of the other accounts.
- Each navigation gets a 30-second deadline.
- Recovery permits three automatic retries, after 2, 5 and 15 seconds.
- Manual Retry cancels the pending retry and starts a new retry budget.
- The shell shows loading and error states until the selected document loads.
- The shell snapshot includes account states and the selected account.
- Closing the window disposes recovery timers and closes the account views.
- Application diagnostics rotate at 1 MiB and keep one previous file.

The patch preserves the laptop's pre-existing microphone recovery changes and
verification changes. The initial repair ran before the seal and deployment
step. Its validation and machine changes below describe that initial repair.
No package update or persistent system configuration change was necessary.

## Validation

- Workspace: all 86 Node tests passed.
- Laptop: all 97 Node tests passed, including its existing microphone tests.
- `verify:loading`: all three live fault-injection checks passed in a
  disposable Electron profile. A paused document request timed out, another
  account stayed available, and the Retry button restored the affected view.
- The view-manager regression test failed against the original implementation
  because the first pending navigation blocked account creation. The negative
  test process then reached its external five-second limit.
- `verify:keyboard`: all seven checks passed with Electron 44.11.2 in the
  disposable profile, including two live extension frames.
- `verify:avatars`: all six checks passed in the disposable profile. An
  initial invocation used the shell's default config directory for its cache
  assertion and failed that assertion. Re-running with the same
  `XDG_CONFIG_HOME` as the app passed all six checks.
- On the laptop, both existing accounts reported `ready`, displayed their
  photos, and switched correctly. The selected account's chat interface
  rendered in a DevTools screenshot. Both account documents contained one
  live Surfingkeys frame each.
- A final normal launch loaded both accounts. Ports 9222 and 9229 were closed
  after verification.

No test sent a WhatsApp message. No avatar seeding or forced network failure
ran against the laptop's real account profiles. Notification delivery and a
PipeWire restart were outside this repair's runtime checks.

## Machine changes outside the checkouts

The following commands affected process state or temporary files. They did not
change persistent system settings.

### Laptop

- `kill -USR1 1096` enabled a temporary inspector for the original app.
  DevTools stopped and retried its pending navigation. Subsequent app exits
  removed this inspector and the temporary in-memory probe.
- `mktemp -d /tmp/symmetria-account-loading-backup.XXXXXX` created
  `/tmp/symmetria-account-loading-backup.918JKG`. This backup retains
  `before.patch` and `source.tar` with the pre-repair source and tracked diff.
- `rsync -a --partial-dir=.rsync-partial /tmp/symmetria-account-loading.patch
  jc@arch-laptop.tail2106c5.ts.net:/tmp/symmetria-account-loading.patch`
  copied the patch. Matching SHA-256:
  `1826a21f12b521c9c1ed701f5f818cb9f3fd963c2699bebae6a2edf441b0cd1e`.
  The patch was applied with `git apply` after `git apply --check` passed.
  A first patch check failed on the laptop's modified `package.json` and
  changed no files. The final patch used narrower context and preserved it.
- DevTools called `app.quit()` to close the original app and verification app.
- `uwsm app -- /home/jc/projects/symmetria-whatsapp-electron/bin/symmetria-whatsapp
  --remote-debugging-port=9222 --inspect=9229` attempted a scope launch. It
  exited because the SSH environment had no graphical display variables.
- `uwsm app -t service -a symmetria-whatsapp --
  /home/jc/projects/symmetria-whatsapp-electron/bin/symmetria-whatsapp
  --remote-debugging-port=9222 --inspect=9229` launched the verification app
  with the graphical session's environment. That app subsequently exited.
- `uwsm app -t service -a symmetria-whatsapp --
  /home/jc/projects/symmetria-whatsapp-electron/bin/symmetria-whatsapp`
  launched the final normal app. The app remains running as
  `app-uwsm-symmetria\x2dwhatsapp@eff409d3.service`.
- `kill -USR1 1582402` enabled a final temporary inspector. Calling
  `require('node:inspector').close()` removed it after the final state check.
- The app created
  `/home/jc/.config/symmetria-whatsapp/logs/application.log`. The logger uses
  directory mode 0700 and file mode 0600.
- DevTools wrote `/tmp/symmetria-whatsapp-repaired.png` for inspection. The
  temporary screenshot and transferred patch were removed after verification.

The final app is a transient graphical service. It is not enabled for future
logins. The existing desktop entry continues to use the repository launcher.
Inspect or stop this instance with:

```sh
systemctl --user status 'app-uwsm-symmetria\x2dwhatsapp@eff409d3.service'
systemctl --user stop 'app-uwsm-symmetria\x2dwhatsapp@eff409d3.service'
```

### Server

- `mesura-agent-service whatsapp-account-loading --memory 3G -- xvfb-run -a
  --server-args='-screen 0 1400x900x24' env
  XDG_CONFIG_HOME=/tmp/symmetria-loading-check.svcsGo
  XDG_CACHE_HOME=/tmp/symmetria-loading-check.svcsGo/cache npm start --
  --ozone-platform=x11 --remote-debugging-port=9332 --inspect=9339` launched
  the isolated app under Xvfb.
- `systemctl --user stop mesura-workload-whatsapp-account-loading` stopped
  that workload. Its disposable profile, temporary patch and screenshot were
  removed after verification.
- `rsync -a --partial-dir=.rsync-partial` transferred the Surfingkeys bundle
  from the laptop into the workspace's ignored `vendor/` directory. Both
  manifest hashes matched:
  `37fb28ee5ae29bc06a1acae17128964735028228c5bd4e27ac529350dfca99a8`.
- `npm ci` installed the workspace's existing npm dependencies. It installed
  no system packages.

## Limits

The watchdog detects browser navigation failures. It does not inspect WhatsApp
markup and cannot diagnose a WhatsApp application failure after the document
finishes loading. The exact trigger of the original pending navigation remains
unknown. A future failure now leaves a bounded log and a usable recovery path.
