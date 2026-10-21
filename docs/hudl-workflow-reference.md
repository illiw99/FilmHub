# Hudl workflow reference

Reviewed public Hudl documentation on 2026-10-21. This documents observable product
workflows, not Hudl's private database, source code or hosting infrastructure.
Some support article bodies are available through indexed text but their live
Salesforce pages return a loading/CSS error. Features vary by sport and edition.

## Documented patterns

- Library selection opens a review workspace; list, grid, timeline, reports,
  saved clips and comments are views around the same selected video context.
  [Navigate Your Library](https://support.hudl.com/s/article/flexible-layout-new-hudl-fb?language=en_US).
- The American football playlist flow starts with selecting a game, then one or
  more clips in its grid and adding them to a playlist. Playlists are curated
  collections rather than new copies of a game.
  [Football playlists](https://support.hudl.com/s/article/create-playlists-american-football?language=en_US).
- Classic football supports ordering clips and matching camera angles, including
  split/combine operations. These are Classic-specific references, not proof
  of identical controls in current Hudl.
  [Reorder clips](https://support.hudl.com/s/article/reorder-clips-hudl-classic?language=en_US),
  [Intercut angles](https://support.hudl.com/s/article/intercut-multiple-angles-hudl-classic?language=en_US).
- New Hudl's published football guide describes watch, breakdown and analyze
  layouts, configurable data columns and filters for creating playlists.
  [Football tips](https://static.hudl.com/craft/New-Hudl-Football-23-PreSeason-4-Tips-Sheet.pdf).

## Implications for our design (proposed, not all implemented)

Make the game and its ordered plays the central review context. A play should
ultimately be independent of storage: it may reference a whole uploaded file or a
range in a longer recording. The reviewer should see one consistent play list,
regardless of how footage arrived. Keep source media separate from that list.

The current implementation supplies game grouping, uploaded-play navigation,
source preservation, processing state and a separate timestamped clip navigator.
Its two navigation layers are a stepping stone; they are not yet a unified play
model. Upload time is the current ordering rule, not an editable play number.

Prioritize these additions over cosmetic imitation:

1. Batch-upload existing play files into a game with an explicit reviewable order.
2. A unified game play list for uploaded files and ranges, with previous/next,
   replay, keyboard controls and optional continuous progression.
3. Editable play order and a compact breakdown table (play number, offense/defense,
   down, distance, result, tags), with suitable flag-football fields.
4. Search/filter and saved playlists referencing plays across games.
5. Multiple angles, drawings, comments and role-based team sharing as later stages.

For self-hosting, retain our own PostgreSQL metadata, media volume, durable worker,
and existing Nginx integration. These are our implementation choices; this review
makes no claim that they match Hudl's internal architecture.
