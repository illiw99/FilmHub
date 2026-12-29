# Film room acceptance checks

Use disposable accounts and clips. Keep team footage, passwords, session cookies and pCloud share codes out of test reports.

## From a missed pass to a team meeting

Use a disposable coach with access to two teams, a player without statistics
editing rights, and an account belonging only to the other team. Use separate
browser contexts for each account and four distinct short moving clips.

1. Sign in as the coach, switch teams and create two matches with the same
   teams on different dates. Search by date and check the destination in
   **Manage videos**. Open the later match and add the four files in order.
2. Interrupt the transfer after the server saves clip 2 but before the
   browser receives its response. Refresh in the same tab, select the
   original batch and resume. Expect two new uploads and one already saved.
   Play the first ready video while the remaining clips queue. After a reload
   verify four clips in order, all in the later match.
3. Set all four units to Offense. Enter **Incomplete**, **Catch**, leave the
   third result blank and enter **Catch FD**. Expect 2/3 (67%) in **Stats**.
   Interrupt the save for **Inc** on play 3. Check that the draft survives,
   retry and confirm 2/4 (50%) after a refresh.
4. Open **Pass completions**, compare with the earlier game and export CSV.
   Confirm the two dated columns and that the empty game adds no attempts.
   Test both the incomplete count in this report and **Incomplete passes**
   in the offensive summary. Both should show only plays 1 and 3. Check Replay,
   Previous, Next and natural advancement through the end of play 3.
   Back should restore the report and comparison. Forward should return to
   the two-play selection. **Clear filters** should leave play 3 selected.
5. On play 3, add a text annotation at a recognizable frame, mark it for
   review and post a coaching question. Move it to the other game, confirm
   the result, star, drawing and discussion moved with it, then return it
   to its original game and restore the order.
6. On a phone, sign in as the player. Filter by **For review**, play through
   the marker, read **Discussion** and check read-only **Breakdown**. Reopen
   the session and confirm that replay left the counts unchanged. Check that
   uploads, drawing edits, clip deletion and team administration are unavailable.
7. With the other team's account, open the same link. Expect an unavailable
   session and no video. The protected video, drawings and comments should
   all return HTTP 404.

## Enter a play while watching film

- [ ] Open a game and type a formation on the first clip. Immediately select the second clip. Reopen the first after the save finishes and check the value after a reload.
- [ ] Clear the formation, wait for the save, and reload. The field should be empty. Type another value and discard it before it saves. Verify the stored value stays empty.
- [ ] Interrupt a save. The editor should keep the typed value and show a recoverable error. Restore connectivity, retry and confirm the database and Stats agree.
- [ ] Repeat in Breakdown with two different rows. Check that editing one row leaves the other row’s inputs available.
- [ ] Open the optional stats window on a second monitor. Select clips in the player and enter their fields in the window. Verify each value belongs to the correct clip. Close the window and continue in the original tab. Open a separate game in another tab to check that it stays independent.
- [ ] At phone width, check the video, editor and feedback for horizontal overflow. Check field labels and keyboard focus at desktop width.

## iPhone fullscreen, rotation and seeking

By default, fullscreen keeps Film Hub’s timeline, clip controls and drawings in both orientations. Film Hub asks the browser to show the entire player fullscreen. If that is unavailable, the player fits the visible page and Safari may keep its bars. To keep Film Hub controls without those bars, open the site as a [Home Screen web app](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios). This does not enable offline playback.

For the iPhone’s own timeline instead, choose **My profile → Preferences → Portrait fullscreen on this iPhone → iPhone · no address bar**. This option applies when entering fullscreen in portrait in a browser tab and the browser cannot fullscreen the entire player. To undo a previous choice, select **Film Hub · in browser**.

The reported symptom affects every uploaded video tried on an iPhone Air. Dragging the native fullscreen timeline lets the picture advance briefly and then freeze while the playback bar continues. Record the browser and iOS version when reproducing it.

