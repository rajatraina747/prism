import { TextLink } from '@/components/common';
import { SOURCE_URL } from '@/lib/links';
import { CREDITS, mediaSources, type CreditGroup } from './credits';
import { LegalPage, Part, Path } from './parts';

export default function OpenSourceLicenses() {
  return (
    <LegalPage title="Open source licenses" note="What Prism is built with">
      <Part title="Prism">
        <p>
          Prism's own source is at <TextLink href={SOURCE_URL}>github.com/rajatraina747/prism</TextLink>, under
          the MIT License. Everything below is the work of the open source community, which Prism gratefully
          acknowledges.
        </p>
      </Part>

      <Part title="Source of the media libraries">
        <p>
          The Mac app's player and media tools are Prism's own LGPL builds, with nothing under the GPL in them.
          The source they're built from is <TextLink href={mediaSources}>published with them</TextLink>: every
          upstream archive byte for byte, with the script that patches and builds them. To use a different
          libmpv, replace the .dylib files in <Path>Prism.app/Contents/Resources/lib</Path>.
        </p>
        <p>
          Prism changes two of the libraries: tauri-plugin-libmpv, whose changed copy is
          in <TextLink href={`${SOURCE_URL}/tree/main/src-tauri/vendor/tauri-plugin-libmpv`}>Prism's own source</TextLink>,
          and libplacebo, which that script patches so that it finds its other libraries.
        </p>
        <p>On Windows and Linux they're builds by others, linked below along with their source.</p>
      </Part>

      <Part title="License texts">
        <p>
          In the Mac app, the license texts of mpv, FFmpeg and their libraries are
          in <Path>Prism.app/Contents/Resources/lib/licenses</Path>, with that of libmpv-wrapper beside the
          folder. Those of yt-dlp are in <Path>THIRD_PARTY_LICENSES.txt</Path>,
          in <Path>Prism.app/Contents/Resources/ytdlp/_internal</Path>.
        </p>
        <p>
          What all of these are built on carries its own licenses. The lock files in Prism's source list every
          part of it.
        </p>
      </Part>

      {CREDITS.map(group => <Credits key={group.title} {...group} />)}
    </LegalPage>
  );
}

function Credits({ title, note, items }: CreditGroup) {
  return (
    <section>
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
      <table className="relative w-full table-fixed text-sm">
        <colgroup><col className="w-64" /><col className="w-44" /><col /></colgroup>
        <thead className="sr-only">
          <tr><th scope="col">Name</th><th scope="col">Version</th><th scope="col">License</th></tr>
        </thead>
        <tbody>
          {items.map(({ name, version, license, url }) => (
            <tr key={name} className="align-top text-secondary-foreground">
              <td className="py-1 pr-4"><TextLink href={url}>{name}</TextLink></td>
              <td className="py-1 pr-4 text-muted-foreground tabular-nums">{version}</td>
              <td className="py-1">{license}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
