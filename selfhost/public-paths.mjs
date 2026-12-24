import { sampleRoutes } from "./model.mjs";

export function publicPaths(guides, config) {
  const paths = ["/public", "/hosting"];
  if (config.PUBLIC_GUIDES !== "false") paths.push("/help", ...guides.map(g => "/help/" + g.slug));
  if (config.SAMPLE_WORKSPACE === "on") paths.push("/sample", ...Object.keys(sampleRoutes).map(s => "/sample/" + s));
  return paths;
}

export function crawlIndex(paths) {
  const links = paths.map(path => '<a href="' + path + '">' + path.slice(1).replaceAll("/", " / ").replaceAll("-", " ") + '</a>').join(" ");
  return '<nav data-crawl hidden>' + links + '</nav><noscript><p>Enable JavaScript to use CISOKit.</p>' + links + '</noscript>';
}
