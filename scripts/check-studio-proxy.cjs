// Test only. Mimic the HTTPS origin and /backend/ route from the
// accounts deployment using an ephemeral loopback certificate.
const https = require("node:https");
const http = require("node:http");
const fs = require("node:fs");
const [key, cert, port, api, web] = process.argv.slice(2);
const host = "127.0.0.1";
https
  .createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    (req, res) => {
      const backend = req.url.startsWith("/backend/");
      const upstream = http.request(
        {
          host,
          port: backend ? api : web,
          path: backend ? req.url.slice("/backend".length) : req.url,
          method: req.method,
          headers: {
            ...req.headers,
            "x-forwarded-proto": "https",
            "x-forwarded-for": host,
          },
        },
        (reply) => {
          res.writeHead(reply.statusCode, reply.headers);
          reply.pipe(res);
        },
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on("close", () => upstream.destroy());
      req.pipe(upstream);
    },
  )
  .listen(Number(port), host);
