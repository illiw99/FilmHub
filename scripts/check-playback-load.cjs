const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");
const { API_PUBLIC_URL: api, STUDIO_SAMPLE, STUDIO_PASSWORD } = process.env;
assert.equal(new URL(api).hostname, "127.0.0.1");
const sample = fs.readFileSync(STUDIO_SAMPLE);
const headers = { Origin: api };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function exercise(browser) {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    isMobile: true,
  });
  const client = page.request;
  await client.post(api + "/auth/login", {
    headers,
    data: { email: "coach@example.com", password: STUDIO_PASSWORD },
    failOnStatusCode: true,
  });
  const game = await (
    await client.post(api + "/api/games", {
      headers,
      data: {
        title: "Playback trials",
        session_type: "training",
        season: "2026",
      },
      failOnStatusCode: true,
    })
  ).json();
  await page.goto(api + "/health/ready");
  await page.setContent("<main></main>");
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });
  const measure = async (path) => {
    return page.evaluate(async (src) => {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      document.body.append(v);
      function show() {
        const began = performance.now();
        return new Promise((resolve, reject) => {
          const failed = () =>
            reject(
              Error(
                "No frame in time " +
                  v.error?.message +
                  " " +
                  v.canPlayType('video/mp4;codecs="avc1.42E01E"'),
              ),
            );
          const timer = setTimeout(failed, 15000);
          v.onerror = failed;
          v.requestVideoFrameCallback(() => {
            clearTimeout(timer);
            resolve(Math.round(performance.now() - began));
          });
        });
      }
      try {
        const ready = show();
        v.src = src;
        const startup_ms = await ready;
        v.pause();
        const sought = show();
        v.currentTime = 8.5;
        const seek_ms = await sought;
        if (Math.abs(v.currentTime - 8.5) > 0.1) throw Error("Seek failed");
        return { startup_ms, seek_ms };
      } finally {
        v.removeAttribute("src");
        v.load();
        v.remove();
      }
    }, api + path);
  };
  const upload = async (number) => {
    const start = Date.now();
    const film = await (
      await client.post(api + "/api/films", {
        headers,
        multipart: {
          title: "Play " + number,
          game_id: game.id,
          video: {
            name: number + ".mp4",
            mimeType: "video/mp4",
            buffer: sample,
          },
        },
        failOnStatusCode: true,
      })
    ).json();
    return { id: film.id, upload_ms: Date.now() - start, queued: Date.now() };
  };
  const trial = async (rows, probe) => {
    const began = Date.now();
    for (;;) {
      const list = await (
        await client.get(api + "/api/films", { failOnStatusCode: true })
      ).json();
      for (const row of rows) {
        const film = list.find((f) => f.id === row.id);
        assert.ok(
          film && film.status !== "failed",
          JSON.stringify([film?.status, film?.processing_error]),
        );
        const elapsed = Date.now() - row.queued;
        if (film.status === "processing" && row.queue_ms == null)
          row.queue_ms = elapsed;
        if (film.preview_status === "ready" && row.preview_ms == null) {
          row.preview_ms = elapsed;
          probe?.(row);
        }
        if (film.status === "ready" && row.ready_ms == null) {
          row.ready_ms = elapsed;
          row.processing_ms = elapsed - (row.queue_ms ?? 0);
        }
      }
      if (rows.every((row) => row.ready_ms != null)) break;
      assert.ok(Date.now() - began < 150000, "Timed out waiting for playback");
      await delay(100);
    }
  };
  if (
    !(await page.evaluate(() =>
      document
        .createElement("video")
        .canPlayType('video/mp4;codecs="avc1.42E01E"'),
    ))
  )
    throw Error("Set STUDIO_CHROME to an H.264-capable browser");
  const base = await upload(0);
  await trial([base]);
  const media = "/api/films/" + base.id + "/video";
  const idle = [];
  for (let i = 0; i < 3; i++) idle.push(await measure(media));
  const rows = [];
  let running = true,
    preview;
  const loaded = [];
  const testing = (async () => {
    while (running && loaded.length < 40) {
      loaded.push(await measure(media));
      await delay(200);
    }
  })();
  try {
    for (let i = 1; i <= 5; i++) rows.push(await upload(i));
    await trial(rows, (row) => {
      if (!preview)
        preview = measure("/api/films/" + row.id + "/preview").catch((e) => ({
          error: e.message,
        }));
    });
  } finally {
    running = false;
    await testing;
  }
  assert.ok(loaded.length >= 3);
  assert.ok(preview, "The batch never produced a mobile preview");
  assert.ok(
    rows.every((r) => r.preview_ms != null && r.preview_ms <= r.ready_ms),
  );
  assert.ok(!(await preview).error, (await preview).error);
  const describe = (rows) => {
    const stats = (key) => {
      const values = rows.map((row) => row[key]).sort((a, b) => a - b);
      return {
        median: values[Math.floor(values.length / 2)],
        max: values.at(-1),
      };
    };
    return {
      samples: rows.length,
      startup_ms: stats("startup_ms"),
      seek_ms: stats("seek_ms"),
    };
  };
  console.log(
    JSON.stringify(
      {
        bytes: sample.byteLength,
        idle: describe(idle),
        loaded: describe(loaded),
        preview: await preview,
        batch: rows.map(({ id, queued, ...r }) => r),
      },
      null,
      2,
    ),
  );
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.STUDIO_CHROME,
  });
  try {
    await exercise(browser);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
