# Trolley Driver Station

## GitHub Pages deployment

Pushing to `main` runs the GitHub Actions workflow in `.github/workflows/deploy-pages.yml` and deploys the production build to GitHub Pages. On the repository's first deployment, open **Settings → Pages** and set **Source** to **GitHub Actions**. The workflow determines the repository subpath automatically, so it works for project Pages URLs as well.

## Install and offline use (desktop)

Open the deployed site once while connected to the internet, then use Chrome or Edge's **Install app** option (the install icon in the address bar or the three-dot menu). The app shell and assets are cached for offline startup; requests to the robot itself are deliberately never cached and still require the PC to be on the robot's local network.

## Driving with a Joy-Con paired to this PC

The station can drive the trolley directly from a Joy-Con paired to the
Windows machine, instead of pairing it to a phone. Hold a button, push the
stick, release to stop.

### Why this needs WebHID

**The Gamepad API cannot see a Joy-Con's analog stick.** A Joy-Con paired to
anything other than a Switch runs in *simple HID mode*, where the stick is
reported as an eight direction hat switch. The analog values are not in the
input reports at all, so no amount of remapping recovers them - the stick
shows up as buttons, and `axes` stays at zero.

Getting the real values means sending subcommand `0x03 0x30` to put the
controller into *standard full mode*, which reports the stick as two 12 bit
values at 60Hz. Sending an HID **output** report is something only WebHID can
do, which is why this path exists and the browser gamepad path does not.

WebHID is available in Chrome and Edge on the desktop.

### Setup

1. **Pair the Joy-Con to Windows.**
   Detach it from the Switch and make sure the Switch is not connected to it.
   Hold the small round **SYNC** button on the rail (between SL and SR) for
   about five seconds until the lights run back and forth, then add it from
   **Settings → Bluetooth & devices → Add device**.

2. **Open the station from `localhost`.**

   ```bash
   npm install
   npm run dev
   ```

   This matters twice over. WebHID needs a secure context, and `localhost`
   counts as one. Opening the deployed GitHub Pages build instead puts the
   page on `https`, and the robot is plain `http` - the API calls and the
   teleop socket are then blocked as mixed content.

3. **Set the robot address** in the connection panel as usual.

4. **Press PAIR** in the JOY-CON panel and pick the controller in the browser
   dialog. The grant is remembered, so this is a one time step per browser
   profile.

5. **Press STICK SETUP** and follow the three prompts: leave the stick
   centred, push the way you want to go forward and hold, push the way you
   want to turn right and hold.

   A Joy-Con held sideways has its stick rotated ninety degrees, and the two
   sides rotate opposite ways. Rather than guess, the station learns it from
   you. The result is stored per browser and is thrown away if you swap to
   the other Joy-Con.

### Driving

| Action | Result |
| --- | --- |
| Hold any button + push the stick | Drives, while the button is held |
| Release the button | Stops |
| Hold a button for one second with no control | Takes the driver role |

**Any button works as the deadman.** Button numbering moves around with how
the controller is held, so nothing is hard coded. Sideways, SL and SR fall
under your fingers.

Driving and turning are exclusive - whichever way the stick is pushed
furthest wins. That matches the phone controller and `joy_teleop`, so the
trolley handles the same whoever is driving.

The station is just another teleop client, so it holds the same driver role
the phone would. Only one of them drives at a time.

### When it stops

The station stops sending drive commands if any of these happen.

| Condition | Why |
| --- | --- |
| Button released | The point of a deadman |
| Reports stop for 150ms | Controller off, out of range, or asleep |
| Window hidden or loses focus | HID reports keep arriving in the background, so this has to be explicit |
| Teleop socket drops | Nothing to send to |
| Driver role lost | Someone else took control |
| Drive output disabled | The ENABLED toggle above |

After any stop you did not ask for, **the button has to be released and
pressed again** before the trolley moves. Simply stopping is not enough: the
HID stack keeps reporting the last button state, so the next tick would see
the same press and drive straight off.

Behind all of it, the robot zeroes the velocity if commands stop arriving for
`command_timeout` (0.3s). Stopping *sending* is the real guarantee; the
explicit stop message only makes it happen sooner.

### Troubleshooting

| Symptom | Check |
| --- | --- |
| PAIR is greyed out | Not a secure context. Open the page from `http://localhost`, and use Chrome or Edge |
| The picker is empty | The Joy-Con is not paired to Windows, or the Switch grabbed it back. Re-run SYNC |
| Stuck on "Switching the controller into full mode" | The controller is paired but not answering. Wake it with a button press; the mode command is retried until reports arrive |
| Stick pushes do nothing | Run STICK SETUP. Until it has been run once, the orientation is unknown |
| Forward goes backwards | Run STICK SETUP again |
| "No teleop socket" | Wrong robot address, or the page is on `https` and the socket is being blocked as mixed content |
| Trolley creeps with the stick centred | Stick drift. Raise `DEFAULT_DEADZONE` in `src/teleop/stick.ts` |

### Where the code lives

| File | Role |
| --- | --- |
| `src/teleop/report.ts` | Decoding standard full mode reports. Pure |
| `src/teleop/stick.ts` | Raw counts to a drive command, and learning the orientation. Pure |
| `src/teleop/joycon.ts` | WebHID: picking the device, holding it in full mode |
| `src/teleop/socket.ts` | The teleop WebSocket protocol |
| `src/teleop/useJoyConTeleop.ts` | The send loop and every stop rule above |
| `src/components/JoyConPanel.tsx` | The panel |

The two pure modules are unit tested, including the rule that a pushed stick
commands nothing without the deadman.

```bash
npm test
```

## Development

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
