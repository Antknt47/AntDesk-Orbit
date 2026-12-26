# Third-party software and data

The [Apache 2.0 license](LICENSE) for the project's original code does not replace the terms below. Each release includes a component-specific `THIRD_PARTY_NOTICES.txt`. Keep the applicable license texts, credits and source references when redistributing a component.

## Wallpaper

| Component | Terms and attribution |
| --- | --- |
| React, React DOM, Scheduler | MIT. The [web packaging script](packaging/wallpaper.mjs) includes the installed versions and license texts in the release. |
| Astronomy Engine | MIT, Don Cross. [License and attribution](public/credits.txt). |
| Material UI | [MIT notice](LICENSE-MUI.txt), Call-Em-All. |
| Rajdhani Medium and SemiBold | Indian Type Foundry, [SIL OFL 1.1](public/OFL-Rajdhani.txt). Latin WOFF2 subsets supplied through Fontsource. Blender fonts are not bundled. |

The [asset credits](public/credits.txt) record the source URLs, creators and transformations. They ship with the web wallpaper as `credits.txt`.

| File | Source and reuse terms |
| --- | --- |
| `src/eso0932a.jpg`, `src/sky-atlas.jpg` (reduced, planet-masked panorama), `src/sky-detail.jpg`, `src/sky-peaks.bin` | ESO/S. Brunier, [The Milky Way panorama](https://www.eso.org/public/images/eso0932a/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Orbit derives luminance detail and point-source positions, intensities and colors from the photograph. It masks two fixed planetary images, reprojects and grades the sky, reduces stellar halos and combines the result with catalog stars. |
| `src/stars.json`, `src/sky-matches.json` (902 HYG indices matched to ESO centroids and local sky colors) | David Nash / Astronexus, [HYG v4.1](https://github.com/astronexus/HYG-Database/tree/main/hyg/CURRENT). The filtered, rounded catalog of 8,920 stars and its bundled form remain under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Credit the source, indicate changes and share adaptations of the data under the same terms. |
| `src/clouds.jpg` | Solar System Scope, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The renderer derives simulated cloud layers from the coverage map. |
| `src/earth.jpg`, `src/night.jpg` | NASA Earth Observatory, Blue Marble and Black Marble. See the individual image credits and [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/). No endorsement is implied. |
| `src/slopes.png` | NOAA NCEI ETOPO 2022, CC0 1.0. Derived slopes and depth. |
| `src/shore.png` | Natural Earth public-domain land and lake data converted to a distance field. |

## Orbit Monitor and Windows installer

- **LibreHardwareMonitorLib, DiskInfoToolkit, RAMSPDToolkit-NDD and BlackSharp.Core** are distributed unmodified under [MPL 2.0](packaging/licenses/MPL-2.0.txt). The installed notices provide a source link for each exact revision. See also the [upstream acknowledgements](packaging/licenses/LibreHardwareMonitor-notices.txt).
- **HidSharp** uses Apache 2.0. The distribution includes its notice, the [Mono license text](packaging/licenses/Mono-LICENSE.txt) for Mono.Posix.NETStandard, and the applicable .NET runtime and library notices.
- **[PawnIO 2.2.0](https://github.com/namazso/PawnIO.Setup/releases/tag/2.2.0)** © namazso. All rights reserved. The official installer is redistributed unmodified. The [release script](packaging/release.ps1) checks its SHA-256 and Authenticode signature. The binary is excluded from the project's Apache license.
- **[Inno Setup](https://jrsoftware.org/)** by Jordan Russell and Martijn Laan builds the installer. The [monitor packaging script](packaging/monitor-notices.mjs) generates the installed inventory and notices from the published dependencies.

## Dependency records

See [npm's lockfile](package-lock.json) for web and development dependencies and [the NuGet lockfile](monitor/packages.lock.json) for managed dependencies. Build tools are included in these records even when they are absent from the distributed wallpaper and service.
