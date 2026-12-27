import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const pins = (path: string) => [...read(path).matchAll(/^(\w+)=(.*)$/gm)].map(([, key, value]) => [key, value]);

/** What this release ships and at which version, from the files that pin it.
 * The licenses page is built with it (`SHIPPED`), so it can't fall behind: it
 * said TypeScript 5 and rPGP 0.20 long after both had moved on. */
export function shipped() {
  const versions: Record<string, string> = {};

  const { dependencies, devDependencies } = JSON.parse(read("package.json"));
  const { packages } = JSON.parse(read("package-lock.json"));
  for (const name of Object.keys({ ...dependencies, ...devDependencies })) {
    versions[`npm:${name}`] = packages[`node_modules/${name}`].version;
  }

  const crates = read("src-tauri/Cargo.lock").split("[[package]]")
    .map(text => ({ name: text.match(/^name = "(.+)"/m)?.[1], version: text.match(/^version = "(.+)"/m)?.[1], text }));
  const prism = crates.find(crate => crate.name === "prism")!;
  // One that's in the tree at several versions says which.
  for (const [, name, version] of prism.text.matchAll(/^ "([^" ]+)(?: ([^" ]+))?/gm)) {
    versions[`cargo:${name}`] = version ?? crates.find(crate => crate.name === name)!.version!;
  }

  const sidecars = Object.fromEntries(pins("scripts/sidecars.lock"));
  for (const name of ["YTDLP", "DENO", "LIBMPV_WRAPPER"]) versions[`pin:${name}`] = sidecars[`${name}_VERSION`].replace(/^v/, "");
  versions["pin:MPV_WINBUILD"] = sidecars.MPV_WINBUILD_TAG;
  versions["pin:BTBN_FFMPEG"] = sidecars.BTBN_FFMPEG_WIN64.match(/-n(.+?)-win/)![1];
  for (const [key, url] of pins("scripts/toolchain.lock")) {
    if (key.endsWith("_URL")) versions[`pin:${key.slice(0, -4)}`] = url.match(/\d+(\.\d+)+/g)!.at(-1)!;
  }

  return { versions, mediaSources: sidecars.MEDIA_MACOS_ARM64_SOURCES_URL };
}
