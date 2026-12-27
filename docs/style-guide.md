# Film Hub UI style guide

Film Hub uses the existing theme tokens and shared primitives in
[ui.tsx](../frontend/components/ui.tsx), not a separate component library.
Use these patterns for new general-purpose interfaces; specialized film,
scouting and drawing controls intentionally retain their own interaction and layout.

## Page format

| Surface | Layout rule |
| --- | --- |
| App shell | Keep the mark and account controls on one line. In signed-in views show language, a light/dark toggle, then the avatar. Shorten the team name before moving controls off screen. Let full names wrap in the content area. |
| Signed-out access | Use the Playbook layout for sign-in, invitations and password recovery. Keep the form in one column, up to 360px wide. On phones the route diagram becomes a short banner above the form. It is decorative, not a clickable video. Keep the form and appearance controls reachable on short screens. |
| Account and team forms | Keep one readable form column: use the existing 460px account card or 440px management form. Align mode selectors with the form. Give labels 4px of space before controls and separate neighbouring actions by at least 8px. |
| Session and library views | Center the library and cap its width on wide displays. Align the header, tabs, filter bar, viewer and lists to the same content edges. Keep the existing phone gutters. Do not apply the library width cap to the in-session player or fullscreen. |
| Reports and registers | Align headings and summary controls above the data. A wide spreadsheet, clip list or admin table scrolls inside its own container, not the page. Keep labels and counts readable rather than shrinking the whole table. |
| Film review | Treat the video and the attached logger as a pair on desktop; read-only details start at the top. The detached entry board has no video beside it, so it grows with its own fields. On narrow screens keep the player above the session tabs, start with the playlist and put the tabbed logger under **Play data**. Keep advanced filters collapsed until requested. |
| Video annotations | Keep text and author names white on a dark translucent card in every theme, while typing and during playback. Pen colors apply to drawing strokes only. |
| Dialogs and feedback | Keep the title, close action and footer inside the viewport. Let content scroll when height is limited. Empty and unavailable states use the theme's text and muted colors, not colors intended for video overlays. |

For a layout check, open both the library and a direct session link with fixture
data. Check a narrow phone (320px), tablet and desktop in light and dark
appearance. Try a long team name, clip title or email, the German labels, a
player account and a coach account. Verify that controls remain reachable,
tables can scroll independently, and long text never pushes a neighbouring
action off screen. The [screen inventory](./ui-audit.md#screen-layout-review)
lists the views to visit.

## Confirming actions

Use the [shared confirmation dialog](../frontend/components/confirmation.tsx)
for in-app decisions. Name the action, its target and any irreversible effects.
Use a specific verb instead of **OK**, put keyboard focus on **Cancel** first,
and restore focus on dismissal. Escape, cancellation or leaving the relevant
account or screen must never approve a pending action. Keep the browser's
own unsaved-work warning for closing or reloading a tab.

## Waiting, empty and unavailable

- Use [LoadingState](../frontend/components/content-state.tsx) only while
  waiting for the first usable data. Announce what’s loading, hide the
  decorative rows from assistive technology and respect reduced motion.
  Keep usable results in place during a refresh.
- Use [EmptyState](../frontend/components/content-state.tsx) after a successful
  response. If filters hide all records, keep the criteria visible and offer
  one **Clear filters** action. If there are no records yet, show a next step
  the current role can take. Clips are added from a session, not Manage videos.
- A failed request is not an empty result. Explain the problem and offer a
  retry without discarding existing user input.

## Stable controls when state changes

For new features **and revisions**, a count, status icon, selection marker
or sort arrow must not resize a control or move its neighbours. Reserve room
using a fixed slot or anchor a badge without changing the layout. Keep the
label, icon and focus ring clear. Use tabular digits for counts, allow for
multiple digits and expose the exact value to assistive technology even if
the visual count is abbreviated. A result count also needs a stable width
when it changes between singular and plural.

In the session editor, changing the kind must not resize or recenter the
dialog. Reserve the same space for matchup and named-session fields. Keep
the common fields aligned and the actions reachable. On short viewports,
scroll the content inside the dialog rather than moving its outer edges.

Compare the position, width and height of the control and adjacent fields
before activation, at one and multiple digits, and after clearing. Check
English and German at phone, tablet, desktop and ultrawide widths. Opening a
panel or showing active chips may add a row; the controls above it must stay
put. Verify that focus outlines and touch targets still fit.

## Text or symbol?

- Use an icon alone for a familiar action whose target is clear: close in a dialog header, copy immediately beside a link, or refresh in a console toolbar. Use [IconButton](../frontend/components/ui.tsx) with a translated name and tooltip. The [action artwork](../frontend/components/action-icon.tsx) inherits the control's color and stays hidden from assistive technology; the button, not the drawing, handles focus and clicks.
- Keep a visible verb or destination when the symbol could have several meanings. A download arrow beside **Export CSV** tells a coach what file to expect; a back arrow beside **Back to Film Hub** identifies the destination. Use a visible label when there is room for **Manage videos** or **Add clips**. Use **＋** for **New session** in the Sessions toolbar and include the label in the empty library.
- Do not turn domain vocabulary into pictograms. Unit, down, field group, report breakdown, role and permission choices need readable words. Keep destructive decisions such as deleting a clip, removing a user or cancelling an invitation explicit. Video transport and frame annotation tools use their own controls, sized for the player.
- Keep related actions with their objects. Group saved-view tools with their selector or name, workbook retry with save status, and copy with the issued link. Don't separate a field from its icon when the row wraps. Use theme surfaces and borders for registers and themed status/error treatments in both appearances.

## Color, sizing and accessibility

- Keep mode and color scheme independent. Use one thumbnail per scheme in
  Preferences, showing the same miniature film room split between light and
  dark. Use the actual palette tokens; the preview should not change when
  the surrounding page switches mode. Reserve space for the check mark so
  selection never moves the label or adjacent cards.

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
  selection contracts. Keep SessionDialog specific to creating and editing a
  session; use the shared confirmation dialog for simple decisions.
- Loading, empty, retry and disabled states must match the feature's actual
  asynchronous behavior. A reusable visual placeholder must not imply data has
  loaded or replace a meaningful status announcement.

## New screen skeleton

See [ui-example.tsx](../frontend/examples/ui-example.tsx) for a typed, copy-ready
form composed from these primitives. It is not a production route. Translate
the illustrative labels when adapting it. See the [UI audit](./ui-audit.md)
for existing exceptions and future candidates.
