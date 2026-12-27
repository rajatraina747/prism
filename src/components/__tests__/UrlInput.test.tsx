import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { UrlInput } from '../add/UrlInput';

const readClipboard = vi.fn();
vi.mock('@/services/ServiceProvider', () => ({ useService: () => ({ readClipboard }) }));

beforeEach(() => { readClipboard.mockReset(); });

describe('UrlInput', () => {
  it('offers Paste while it is empty, and Fetch and a way to clear it once it is not', () => {
    render(<UrlInput onSubmit={vi.fn()} />);
    const input = screen.getByPlaceholderText(/Paste a video URL/i);
    expect(screen.getByText('Paste')).toBeTruthy();
    expect(screen.queryByText('Fetch')).toBeNull();
    fireEvent.change(input, { target: { value: 'https://example.com/video' } });
    expect(screen.getByText('Fetch')).toBeTruthy();
    expect(screen.queryByText('Paste')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the link' }));
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
  });

  it('calls onSubmit when Fetch is clicked with a URL', () => {
    const onSubmit = vi.fn();
    render(<UrlInput onSubmit={onSubmit} />);

    const input = screen.getByPlaceholderText(/Paste a video URL/i);
    fireEvent.change(input, { target: { value: 'https://youtube.com/watch?v=test' } });
    fireEvent.click(screen.getByText('Fetch'));

    expect(onSubmit).toHaveBeenCalledWith('https://youtube.com/watch?v=test');
  });

  it('calls onSubmit on Enter key', () => {
    const onSubmit = vi.fn();
    render(<UrlInput onSubmit={onSubmit} />);

    const input = screen.getByPlaceholderText(/Paste a video URL/i);
    fireEvent.change(input, { target: { value: 'https://example.com/video' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledWith('https://example.com/video');
  });

  it('does not call onSubmit when input is empty', () => {
    const onSubmit = vi.fn();
    render(<UrlInput onSubmit={onSubmit} />);
    fireEvent.keyDown(screen.getByPlaceholderText(/Paste a video URL/i), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('says when it is reading the link, which stays as it is meanwhile', () => {
    const onSubmit = vi.fn();
    const { rerender } = render(<UrlInput onSubmit={onSubmit} />);
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'https://example.com/a' } });
    rerender(<UrlInput onSubmit={onSubmit} isLoading />);
    expect(screen.getByRole('status')).toHaveTextContent('Reading the link…');
    expect(box).toHaveAttribute('readonly');
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.paste(box, { clipboardData: { getData: () => 'https://a.com/1\nhttps://b.com/2' } });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box).toHaveValue('https://example.com/a');
  });

  it('takes its words from the page it is on, and only lights up for a drop as Downloads’ own', () => {
    const words = { label: 'Channel to subscribe to', placeholder: 'Paste a channel...', submit: 'Subscribe', busy: 'Reading its videos…' };
    const drop = (box: HTMLElement) => { fireEvent.dragOver(box); return box.getAttribute('placeholder'); };
    const { rerender } = render(<UrlInput words={words} onSubmit={vi.fn()} />);
    const box = screen.getByRole('textbox', { name: 'Channel to subscribe to' });
    expect(drop(box)).toBe('Paste a channel...');
    fireEvent.change(box, { target: { value: 'example.com/@a' } });
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeTruthy();
    rerender(<UrlInput words={words} onSubmit={vi.fn()} isLoading />);
    expect(screen.getByRole('status')).toHaveTextContent('Reading its videos…');
    rerender(<UrlInput onSubmit={vi.fn()} />);
    expect(drop(screen.getByRole('textbox'))).toMatch(/^Drop/);
  });

  it('shows error message', () => {
    render(<UrlInput onSubmit={vi.fn()} error="Something went wrong" />);
    expect(screen.getByText('Something went wrong')).toBeTruthy();
  });

  it('handles multi-URL paste by setting text without auto-submit', () => {
    const onSubmit = vi.fn();
    const onBatchSubmit = vi.fn();
    render(<UrlInput onSubmit={onSubmit} onBatchSubmit={onBatchSubmit} />);

    const input = screen.getByPlaceholderText(/Paste a video URL/i);
    // Simulate a clipboard paste event with multi-line URLs
    const pasteData = 'https://a.com/1\nhttps://b.com/2\nhttps://c.com/3';
    fireEvent.paste(input, {
      clipboardData: { getData: () => pasteData },
    });

    // Multi-URL paste should set the text but NOT auto-submit
    expect(onBatchSubmit).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // Regression (2026-12-26): navigator.clipboard made WebKit show its own
  // paste bubble, which crashed the app.
  it('the Paste button reads through the service, never the web clipboard', async () => {
    const webRead = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { readText: webRead } });
    readClipboard.mockResolvedValue(' https://example.com/video ');
    const onSubmit = vi.fn();
    render(<UrlInput onSubmit={onSubmit} />);
    fireEvent.click(screen.getByText('Paste'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('https://example.com/video'));
    expect(webRead).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('the Paste button puts the cursor in the box when there is nothing to read', async () => {
    const onSubmit = vi.fn();
    render(<UrlInput onSubmit={onSubmit} />);
    const input = screen.getByPlaceholderText(/Paste a video URL/i);
    readClipboard.mockResolvedValue('');
    fireEvent.click(screen.getByText('Paste'));
    await waitFor(() => expect(input).toHaveFocus());
    input.blur();
    readClipboard.mockRejectedValue(new Error('no text'));
    fireEvent.click(screen.getByText('Paste'));
    await waitFor(() => expect(input).toHaveFocus());
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
