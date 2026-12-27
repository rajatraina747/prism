export interface Credit {
  name: string;
  /** Some are several packages, each with a version of its own. */
  version?: string;
  license: string;
  url: string;
}

export interface CreditGroup {
  title: string;
  note?: string;
  items: readonly Credit[];
}

// Named once: each mention puts all of it in the bundle again.
export const { versions, mediaSources } = SHIPPED;

/** What Prism ships and is built with. The libraries of the Mac's media tools
 * are mostly linked into libmpv and FFmpeg, and have no file of their own. */
export const CREDITS: readonly CreditGroup[] = [
  {
    title: 'Programs that come with Prism',
    note: 'yt-dlp can be updated on its own, so yours may be newer',
    items: [
      { name: 'yt-dlp', version: versions['pin:YTDLP'], license: 'Unlicense. As built, GPL-3.0-or-later', url: 'https://github.com/yt-dlp/yt-dlp' },
      { name: 'Deno', version: versions['pin:DENO'], license: 'MIT', url: 'https://github.com/denoland/deno' },
    ],
  },
  {
    title: 'Player and media tools on a Mac',
    items: [
      { name: 'mpv', version: versions['pin:MPV'], license: 'LGPL-2.1-or-later', url: 'https://github.com/mpv-player/mpv' },
      { name: 'libmpv-wrapper', version: versions['pin:LIBMPV_WRAPPER'], license: 'LGPL-2.1', url: 'https://github.com/nini22P/libmpv-wrapper' },
      { name: 'FFmpeg', version: versions['pin:FFMPEG'], license: 'LGPL-2.1-or-later', url: 'https://ffmpeg.org' },
      { name: 'libplacebo', version: versions['pin:LIBPLACEBO'], license: 'LGPL-2.1-or-later', url: 'https://code.videolan.org/videolan/libplacebo' },
      { name: 'fast_float', version: versions['pin:FAST_FLOAT'], license: 'Apache-2.0, MIT or BSL-1.0', url: 'https://github.com/fastfloat/fast_float' },
      { name: 'libass', version: versions['pin:LIBASS'], license: 'ISC', url: 'https://github.com/libass/libass' },
      { name: 'dav1d', version: versions['pin:DAV1D'], license: 'BSD-2-Clause', url: 'https://code.videolan.org/videolan/dav1d' },
      { name: 'LAME', version: versions['pin:LAME'], license: 'LGPL-2.0-or-later', url: 'https://lame.sourceforge.io' },
      { name: 'Opus', version: versions['pin:OPUS'], license: 'BSD-3-Clause', url: 'https://opus-codec.org' },
      { name: 'zimg', version: versions['pin:ZIMG'], license: 'WTFPL', url: 'https://github.com/sekrit-twc/zimg' },
      { name: 'FreeType', version: versions['pin:FREETYPE'], license: 'FTL', url: 'https://freetype.org' },
      { name: 'HarfBuzz', version: versions['pin:HARFBUZZ'], license: 'MIT', url: 'https://github.com/harfbuzz/harfbuzz' },
      { name: 'FriBidi', version: versions['pin:FRIBIDI'], license: 'LGPL-2.1-or-later', url: 'https://github.com/fribidi/fribidi' },
      { name: 'Little CMS', version: versions['pin:LCMS2'], license: 'MIT', url: 'https://www.littlecms.com' },
      { name: 'glslang', version: versions['pin:GLSLANG'], license: 'BSD-3-Clause and Apache-2.0', url: 'https://github.com/KhronosGroup/glslang' },
      { name: 'Vulkan Loader', version: versions['pin:VULKAN_LOADER'], license: 'Apache-2.0', url: 'https://github.com/KhronosGroup/Vulkan-Loader' },
      { name: 'Vulkan Headers', version: versions['pin:VULKAN_HEADERS'], license: 'Apache-2.0', url: 'https://github.com/KhronosGroup/Vulkan-Headers' },
      { name: 'MoltenVK', version: versions['pin:MOLTENVK'], license: 'Apache-2.0', url: 'https://github.com/KhronosGroup/MoltenVK' },
    ],
  },
  {
    title: 'Player and media tools on Windows and Linux',
    note: 'Linux has only FFmpeg',
    items: [
      { name: 'mpv, built by zhongfly', version: versions['pin:MPV_WINBUILD'], license: 'LGPL-2.1-or-later. The FFmpeg in it, LGPL-3.0-or-later', url: 'https://github.com/zhongfly/mpv-winbuild' },
      { name: 'libmpv-wrapper', version: versions['pin:LIBMPV_WRAPPER'], license: 'LGPL-2.1', url: 'https://github.com/nini22P/libmpv-wrapper' },
      { name: 'FFmpeg, built by BtbN', version: versions['pin:BTBN_FFMPEG'], license: 'LGPL-3.0-or-later', url: 'https://github.com/BtbN/FFmpeg-Builds' },
    ],
  },
  {
    title: 'Desktop app',
    items: [
      { name: 'Tauri and its plugins', version: versions['cargo:tauri'], license: 'MIT or Apache-2.0', url: 'https://github.com/tauri-apps/tauri' },
      { name: 'librqbit', version: versions['cargo:librqbit'], license: 'Apache-2.0', url: 'https://github.com/ikatson/rqbit' },
      { name: 'tauri-plugin-libmpv', version: versions['cargo:tauri-plugin-libmpv'], license: 'MPL-2.0', url: 'https://github.com/nini22P/tauri-plugin-libmpv' },
      { name: 'rPGP', version: versions['cargo:pgp'], license: 'MIT or Apache-2.0', url: 'https://github.com/rpgp/rpgp' },
      { name: 'rusqlite, with SQLite', version: versions['cargo:rusqlite'], license: 'MIT. SQLite is in the public domain', url: 'https://github.com/rusqlite/rusqlite' },
      { name: 'reqwest, with rustls', version: versions['cargo:reqwest'], license: 'MIT or Apache-2.0', url: 'https://github.com/seanmonstar/reqwest' },
      { name: 'Tokio', version: versions['cargo:tokio'], license: 'MIT', url: 'https://github.com/tokio-rs/tokio' },
      { name: 'axum', version: versions['cargo:axum'], license: 'MIT', url: 'https://github.com/tokio-rs/axum' },
      { name: 'hyper-util', version: versions['cargo:hyper-util'], license: 'MIT', url: 'https://github.com/hyperium/hyper-util' },
      { name: 'Serde', version: versions['cargo:serde'], license: 'MIT or Apache-2.0', url: 'https://github.com/serde-rs/serde' },
      { name: 'feed-rs', version: versions['cargo:feed-rs'], license: 'MIT', url: 'https://github.com/feed-rs/feed-rs' },
      { name: 'zip', version: versions['cargo:zip'], license: 'MIT', url: 'https://github.com/zip-rs/zip2' },
      { name: 'trash', version: versions['cargo:trash'], license: 'MIT', url: 'https://github.com/Byron/trash-rs' },
      { name: 'RustCrypto hashes', license: 'MIT or Apache-2.0', url: 'https://github.com/RustCrypto/hashes' },
      { name: 'getrandom', version: versions['cargo:getrandom'], license: 'MIT or Apache-2.0', url: 'https://github.com/rust-random/getrandom' },
      { name: 'regex', version: versions['cargo:regex'], license: 'MIT or Apache-2.0', url: 'https://github.com/rust-lang/regex' },
      { name: 'url', version: versions['cargo:url'], license: 'MIT or Apache-2.0', url: 'https://github.com/servo/rust-url' },
      { name: 'chrono', version: versions['cargo:chrono'], license: 'MIT or Apache-2.0', url: 'https://github.com/chronotope/chrono' },
      { name: 'log', version: versions['cargo:log'], license: 'MIT or Apache-2.0', url: 'https://github.com/rust-lang/log' },
      { name: 'anyhow', version: versions['cargo:anyhow'], license: 'MIT or Apache-2.0', url: 'https://github.com/dtolnay/anyhow' },
      { name: 'dirs', version: versions['cargo:dirs'], license: 'MIT or Apache-2.0', url: 'https://github.com/dirs-dev/dirs-rs' },
      { name: 'opener', version: versions['cargo:opener'], license: 'MIT or Apache-2.0', url: 'https://github.com/Seeker14491/opener' },
      { name: 'fs2', version: versions['cargo:fs2'], license: 'MIT or Apache-2.0', url: 'https://github.com/danburkert/fs2-rs' },
      { name: 'libc', version: versions['cargo:libc'], license: 'MIT or Apache-2.0', url: 'https://github.com/rust-lang/libc' },
      { name: 'socket2', version: versions['cargo:socket2'], license: 'MIT or Apache-2.0', url: 'https://github.com/rust-lang/socket2' },
      { name: 'windows-sys', version: versions['cargo:windows-sys'], license: 'MIT or Apache-2.0', url: 'https://github.com/microsoft/windows-rs' },
      { name: 'objc2', version: versions['cargo:objc2'], license: 'MIT', url: 'https://github.com/madsmtm/objc2' },
      { name: 'Sentry SDK for Rust', version: versions['cargo:sentry'], license: 'MIT', url: 'https://github.com/getsentry/sentry-rust' },
    ],
  },
  {
    title: 'Interface',
    items: [
      { name: 'React', version: versions['npm:react'], license: 'MIT', url: 'https://github.com/facebook/react' },
      { name: 'React Router', version: versions['npm:react-router-dom'], license: 'MIT', url: 'https://github.com/remix-run/react-router' },
      { name: 'Radix UI', license: 'MIT', url: 'https://github.com/radix-ui/primitives' },
      { name: 'shadcn/ui', license: 'MIT', url: 'https://github.com/shadcn-ui/ui' },
      { name: 'Lucide', version: versions['npm:lucide-react'], license: 'ISC', url: 'https://github.com/lucide-icons/lucide' },
      { name: 'Sonner', version: versions['npm:sonner'], license: 'MIT', url: 'https://github.com/emilkowalski/sonner' },
      { name: 'TanStack Virtual', version: versions['npm:@tanstack/react-virtual'], license: 'MIT', url: 'https://github.com/TanStack/virtual' },
      { name: 'i18next', version: versions['npm:i18next'], license: 'MIT', url: 'https://github.com/i18next/i18next' },
      { name: 'react-i18next', version: versions['npm:react-i18next'], license: 'MIT', url: 'https://github.com/i18next/react-i18next' },
      { name: 'clsx', version: versions['npm:clsx'], license: 'MIT', url: 'https://github.com/lukeed/clsx' },
      { name: 'class-variance-authority', version: versions['npm:class-variance-authority'], license: 'Apache-2.0', url: 'https://github.com/joe-bell/cva' },
      { name: 'tailwind-merge', version: versions['npm:tailwind-merge'], license: 'MIT', url: 'https://github.com/dcastil/tailwind-merge' },
      { name: 'Tailwind CSS', version: versions['npm:tailwindcss'], license: 'MIT', url: 'https://github.com/tailwindlabs/tailwindcss' },
      { name: 'Vite', version: versions['npm:vite'], license: 'MIT', url: 'https://github.com/vitejs/vite' },
      { name: 'TypeScript', version: versions['npm:typescript'], license: 'Apache-2.0', url: 'https://github.com/microsoft/TypeScript' },
      { name: 'Sentry SDK for React', version: versions['npm:@sentry/react'], license: 'MIT', url: 'https://github.com/getsentry/sentry-javascript' },
    ],
  },
];
