import { TextLink } from '@/components/common';
import { COMPANY_URL } from '@/lib/links';
import { LegalPage, List, Named, Part, Path, SettingLink } from './parts';

export default function PrivacyPolicy() {
  return (
    <LegalPage title="Privacy policy" note="Last updated December 2026">
      <Part title="Overview">
        <p>
          Prism is a desktop application developed by RainaCorp. It runs on your machine and has no
          accounts, no servers of its own, and no analytics. This policy states exactly what stays on
          your device, what can leave it, and when.
        </p>
      </Part>

      <Part title="What stays on your device">
        <List>
          <Named name="Settings">
            your preferences, including a proxy URL if you set one (stored as typed, so don't put credentials
            in it that you wouldn't store in a text file)
          </Named>
          <Named name="Downloads and Library">
            the URLs, titles, thumbnails and file paths of what you looked up and downloaded, a fingerprint of
            each file (to recognise one you already have), the .torrent files you added, and your totals and speeds
          </Named>
          <Named name="Subscriptions">the channels and playlists you watch and which entries have been seen</Named>
          <Named name="Playback history">
            where you stopped in each video, with its file name, and the files you played recently. You can
            clear it in <SettingLink to="privacy/clear">Settings → Privacy & advanced → Clear and reset</SettingLink>
          </Named>
          <Named name="Logs">
            an application log in the system's log folder and, once the player has been used, a player log.
            Both can contain URLs and file paths, and both stay on your device unless you choose to send them
            to someone
          </Named>
          <Named name="Allowed folders">
            the download folders you picked in the folder dialog, kept in the system's preferences folder
          </Named>
        </List>
        <p>
          None of this is sent anywhere. A backup you export from Settings is a file on your device; where it
          goes after that is up to you.
        </p>
        <p>
          To delete it, quit Prism and remove its data folder, <Path>com.rainacorp.prism</Path>,
          from <Path>~/Library/Application Support</Path> on a Mac, <Path>%APPDATA%</Path> on Windows
          or <Path>~/.local/share</Path> on Linux. The logs, the allowed folders and what the window keeps are
          under the same name in the system's folders for those. “Reset to defaults” in Settings only puts the
          settings back.
        </p>
      </Part>

      <Part title="Network activity">
        <p>Prism connects to the internet only for:</p>
        <List>
          <Named name="Downloads">
            the page, pictures and media behind the links you add, and the feeds of what you subscribe to,
            from the sites they're on
          </Named>
          <Named name="Torrents you add or make">
            BitTorrent is a peer-to-peer protocol, so trackers and other participants in a swarm can see your
            IP address. By default Prism also joins the DHT, looks for peers on your own network, and asks your
            router to forward a port. Each can be turned off in{' '}
            <SettingLink to="torrents/engine">Settings → Torrents → Engine</SettingLink>
          </Named>
          <Named name="Updates">
            from GitHub. Prism looks for a new version of itself when it starts, and for a new version of the
            yt-dlp engine once a day. Both can be turned off in{' '}
            <SettingLink to="general/updates">Settings → General → Updates</SettingLink>
          </Named>
          <Named name="SponsorBlock, if you turn it on">
            for each YouTube video you download, sponsor.ajay.app is sent the first four characters of a hash
            of its ID, which isn't enough to tell which video it is. It's in{' '}
            <SettingLink to="downloads/quality">Settings → Downloads → Quality and format</SettingLink>
          </Named>
          <Named name="An IP blocklist for torrents, if you set one">from the address you gave</Named>
          <Named name="Crash reports, if you turn them on">to Sentry (below)</Named>
        </List>
        <p>
          No other third party receives anything. The ones above can see your IP address, as any site you
          visit can.
        </p>
      </Part>

      <Part title="If you set a proxy">
        <p>
          Downloads, feeds, thumbnails and update checks go through it entirely. Torrents only use a SOCKS5
          proxy, for connections to peers and to web trackers: UDP trackers and a blocklist's site still see
          your real address, and DHT, uTP and port forwarding are off. Crash reports don't go through it.
          It's set in <SettingLink to="network/connection">Settings → Network</SettingLink>.
        </p>
      </Part>

      <Part title="Crash reports (off by default)">
        <p>
          Crash reporting, in <SettingLink to="privacy/diagnostics">Settings → Privacy & advanced → Diagnostics</SettingLink>,
          sends a report to Sentry (a third-party error-tracking service) when Prism crashes or runs into an
          unexpected error. It is off unless you turn it on.
        </p>
        <p>
          A report contains the error type and message, a stack trace of Prism's own code, the app version,
          your operating system and the kind of computer you have. Before sending, Prism removes anything that
          looks like a URL or a file path, does not attach console output, browsing breadcrumbs or request
          data, and never includes your queue, history or settings. You can turn it off again at any time;
          nothing is sent while it's off.
        </p>
      </Part>

      <Part title="Clipboard">
        <p>
          With clipboard link detection on
          (<SettingLink to="downloads/links">Settings → Downloads → Adding links</SettingLink>), Prism reads the
          clipboard when its window regains focus, to offer a one-click fetch of a video link it finds there.
          What it reads is never sent anywhere, and only a short fingerprint of what it last saw is kept, so
          that the same link isn't offered twice. Turn the setting off and Prism reads the clipboard only when
          you ask it to: with Paste, with “Paste & Download” from its menu bar or tray icon, or with a shortcut
          you've set.
        </p>
      </Part>

      <Part title="Browser cookies">
        <p>
          If you choose a browser in <SettingLink to="downloads/sign-in">Settings → Downloads → Sign-in</SettingLink>,
          the yt-dlp engine reads that browser's cookies on your device, so that videos which need a sign-in
          work. They're sent only to the sites they belong to, exactly as your browser would send them, and
          never to RainaCorp or anyone else. “Check sign-in” uses them to ask YouTube whether you're signed in.
        </p>
      </Part>

      <Part title="Browser extension">
        <p>
          The optional Prism Downloader extension for Firefox, Edge and Chrome adds a toolbar button and a
          right-click menu. When you use one, it hands the address of that page, or of that link and the page
          it was on, to Prism on this computer, and Prism asks you to confirm before fetching anything. The
          site a link leads to is told which page it was on, as some only answer then.
        </p>
        <p>
          It asks for two permissions: one to add its menu items, and one to see the address of the tab you're
          on when you use it. It collects nothing: it makes no network requests of its own, stores nothing, and
          has no analytics.
        </p>
      </Part>

      <Part title="Updates to this policy">
        <p>Changes are reflected in the date above and shipped with application updates.</p>
      </Part>

      <Part title="Contact">
        <p>
          For privacy-related questions, please contact us at{' '}
          <TextLink href={COMPANY_URL}>rainacorp.co.uk</TextLink>.
        </p>
      </Part>
    </LegalPage>
  );
}
