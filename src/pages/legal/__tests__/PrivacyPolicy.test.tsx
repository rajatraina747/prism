import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { MockPrismService } from '@/services/mock';
import { StaticServiceProvider } from '@/services/ServiceProvider';
import extension from '../../../../extension/manifests/base.json';
import PrivacyPolicy from '../PrivacyPolicy';

// It still said one for three months after the extension asked for a second.
// What's said here is also in extension/README.md and on the website.
it('says what each permission of the browser extension is for', () => {
  expect(extension.permissions).toEqual(['contextMenus', 'activeTab']);
  render(
    <StaticServiceProvider service={new MockPrismService()}>
      <MemoryRouter><PrivacyPolicy /></MemoryRouter>
    </StaticServiceProvider>,
  );
  expect(screen.getByText(/two permissions: one to add its menu items, and one to see the address of the tab you're on/)).toBeInTheDocument();
});
