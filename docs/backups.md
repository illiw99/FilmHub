# Encrypted backups and restore drills for Portainer

This is **opt-in**. Run on the Linux **Docker Standalone host**, not in the
editor, a stack container, or the Portainer console. It does not change the
stack, expose PostgreSQL, or require a source checkout on the server. No
backup exists until you configure a destination and test the jobs.

## Install on the host

1. Use the same revision as the [registry stack](portainer.md). Transfer
   `deploy/backup/filmhub.py`, `config.example`, both services and both timers
   to a private directory. Use a root shell there. Install Python 3.11+,
   Restic 0.14+, OpenSSH client, Docker CLI, systemd and a working
   `/usr/bin/mail` (e.g. bsd-mailx with a relay and a monitored root alias).
   Use rootful local Docker with ordinary local named volumes and a trusted
   administrator: access to the Docker daemon is effectively root. Never
   mount its socket into the app. No host PostgreSQL or FFmpeg is needed.
2. Identify the **actual** Portainer Compose project and backend volume.
   Do not assume a stack name, or dump the full container configuration:

   ```bash
   docker ps --filter label=com.docker.compose.service=backend \
     --format '{{.ID}} {{.Label "com.docker.compose.project"}}'
   docker inspect --format '{{range .Mounts}}{{println .Destination .Name}}{{end}}' BACKEND_ID
   ```

   Use the named volume at `/data`. The job requires exactly one running
   backend and db in that project, and checks the named mount. Schedule
   outside image updates and migrations.
3. Provision a **dedicated, off-host** Restic repository. The example uses
   the SSH alias `filmhub-vault`; configure root's SSH client for a restricted
   SFTP account with a separate key, pinned host key and `BatchMode yes`.
   Confirm the path on the remote host. Prefer independent immutable storage
   snapshots or another offline copy: a writable client can delete backups.
   Keep the repository password, recovery credentials and stack settings
   **separately** in a secure recovery vault. Losing the password loses the backup.
4. Reserve private, preferably encrypted, scratch storage mounted at
   `/var/lib/filmhub-backup`. Allow a full restored film library plus dump,
   cache and headroom, and space in Docker's volume storage for another
   uncompressed database. The job checks estimated restore size and free
   space (at least 2 GiB or 10% spare; database estimate 8× the compressed
   dump). This is not a quota. Monitor both filesystems; use a separate
   scratch disk for large libraries. If using a dedicated mount, add
   `RequiresMountsFor=/var/lib/filmhub-backup` in a unit drop-in and ensure
   the mount is defined in the host's mount configuration.
5. Install once. **Do not replace an existing password or initialize over
   an existing repository.** For an existing vault install its original
   password file instead. Never put secrets in Portainer variables, the
   repository or command arguments.

   ```bash
   set -eu
   umask 077
   install -d -m 0700 /etc/filmhub-backup /opt/filmhub-backup
   install -m 0600 filmhub.py /opt/filmhub-backup/
   install -m 0644 filmhub-*.service filmhub-*.timer /etc/systemd/system/
   test ! -e /etc/filmhub-backup/config
   install -m 0600 config.example /etc/filmhub-backup/config
   editor /etc/filmhub-backup/config
   # New repository only. Save a separate secure copy of the password.
   (set -C; openssl rand -hex 32 > /etc/filmhub-backup/password)
   systemctl daemon-reload
   systemd-run --wait --pipe -p EnvironmentFile=/etc/filmhub-backup/config /usr/bin/restic init
   ```

   Set `FILMHUB_PROJECT`, `FILMHUB_FILM_VOLUME` and `RESTIC_REPOSITORY`
   explicitly. Use an absolute remote path, not a local fallback directory.
   Leave `FILMHUB_PRUNE=0` for the first run. For host commands below define:

   ```bash
   filmhub_restic() {
     systemd-run --wait --pipe -p EnvironmentFile=/etc/filmhub-backup/config /usr/bin/restic "$@"
   }
   ```

## Prove recovery and schedule

Ensure a playable original or ready film exists. A database-only backup is
allowed, but a drill cannot pass without decoding video. Check the alert
arrives in a monitored mailbox; a local delivery alone is not enough.

```bash
systemctl start filmhub-backup-alert@test.service
systemctl start filmhub-backup@backup.service
systemctl start filmhub-backup@verify.service
filmhub_restic snapshots --tag filmhub-v1 --compact
# Replace PROJECT with the exact configured project.
filmhub_restic forget --host PROJECT --tag filmhub-v1 --group-by host \
  --keep-tag filmhub-tested --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --dry-run
# After checking the destination and preview, set FILMHUB_PRUNE=1.
editor /etc/filmhub-backup/config
systemctl enable --now filmhub-backup.timer filmhub-verify.timer
systemctl list-timers 'filmhub-*'
```

