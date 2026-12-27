import { TextLink } from '@/components/common';
import { COMPANY_URL } from '@/lib/links';
import { LegalPage, List, Part } from './parts';

export default function TermsOfService() {
  return (
    <LegalPage title="Terms of service" note="Last updated December 2026">
      <Part title="1. Acceptance of terms">
        <p>
          By installing, accessing, or using Prism (“the Application”), you agree to be bound by these
          Terms of Service. If you do not agree to these terms, do not use the Application.
        </p>
      </Part>

      <Part title="2. Description of service">
        <p>
          Prism is a desktop download manager developed by RainaCorp. It provides a graphical interface for
          downloading publicly available videos, files and torrents from the internet, using the open-source
          yt-dlp and librqbit engines, and for playing and converting media on your device.
        </p>
      </Part>

      <Part title="3. Lawful use">
        <p>
          You agree to use Prism only for lawful purposes and in compliance with all applicable laws
          and regulations. Specifically, you agree:
        </p>
        <List>
          <li>To only download content you have the legal right to access and save</li>
          <li>Not to use Prism to circumvent digital rights management (DRM) or copy protection</li>
          <li>Not to use Prism to infringe upon the intellectual property rights of others</li>
          <li>To comply with the terms of service of any platform from which you download content</li>
          <li>To respect all applicable copyright laws in your jurisdiction</li>
        </List>
      </Part>

      <Part title="4. User responsibility">
        <p>
          You are solely responsible for any content you download using Prism. RainaCorp does not
          monitor, control, or endorse any content accessed through the Application. You bear full
          responsibility for ensuring your use complies with applicable laws.
        </p>
      </Part>

      <Part title="5. Licensing and trademarks">
        <p>
          Prism's own source code is open source under the MIT License: you may use, copy, modify and
          redistribute it under that license's terms. The application also bundles third-party components
          under their own licenses (including LGPL-licensed media libraries and a GPL-licensed build of
          yt-dlp); those terms govern the bundled builds and are listed
          under <TextLink to="/licenses">Open source licenses</TextLink>. The Prism name, logo and RainaCorp
          branding are not covered by the MIT License and may not be used to imply endorsement of modified
          versions.
        </p>
      </Part>

      <Part title="6. Disclaimer of warranties">
        <p>
          Prism is provided “as is” without warranties of any kind, express or implied. RainaCorp does
          not warrant that the Application will be error-free, uninterrupted, or free of harmful components.
          Use of the Application is at your own risk.
        </p>
      </Part>

      <Part title="7. Limitation of liability">
        <p>
          To the maximum extent permitted by law, RainaCorp shall not be liable for any indirect,
          incidental, special, consequential, or punitive damages arising from your use of the
          Application, including but not limited to loss of data, loss of profits, or legal claims
          resulting from downloaded content.
        </p>
      </Part>

      <Part title="8. Termination">
        <p>
          RainaCorp reserves the right to modify, suspend, or discontinue the Application at any time
          without notice. You may stop using the Application at any time by uninstalling it from your device.
        </p>
      </Part>

      <Part title="9. Changes to terms">
        <p>
          We may update these terms from time to time. Continued use of Prism after changes constitutes
          acceptance of the revised terms. Material changes will be communicated through application updates.
        </p>
      </Part>

      <Part title="10. Contact">
        <p>
          For questions regarding these terms, please contact us at{' '}
          <TextLink href={COMPANY_URL}>rainacorp.co.uk</TextLink>.
        </p>
      </Part>
    </LegalPage>
  );
}
