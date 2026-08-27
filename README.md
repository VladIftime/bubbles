# bubbles.js

A zero-dependency WebGL **soap-bubble screensaver** for your website. Physically based thin-film light interference — the bubbles shimmer with real spectral colors, not a texture loop.

- **Single file** — no dependencies, no build step, ~14 KB
- **WebGL 1.0** — works everywhere, including older devices
- **Zero GPU cost when hidden** — the render loop only runs while bubbles are visible
- **Accessibility** — honors `prefers-reduced-motion` and pauses when the tab is hidden
- **Idle-aware** — optional screensaver mode: bubbles appear after a configurable idle delay and vanish on any activity

> **Demo:** https://VladIftime.github.io/bubbles/

## Quick start

1. Add a canvas to your page:

```html
<canvas id="bubbles-overlay"></canvas>
```

2. Style the overlay (fixed, full-viewport, click-through, fading):

```css
#bubbles-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: 999;
  pointer-events: none;      /* bubbles never block your UI */
  opacity: 1;
  transition: opacity 0.8s ease;  /* used for the show/hide fade */
}
```

3. Load the script and drive it:

```html
<script src="bubbles.js"></script>
<script>
  Bubbles.init({ canvas: '#bubbles-overlay' });
  Bubbles.show();
</script>
```

That's it. You can also install via jsDelivr without cloning anything:

```html
<script src="https://cdn.jsdelivr.net/gh/VladIftime/bubbles/bubbles.js"></script>
```

## API

### `Bubbles.init(options)`

Creates and starts an instance. Returns the instance, or `null` if WebGL is unavailable or the user has `prefers-reduced-motion: reduce` set.

| Option     | Type            | Default              | Description |
|------------|-----------------|----------------------|-------------|
| `canvas`   | string / element | `'#bubbles-overlay'` | Canvas element or CSS selector for it |
| `idleDelay`| number          | `4300`               | Milliseconds of inactivity before auto-show (idle mode only) |
| `autoIdle` | boolean         | `false`              | Start the idle cycle immediately (screensaver mode) |

### `Bubbles.show()`

Shows the bubbles and starts the render loop.

### `Bubbles.hide()`

Hides the bubbles and stops the render loop instantly (the last frame is dissolved by the CSS fade). If the idle cycle is active, the idle timer is re-armed.

### `Bubbles.destroy()`

Stops everything and detaches all listeners. Recover memory by releasing your reference.

### `instance.startIdleCycle()`

Arms the idle timer — bubbles appear after `idleDelay` ms of inactivity. Any mouse / keyboard / scroll / touch activity hides them again and re-arms the timer. This is what `autoIdle: true` calls internally.

### Events

Dispatched on `document`:

| Event          | When |
|----------------|------|
| `bubbles-show` | Bubbles become visible |
| `bubbles-hide` | Bubbles are hidden |

Use them to coordinate with the rest of your UI (e.g. swap text while the screensaver plays — the `vladifti.me` portfolio uses them to sync a typewriter header).

## How it works

Each bubble is rendered with the method described by **Iwasaki et al. (CGI 2004)**:

1. **Spectral interference** — for every wavelength from 380–780 nm, the reflectivity of the soap film is computed from the thin-film interference equations (perpendicular and parallel polarization, film thickness 150–1200 nm, refractive index 1.33). The results are precomputed once into a 256×256 lookup texture indexed by (film thickness, viewing angle).
2. **Two-pass GPU blend** — per frame, bubbles are rendered into an off-screen framebuffer in two passes implementing `Lp = (1 − R)·Lit + R·Lir`: one pass accumulates the transmitted light, one the reflected interference color, blended with multiplicative/additive blending exactly as in the paper.
3. **Surface detail** — a per-bubble fBm normal perturbation simulates the constantly shifting soap film, animated over time.

Physics (drift, buoyancy, bounce, bubble–bubble collisions, spawn/fade lifecycles) keeps the bubbles in view and moving like the real thing.

## References & credits

- **Kei Iwasaki, Keichi Matsuzawa, Tomoyuki Nishita** — *"Real-Time Rendering of Soap Bubbles Taking into Account Light Interference."* Computer Graphics International 2004 (CGI 2004), pp. 344–348, University of Tokyo. [dblp record](https://dblp.org/rec/conf/cgi/IwasakiMN04)
- **Windows Vista Bubbles screensaver** (© Microsoft) — visual inspiration; this project is an independent WebGL implementation of the CGI 2004 paper.
- **vista.css** — [github.com/Vleid/vista.css](https://github.com/Vleid/vista.css) (MIT) — the demo page's window, buttons, and wallpaper are styled with vista.css, loaded from jsDelivr. The background image is the Windows Vista default wallpaper, used for demo purposes only.
- Originally developed for the [vladifti.me](https://vladifti.me) portfolio.

## GitHub Pages

The demo is published with GitHub Pages via a GitHub Actions workflow (`.github/workflows/deploy.yml`) — same setup as the vista.css project. To enable it on your fork: **Settings → Pages → Source → GitHub Actions** (the workflow sets it up automatically on first run), or deploy the branch manually. The demo URL is `https://<user>.github.io/bubbles/`.

## License

MIT — see [LICENSE](LICENSE). The bubbles code is free to use in personal and commercial projects. The demo wallpaper is © Microsoft and included only by remote reference for demonstration.