- **02:00 UTC daily:** the job exports a read-only PostgreSQL snapshot and
  uses it for both `pg_dump -Fc` and a film/row inventory. It includes the
  full database (including account and audit data), every referenced
  original and each ready `ID.playback.mp4`. Already-deleting jobs resume
  without media. In-progress uploads, temporary conversions, locks, orphan
  files and status markers are excluded. It checks sizes, file identity
  before/after, and Restic's stored file list. If deletion races a backup,
  retry after cleanup. No writers need to be stopped.
- Only a successful candidate is promoted to `filmhub-v1`, scoped by
  `--host PROJECT`. Restic encrypts and deduplicates; the last complete
  snapshot is the incremental parent. With pruning enabled, a nonempty
  backup and a passing prior drill, keep **7 daily, 4 weekly, 6 monthly**
  restore points plus the last tested snapshot. Periods may overlap.
  Never restore an incomplete `filmhub-candidate`. Investigate leftover
  candidates individually; they are not automatically expired.
- **05:00 UTC on the first of every month:** check the repository, restore
  the newest complete snapshot with `--verify`, and reject stale (>36h)
  or future-dated backups (>5 min clock skew). A disposable, networkless
  PostgreSQL container uses a new anonymous volume, no live mounts and no
  configurable database target. Compare migration revision, row counts,
  every film record in the inventory and restored file sizes. A separate
  networkless FFmpeg container decodes a frame of a sample original and
  its ready playback (or an original-only film). This checks data and a
  representative decode, not every frame or application login. The tested
  tag advances only on success. Jobs serialize and catch up after downtime.
- A failed job triggers `OnFailure` mail. Inspect
  `journalctl -u 'filmhub-backup@*' --since yesterday` and the timer list,
  fix the cause and rerun the corresponding service. The app can read
  `/data/films/.backup-status.json` (UTC completion time, duration and
  success only). If the stack/volume cannot be found, the host cannot
  update the marker. Monitor overdue runs independently, including host
  outages. After a host crash inspect private scratch, abandoned drill
  containers and repository locks before retrying; do not blindly unlock
  or delete data. Disabling the timers stops scheduling, not active jobs.

## Recover after loss

Do not depend on either live volume to extract a backup. On a clean trusted
host with the repository credentials, list `filmhub_restic snapshots --host
PROJECT --tag filmhub-v1`. Select a complete **exact snapshot ID** (prefer
`filmhub-tested` if unsure; check the date). Keep the damaged deployment
intact. Restore only into an empty private directory with enough space:

```bash
umask 077
recovery=$(mktemp -d /var/lib/filmhub-recovery.XXXXXXXX)
filmhub_restic restore SNAPSHOT_ID --verify --target "$recovery"
find "$recovery" -name manifest.json -print
```

Restic preserves absolute paths **under** that target. The manifest's
sibling `database.dump` and the directory at `$recovery` plus the manifest's
`media` value belong together. Never mix dates or restore to `/`.

1. On a separate isolated recovery host, provision a **new empty**
   PostgreSQL 17 database and fresh film volume. Keep the app and worker
   stopped. Use the original release, database name/role and protected
   stack settings. Do not mount or reset production volumes.
2. Stream that dump to the **new** database only, e.g.
   `docker exec -i NEW_DB_CONTAINER sh -ec 'exec pg_restore --exit-on-error --no-owner --no-acl -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` with
   stdin redirected from the extracted `database.dump`. Restore the matching
   media contents into the new volume's `films/` directory, preserving hard
   links and UID/GID 1000 access (e.g. `cp -a` into an empty volume).
3. Confirm migration revision, counts and file sizes against the manifest.
   Start the isolated stack without outbound mail or public access. Check
   sign-in, permissions, sessions, annotations and playback; interrupted
   processing is requeued by the worker. Measure time to recovery. Treat
   restored sessions/tokens and deleted data as sensitive; resolve any
   post-snapshot revocations/deletions before a separately approved cutover.
   Securely retire scratch copies when no longer needed.

## Developer verification

Run `python -m unittest discover -s deploy/backup -v`. Set
`FILMHUB_TEST_RESTORE=1` for the disposable, unprivileged integration test
with local PG17 tools, Restic, FFmpeg and a Docker CLI double. The GitHub
Actions registry smoke additionally runs `--browser --backup` against its
own disposable Docker stack and generated short video; it needs no vault
credentials and never uploads backup artifacts.