- [ ] On the main **Clips** tab and in **Sessions → Clips**, check the portrait timeline and transport alignment. With the default preference, enter fullscreen once while paused and once while playing. Verify Film Hub’s controls remain available, the clip position is preserved, and rotating does not restart playback.
- [ ] With a converted clip showing continuous motion, seek forward and backward several times. Release the scrubber and watch for at least ten seconds each time. Check that the **picture**, not just the timer, continues changing.
- [ ] Compare entering in portrait then rotating with entering directly in landscape. The picture and controls should fit the visible area and playback should continue. Repeat from the Home Screen web app.
- [ ] Rotate between portrait and landscape, try Next play and Previous play, then exit. Check that the clip stays selected and the original page scroll position returns.
- [ ] Repeat with a drawing marker. Exit fullscreen and confirm that inline playback, drawings and replay still work.
- [ ] Record whether the picture, audio and clock each advance, and whether the same clip plays inline. A moving clock alone cannot demonstrate successful video decoding.
- [ ] Opt into **iPhone · no address bar** and repeat the portrait seeks where the native player is available. Dismiss it and check that Film Hub’s timeline matches the video time. Restore **Film Hub · in browser**.

## Compression and originals

The worker creates a playback MP4 with H.264 video at CRF 23, a frame no larger than 1920 × 1080, and AAC audio at 128 kb/s when audio is present. It places MP4 playback metadata at the front for streaming. File size depends on the source. Normal playback serves the converted copy when processing finishes.

Keep the original in the media volume so the team can recover from conversion failures and re-encode later. Back up the media volume and database together. Permanent play deletion removes the original and derived video.

## Queue local and shared videos

- [ ] At phone and desktop widths, add several local clips with similar long names. Check the file endings, sizes, order and status. Toggle **Wrap file names** to read the full names, reorder the clips and remove one.
- [ ] Repeat with a shared folder. Confirm the resolved link is hidden, **Use another link** returns to a blank field, and the folder headers and count match the visible list. In English and German at 320px and desktop widths, clear and restore the selection. The count, selection toggle, wrap control and **Add to queue** should stay on one line. Queue the selection. Check that failed rows show a readable message and a retry action.

## Import videos from shared pCloud links

- [ ] In a disposable session, open a file, flat folder and nested folder. Verify public links need no password; for a protected share, try a wrong password and then the correct one.
- [ ] Select one subfolder. Only its videos and those of its descendants should be queued. Check top-level-only selection separately. No download starts before explicit import.
- [ ] Reorder, start, stop after the current file, resume and retry failures. Check each resulting clip belongs to the intended session and plays after conversion.
- [ ] Verify expired links, empty folders and unsupported files give useful feedback. Do not retain credentials or signed download URLs in reports.

[pCloud link metadata](https://docs.pcloud.com/methods/public_links/showpublink.html) and [temporary download links](https://docs.pcloud.com/methods/public_links/getpublinkdownload.html) are resolved separately. There is no account-wide sync.

## Account inactivity

The selected behavior keeps a session across a browser restart within its idle window and requires sign-in after inactivity. The intended default idle window is 30 minutes. The absolute account-session lifetime still applies.

- [ ] Sign in, close the browser, and reopen it inside the idle window. The same account should open.
- [ ] Leave the application idle past the deadline and try a protected request. The server should require sign-in, even if a background tab kept polling.
- [ ] Use a second tab before the deadline. Check that activity and expiry are consistent across both tabs.
- [ ] Confirm that logging out immediately ends the session and that development and proxy authentication retain their own behavior.

## Verification record

The December 3 candidate passed 127 backend tests, frontend typechecking, the production build and 42 Chromium tests. Browser regressions covered popup refresh, autosave after navigation, clearing a field, failed-save retry and a late response from an earlier edit to the same clip. The independent reviewer found that last race. The coordinator ran its regression on the corrected build after the reviewer reached its usage limit.

With disposable footage, the player returned HTTP 206 for a byte-range request. Decoded pixels changed and the clock advanced after seeks to 14, 3 and 17 seconds. The real API also persisted a formation when the coach immediately selected another play. The initial provider-response tests used fixtures for the US and EU regions.

Session tests covered a persisted cookie across restart, foreground renewal, strict idle expiry and migration of legacy sessions. Migration 0015 requires existing account users to sign in again when applied. Deployment and live migration are pending.

On December 26, a password-protected pCloud folder listed 81 videos. Two sample clips were imported into a disposable session, converted, streamed with HTTP 206 and decoded. No subfolders were present. In a separate browser test using a simulated nested share and the real Film Hub API, the all-folders, top-level, parent and child selections showed 6, 1, 4 and 2 clips respectively. Only the two selected child clips were imported and converted. This was not a live 81-clip batch or a live nested share.

Chromium and WebKit checks with moving video found the same player and control bounds after rotating and after entering in landscape. Tests also covered delayed viewport changes, zoom, clip navigation and exit. Emulation cannot verify automatic Safari toolbar collapse. The physical iPhone test remains open.
