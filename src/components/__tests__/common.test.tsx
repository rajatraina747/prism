import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CommitInput, EmptyState } from '../common';
import { AlertCircle } from 'lucide-react';

describe('EmptyState', () => {
  it('renders title and description', () => {
    render(<EmptyState icon={AlertCircle} title="Nothing here" description="Try adding something" />);
    expect(screen.getByText('Nothing here')).toBeTruthy();
    expect(screen.getByText('Try adding something')).toBeTruthy();
  });

  it('renders optional action', () => {
    render(<EmptyState icon={AlertCircle} title="Empty" description="desc" action={<button>Do it</button>} />);
    expect(screen.getByText('Do it')).toBeTruthy();
  });
});

describe('CommitInput', () => {
  it('says it changed while you type, and hands the value on once, when you leave', () => {
    const onEdit = vi.fn();
    const onCommit = vi.fn();
    render(<CommitInput value="old" onCommit={onCommit} onEdit={onEdit} />);
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'new' } });
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(onCommit.mock.calls).toEqual([['new']]);
    // Escape puts it back, which also makes anything said about it stale.
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveValue('old');
    expect(onEdit).toHaveBeenCalledTimes(2);
  });
});
