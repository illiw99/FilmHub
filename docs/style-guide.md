# Film Hub UI building blocks

Film Hub uses the existing theme tokens and shared primitives in
[ui.tsx](../frontend/app/_shared/ui/ui.tsx), not a separate component library.
Use these patterns for new general-purpose interfaces; specialized film,
scouting and drawing controls intentionally retain their own interaction and layout.

## Color, sizing and accessibility

- Use theme semantic tokens (background, surface, raised, input, text, muted,
  border, accent, selected, focus, danger and primary). Their definitions and
  palettes live in [globals.css](../frontend/app/globals.css); do not copy light-mode colors.
- Shared sizing tokens in globals.css define spaces 4/8/12/16px, control and panel radii, a 40px icon target and a 220px preferred field minimum. Standard new form grids use a 12px gap and a 220px preferred minimum column.
  Fields have a 4px label/control gap; action groups have an 8px gap. Opt into
  these primitives rather than changing the approved play logger geometry.
- Typography follows the existing application font, inherited by inputs and buttons. Use existing heading levels appropriate to the page and avoid hardcoded font families.
- Use real labels and controls; icons need an accessible name, a visible focus
  indicator and a touch target. Do not rely on color alone for selected/error
  states. Translate visible labels and accessible names using useLocale.
- Use role="status" for updates and role="alert" for errors; do not nest forms.
  Use type="button" for non-submit buttons within a form.
- Test light and dark themes, keyboard use, at least 320px and desktop widths.
  Existing direct browser-to-API and upload behavior must remain unchanged.

## Components

- Button requires variant="primary" or variant="secondary" and forwards native
  props. It uses existing classes, including context-specific sizing. Like a
  native button it submits when no type is supplied inside a form; specify
  type="button" for other actions. Don't use it for segmented controls or tabs.
- IconButton requires label; it defaults to type="button", uses a 40px target
  and sets the accessible name and tooltip. Existing specialized compact video
  controls remain purpose-built.
- Field, FormGrid, Actions, Panel and Feedback are opt-in layout and semantic
  primitives (demonstrated in the scaffold; intentionally opt-in while existing feature layouts retain their approved spacing). Pass normal DOM props where supported. Field associates its label
  with the supplied control id. Feedback selects the appropriate live-region
  role. Don't wrap an already-labelled control in a second label.
- Reuse SegmentedChoice and SearchableChoice for their existing keyboard and
  selection contracts. Reuse SessionDialog only for its session workflow; avoid
  a generic dialog until focus and escape behavior are shared.
- Loading, empty, retry and disabled states must match the feature's actual
  asynchronous behavior. A reusable visual placeholder must not imply data has
  loaded or replace a meaningful status announcement.

## New screen skeleton

See [ui-example.tsx](../frontend/examples/ui-example.tsx) for a typed, copy-ready
form composed from these primitives. It is not a production route. Translate
the illustrative labels when adapting it. See the [UI audit](./ui-audit.md)
for existing exceptions and future candidates.
