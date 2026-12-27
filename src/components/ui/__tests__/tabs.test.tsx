import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Tabs, TabsList, TabsTrigger } from '../tabs';

describe('Tabs', () => {
  // As in the app's own window, where a click on a tab doesn't focus it.
  it('takes the keyboard to the tab that is on, after a click too', () => {
    render(
      <Tabs defaultValue="one">
        <TabsList><TabsTrigger value="one">One</TabsTrigger><TabsTrigger value="two">Two</TabsTrigger></TabsList>
      </Tabs>,
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Two' }));
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveAttribute('aria-selected', 'true');
    act(() => { screen.getByRole('tablist').focus(); });
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveFocus();
  });
});
