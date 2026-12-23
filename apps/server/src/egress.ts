import { randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { isIP } from "node:net";
import { guardedLookup } from "./connections";
import { isPrivateAddress } from "./security";

/*
 * A proxy on loopback for programs Cortex runs (yt-dlp, and ffmpeg through
 * it). Their own requests never pass through ctx.outbound, and a site can
 * hand them any media address (a Bluesky author picks the host their videos
 * come from), so everything they fetch goes through here instead: public
 * addresses on ports 80 and 443 only, resolved with the same guarded lookup,
 * for everyone (no person needs yt-dlp to reach the LAN). A random password
 * keeps other local processes from using it.
 */

const PORTS = new Set([80, 443]);
let started: Promise<string> | null = null;

/** Resolves a host to one public address, or throws. */
function publicAddress(host: string): Promise<string> {
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare)) return isPrivateAddress(bare) ? Promise.reject(new Error("private address")) : Promise.resolve(bare);
  return new Promise((resolve, reject) =>
    guardedLookup(bare, {}, (err, address) => (err ? reject(err) : resolve(String(address)))),
  );
}

const refuse = (socket: net.Socket, why = "403 Forbidden") => {
  socket.end(`HTTP/1.1 ${why}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
};

/** The proxy's URL (with its password), starting it on first use. */
export function publicProxyUrl(): Promise<string> {
  started ??= new Promise((resolve, reject) => {
    const secret = randomBytes(18).toString("hex");
    const expected = `Basic ${Buffer.from(`cortex:${secret}`).toString("base64")}`;
    const authed = (h: http.IncomingHttpHeaders) => h["proxy-authorization"] === expected;

    const server = http.createServer(async (req, res) => {
      // Plain http requests come with an absolute URL.
      let target: URL;
      try {
        target = new URL(req.url ?? "");
      } catch {
        res.writeHead(400).end();
        return;
      }
      const port = Number(target.port || 80);
      if (!authed(req.headers) || target.protocol !== "http:" || !PORTS.has(port)) {
        res.writeHead(403).end();
        return;
      }
      let address: string;
      try {
        address = await publicAddress(target.hostname);
      } catch {
        res.writeHead(403).end();
        return;
      }
      const headers = { ...req.headers };
      delete headers["proxy-authorization"];
      delete headers["proxy-connection"];
      const up = http.request(
        { host: address, port, method: req.method, path: `${target.pathname}${target.search}`, headers: { ...headers, host: target.host }, agent: false, timeout: 30_000 },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      up.on("timeout", () => up.destroy());
      up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
      req.pipe(up);
    });

    // https: a tunnel to a public address only.
    server.on("connect", async (req, socket: net.Socket, head) => {
      socket.on("error", () => socket.destroy());
      const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? "");
      if (!authed(req.headers) || !m || !PORTS.has(Number(m[2]))) return refuse(socket);
      let address: string;
      try {
        address = await publicAddress(m[1]);
      } catch {
        return refuse(socket);
      }
      const up = net.connect({ host: address, port: Number(m[2]), timeout: 30_000 }, () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(socket);
        socket.pipe(up);
      });
      up.on("timeout", () => up.destroy());
      up.on("error", () => (socket.writable ? refuse(socket, "502 Bad Gateway") : socket.destroy()));
      socket.on("close", () => up.destroy());
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.unref();
      resolve(`http://cortex:${secret}@127.0.0.1:${port}`);
    });
  });
  return started;
}
