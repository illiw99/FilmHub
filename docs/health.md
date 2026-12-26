# Operations and failure alerts

Sign in as an **application maintainer** and open **Platform administration →
Operations** (`/profile/admin?section=diagnostics`). This is platform-wide,
including clubs you do not coach. It does not grant access to footage. The
summary refreshes every 30 seconds while visible. Use **Refresh** to request a
new snapshot and update an open storage breakdown. During a network error, the
last successful reading remains visible with its time and a retry action.

## Reading the panel

- **Media storage** is the filesystem containing `MEDIA_ROOT`, not a team quota.
  Used space includes other files on that filesystem. Free space excludes
  filesystem reservations, so free + used can be less than capacity. An alert
  means free space is at or below 10%, below the configured maximum upload
  size, or cannot be measured. Allow extra room for temporary and playback
  files. Check the volume mount and capacity before accepting more footage.
- **Storage by club and team** is loaded on demand. These are logical sizes:
  recorded upload bytes plus the file sizes of ready playback copies, in
  binary units (1 GiB = 1,024 MiB). Each team counts its linked copies in full;
  the underlying disk can share those bytes. Retained team Trash is marked
  and included. Unpublished conversions and unrelated files are not included.
  An asterisk marks a partial sum if a playback file is missing, unsafe to
  measure or not reached within the five-second filesystem budget. Refresh
  after conversions finish; inspect the media mount if the warning persists.
- **Video processing** counts queued, processing, deleting and failed films
  on active teams. Expand failures for up to 100 film IDs, newest uploads
  first. A team coach can check the source format and retry processing in
  **Manage videos**. The worker updates its shared singleton lock timestamp
  about every 15 seconds, including during conversions with no progress
  percentages. Missing or older-than-90-second heartbeats require attention
  even with an empty queue. Check that the worker is running the same release
  as the API and both see the same media volume.
- **Data protection** shows the last observed backup and restore-test results
  in browser-local time. A successful backup older than 48 hours or restore
  test older than 40 days is overdue. Inspect the job logs and scheduler.
  This panel never starts a backup or restore. Missing results are shown as
  not configured; no notification is sent just because a first result is absent.

The optional status file is `MEDIA_ROOT/.backup-status.json`. Its producer
should atomically replace a regular JSON file of at most 4 KiB, preserving
the last result for the other job. Each key is optional; include at least
one. Use a UTC ISO timestamp and a nonnegative integer duration in seconds.
Do not include credentials, logs, remote locations or media information.

```json
{
  "backup": {"success": true, "at": "2026-03-15T02:00:00Z", "duration_seconds": 87},
  "verify": {"success": false, "at": "2026-03-01T04:00:00Z", "duration_seconds": 196}
}
```

## Optional SMTP notifications

Notifications are **off by default**. In the registry deployment, set
`HEALTH_ALERT_EMAIL` to one trusted operations mailbox and configure
`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` and any required SMTP credentials in
the private service environment. Keep `SMTP_STARTTLS=true` for verified TLS.
Other deployment methods must pass these variables to the API service.
Apply settings through the normal service update process. Clear
`HEALTH_ALERT_EMAIL` to disable alerts without disabling account emails.

While enabled, an API background task checks once a minute, independently of
the browser and video worker. It combines new warnings about storage, worker
liveness, failed videos, unavailable queue data and failed, malformed or
overdue backup results. Mail includes generic checks only, not account details,
film or team names, file paths or logs. Opening Operations, refreshing it and
calling the read-only diagnostics endpoints do not send mail.

Each category is limited to one attempt per hour, including failed attempts.
Empty `.health-alert-*` timestamp files on the media volume preserve cooldowns
across restarts. On a full or read-only volume the fallback is once per hour
per API process, resetting on restart. A persistent incident may therefore
send reminders. Operations reports the API process's latest alert delivery
failure separately from invitation/reset mail; restarting clears these
delivery indicators. A configured address does not prove delivery. Use
external monitoring for host or API downtime and SMTP outages: the API
cannot report its own absence, and SMTP failure cannot be reported by email.
