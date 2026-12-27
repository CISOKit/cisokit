import express from "express";
import { request } from "node:http";
import { publicPaths, crawlIndex } from "./public-paths.mjs";
import { readFileSync } from "node:fs";
const guides = JSON.parse(readFileSync("docs/manifest.json", "utf8"));
const paths = publicPaths(guides, process.env);
const html = readFileSync("dist/index.html", "utf8").replace(/<!--crawl-->[\s\S]*?<!--\/crawl-->/, crawlIndex(paths));
const page = html.replace(crawlIndex(paths), "");
const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  if (!/^\/(api|scim|sso)(\/|$)/.test(req.url)) return next();
  // Only the private AWS web task behind the append-mode ALB trusts its last hop.
  const source = (process.env.TRUST_PROXY === "true" || process.env.TRUST_ALB === "true")
    ? req.headers["x-forwarded-for"]?.split(",").at(-1).trim() || "unknown"
    : req.socket.remoteAddress;
  const upstream = request(
    {
      hostname: process.env.API_HOST || "api",
      port: 3000,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, "x-forwarded-for": source },
    },
    (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    },
  );
  upstream.on("error", () => res.sendStatus(502));
  req.pipe(upstream);
});
app.get("/routes.json", (_req, res) => res.json(paths));
app.get("/sitemap.xml", (_req, res) => {
  const origin = new URL(process.env.PUBLIC_ORIGIN || "http://127.0.0.1:8080").origin;
  res.type("xml").send('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+paths.map(path=>"<url><loc>"+origin+path+"</loc></url>").join("")+"</urlset>");
});
for (const folder of ["assets","fonts","docs"])
  app.use("/"+folder, express.static("dist/"+folder, { index:false, redirect:false }));
app.get("/{*path}", (req, res) => res.send(["/","/index.html"].includes(req.path) ? html : page));
app.listen(8080);
