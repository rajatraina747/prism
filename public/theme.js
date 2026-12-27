// The theme that was set last, before anything is drawn. The page is dark until
// a class says otherwise, and Prism's own code comes a few frames too late for
// a light one. src/lib/theme.ts takes over from here; its test keeps them alike.
{
  let theme = 'dark';
  try {
    theme = localStorage.getItem('prism-theme') ?? theme;
    if (theme === 'system') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch { /* dark */ }
  document.documentElement.classList.add(theme === 'light' ? 'light' : 'dark');
}
