# AntDesk-Orbit

**English** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

Orbit is a mission control wallpaper built with React, TypeScript, WebGL 2 and SVG. CPU and GPU gauges sit at bottom left, the local clock in the center of the bottom row and an interactive globe at bottom right.

<p align="center">
  <a href="docs/sunrise.png"><img src="docs/sunrise.png" width="49%" alt="Sunrise over the Indian Ocean"></a> <a href="docs/night.png"><img src="docs/night.png" width="49%" alt="City lights at night"></a>
  <br><em>Sunrise and night · Simulated telemetry</em>
</p>

The default route starts at sunrise at 400 km and follows a 35.5° track over populated latitudes. The camera turns slowly and cuts to the reverse angle twice per orbit to frame both sunrise and sunset. Choose Pacific start for the original departure point. Classic orbit retains the 51.6° inclination. Extreme projects the [ESO/S. Brunier all-sky photograph](https://www.eso.org/public/images/eso0932a/) onto the celestial sphere. Other presets and the fallback use 8,920 catalog stars. UTC and observer position determine the view of the sky, Sun and Moon. Earth occludes distant objects. The Sun drives a moving day–night boundary, ocean glints and cloud shadows. Atmospheric scattering, night airglow and lens reflections are approximated in the Earth shader. The green band fades into a faint teal or amber haze toward the horizon. Blue twilight follows the local Sun angle. Direct glare fades as Earth covers the Sun. The surface combines NASA imagery from June 2004 and 2016 night lights with a static cloud map. Local slopes from NOAA ETOPO 2022 respond to the Sun. Natural Earth coastlines separate land from water, with sea depth tinting the shallows. The sunglint follows the Sun and viewing angle. Ultra uses a simulated wind field and two scales of surface detail to vary the width and brightness of the reflection. Relief affects light on the spherical surface, so mountains do not change the silhouette. Weather and lighting patterns are historical or simulated.

The [flight scripts](src/sight-script.ts) sample the path and camera independently. Golden Sunset starts with the Sun about 2° above the horizon through a 45 mm lens. Returning to the default route joins it near the current position.

Orbit uses matching Blender fonts if installed. [Rajdhani](public/OFL-Rajdhani.txt) is embedded for offline use. No font installation is required.

[Data credits and licenses](public/credits.txt)

The textured Earth, Sun and Moon require WebGL 2. Canvas fallback shows stars and a plain horizon. Append `?sky=static` to the preview URL to freeze the sky.

Drag the globe to rotate the orbit and camera together. The track rises 18° to the right and curves gently with the orbital plane tilted 8° from edge-on. Earth rotates beneath the fixed dot. The coordinates on the left show the point directly below the camera. A gradual change in brightness separates day from night. The pale blue sector fades outward from the dot, showing the camera heading and horizontal field of view. The position dot, lock and sightseeing buttons light up on hover. Click the dot or press Enter with the globe focused to reverse flight and viewing direction at the current position. Click again to switch back. The lower-right padlock holds the camera over a fixed point on Earth while daylight continues to change. Click again to resume. Click the upper-right viewfinder to cycle through Golden Sunset, the Milky Way and the default orbit. Orbit picks a night-side view for the current date and time, favoring the galactic center when visible and a darker stretch of the band when the Sun is nearby. Drag to take over mid-flight. Hold the viewfinder for 1.5 seconds to restore the selected orbit and your lens settings. Both actions on the viewfinder release the lock. The globe requires mouse input from the host or keyboard focus for the arrow keys.

Flyover speed sets a visual speed limit of 5–90°/s, initially 30°/s. Longer lenses above 45 mm slow the transition. The camera eases into and out of motion at a constant orbital radius. The transition is visual and does not model thrust or fuel use. Still and reduced motion skip the transition.

## Wallpaper Engine settings

On first use, Orbit selects Extreme quality, Cinematic photography, 35 mm, Film grading and Cinematic stars. Frame rate and taskbar clearance are automatic. On-screen text follows Wallpaper Engine or the browser by default. You can select English, Simplified Chinese or Japanese independently. Instrument abbreviations stay in English.

Taskbar clearance defaults to Auto. In a full-height wallpaper, the bottom instruments move above the space reserved by the desktop. The background stays full screen. For hidden taskbars or inaccurate work areas, select Manual and set 0–160 CSS pixels (default 48), or select Off for the original spacing.

Open `dist/project.json` in Wallpaper Engine. Atlas uses a soft terrain palette, a geographic grid and a 720p pixel budget. Balanced is the default. Ultra adds procedural cloud detail, directional filtering where supported and up to 1.25× background sampling per axis within a 4K pixel budget. Extreme targets 30 fps at up to 1920 × 1080. It samples cloud density along view and sunlight rays, models city light scattered by clouds, and adds finer wave slopes and directional terrain shading. All four modes keep the instruments at display resolution. The host frame limit still applies.

Realistic uses cloud shells at 1.8, 5.5 and 11 km in Ultra. Atlas draws the lowest shell and Balanced draws the two lower shells. Rays toward the Sun project shadows onto the spherical surface and lower clouds. Cinematic raises the shells by 32% and strengthens warm highlights and shadow contrast. The layer masks are estimated from one static image. They do not represent observed cloud heights.

Original keeps a 60° vertical field of view. The 28–170 mm lenses use a 36 mm frame width and place the horizon apex at screen center with zero offset and roll. Horizon offset changes pitch. Positive values move the horizon down. Yaw and roll control direction and tilt. Longer lenses can reveal the limits of the cloud map.

Color grade and Stars follow Photography in Auto. Film balances cool shadows and warm highlights. Soft compresses highlights further. Cinematic and Deep space keep stars visible in daylight as an artistic effect. In Extreme, catalog magnitudes and B−V color indices guide the brightness and color of prominent stars. The photographic background supplies fainter stars, nebulae and dust lanes. Two fixed planetary images are masked. Exposure adjusts the Earth and atmosphere in hundredths of a stop. Lens glare adjusts the flare independently of the solar disk.

Auto targets 5 FPS in Atlas, 15 in Balanced and 30 in Ultra and Extreme, subject to the host limit. Still freezes the background while the clock and gauges continue updating. For games, [stop the wallpaper on fullscreen to release memory](https://help.wallpaperengine.io/en/performance/game.html).

The Earth, clock and globe work offline without an installer. Select **Telemetry → Demo** to preview the gauges. For local readings, check [Releases](https://github.com/Antknt47/AntDesk-Orbit/releases) for the optional companion and compare its SHA-256 with `SHA256SUMS.txt` before running it. The wallpaper and Orbit Monitor do not upload readings. Other processes on the same PC can read the local endpoint without authentication.

**Live telemetry** is optional. On Windows 10/11 x64, run `Orbit.Monitor.Setup.exe` from the companion release once and approve the Windows administrator prompt. The installer includes the .NET runtime and registers **Orbit Monitor** as an automatic Windows service under LocalSystem. No account, port settings or separate monitoring app are needed. Uninstall **Orbit Monitor** from Windows Settings → Apps.

Each gauge shows 30 seconds of sampled load. The arc and percentage share a one-second transition toward the arithmetic mean of the latest five samples. The history graph uses raw samples. Thin bars above RAM and VRAM show the fraction of memory in use when total capacity is available. Network arrows animate in the direction of traffic. Reduced motion keeps the readings visible without animation.

With **Telemetry → Local**, the wallpaper shows Earth, the clock and globe until the service connects. Hardware readings appear automatically and disappear after five seconds without fresh data. **Demo** shows labeled simulated readings. Browser previews use demo data unless opened with `?live`.

[Orbit Monitor](monitor/Program.cs) uses [LibreHardwareMonitorLib](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) exclusively. The service listens on `127.0.0.1:48127` and samples on request at a target of 2 Hz during playback. Sensor refresh rates vary. Network rates sum reported adapters, SSD temperature uses the system NVMe drive and VRAM can include driver reservations. Some CPU sensors need a compatible [PawnIO](https://pawnio.eu/) driver. Setup includes the original [PawnIO 2.2.0 installer](https://github.com/namazso/PawnIO.Setup/releases/tag/2.2.0). It reuses a running driver or installs it offline under the same administrator approval. A disabled driver stays disabled. If installation fails or a restart is needed, available metrics still work. Removing Orbit Monitor leaves PawnIO available to other apps.

## Design decisions

- **Independent data and rendering.** [TelemetryProvider and BackgroundSource](src/ports.ts) let the dashboard consume snapshots and draw the background independently. A new data source can reuse the existing gauges.
- **Missing readings stay distinct from zero.** [Reading validation](src/telemetry-utils.ts) rejects unavailable values, non-finite numbers and samples older than five seconds. When connected, the dashboard shows a dash (—) for missing CPU or GPU load and hides unavailable secondary metrics.

## Run locally

With Node.js 22.12+ and npm installed, run these commands from the project root.

```sh
npm ci
npm run build
npm run preview
```

Open the local URL printed in the terminal. The build runs TypeScript checks and writes the web app to `dist/`. For development, use `npm run dev`.

To package both downloads on Windows x64, install the .NET 10 SDK or later, PowerShell 7 and Inno Setup 6.7.3. Run `pwsh -File packaging/release.ps1` after `npm ci`. The wallpaper ZIP, separate installer and SHA-256 checksums are written to `publish/releases/`. Only the extracted web files belong in the Wallpaper Engine project. Build from a clean working tree and verify the installer signature or checksum before running it.

## License and credits

The original wallpaper code, shaders, Orbit Monitor, tests and packaging scripts are licensed under [Apache 2.0](LICENSE). See [NOTICE](NOTICE) for attribution.

The author reserves rights in the [project branding and original promotional material](TRADEMARKS.md), including original contributions to the screenshots. [Third-party software and assets](THIRD_PARTY_NOTICES.md) retain their own terms. The adapted HYG star catalog remains under CC BY-SA 4.0.
