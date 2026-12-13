# Scene Rehearsal design

Scene Rehearsal shares Scene Loom’s vvd shell. A blurred theatre-stage image fills the window and repeats inside the rounded canvas. The 60 px icon rail sits on the outer backdrop. The playback mark toggles the rail and the desktop canvas follows over 0.5 seconds. The canvas has 8 px outer insets, a 14 px radius and clipped overflow. Both backdrop layers drift on a 48-second cycle.

The library groups current rehearsals by Loom project and places earlier revisions in a collapsible section. Scene cards show top-down previews from authored object positions. The studio status row holds revision and scenario navigation, comparison and service status. The stage holds the 3D view, floating view tools and timeline. The 372 px inspector holds checklist progress, Events, Objects, Feedback and review actions. Checklist details open in a strong-glass dialog. Draft stand-ins are drawn as a lit stage: a warm key and lavender fill light, a warm floor glow, a soft contact shadow under each object, a fixed tint per box in manifest order, short glass name pills on standing stand-ins, and dashed amber routes. Floors and zones larger than 6 m render as faint glass. View buttons glide the camera around its target over 0.65 seconds, and a drag interrupts the glide. At 760 px and below the rail opens as an overlay and the inspector expands from the bottom.

## Type and color

Syne Variable sets the display headings and wordmark. Space Grotesk 400 and 500 set the interface text. JetBrains Mono 400 and 500 set times, coordinates, scene numbers and digests.

| Role | Value |
| --- | --- |
| Text | `#f7f6f3`, with soft and faint variants at 72% and 48% |
| Glass | `rgb(20 22 30 / 38%)`, 20 px blur |
| Strong glass | `rgb(18 20 28 / 70%)`, 28 px blur |
| Edges | White at 11%, with a 16% top highlight |
| Accent | `#abbcff` |
| Pass and accepted | `#8fe6c4` |
| Draft and rehearsal | `#c9b8ff` |
| Failed and open feedback | `#ff9fb4` |
| Cannot check | `#ffd59a` |
| Waiting | White at 48% |

Pair status colors with icons and words. The spring curve is `cubic-bezier(.2,.9,.25,1.15)`. The easing curve is `cubic-bezier(.2,.8,.2,1)`. The generated theatre backdrop is served from `public/backdrop.webp` through `--backdrop-image`. The full-quality editable image is `public/backdrop-source.png`.
