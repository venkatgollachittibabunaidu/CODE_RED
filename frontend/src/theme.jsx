import { createContext, useContext, useEffect, useState } from 'react';

// Light / dark theme, remembered in the browser.
const ThemeContext = createContext(null);

// Chart colors chosen separately for each theme (validated colorblind-safe categorical palette)
export const CHART_COLORS = {
  light: { series1: '#2a78d6', series2: '#eb6834', series3: '#1baf7a', grid: '#e7e6e2', axis: '#8a8984', good: '#0ca30c', critical: '#d03b3b' },
  dark: { series1: '#3987e5', series2: '#d95926', series3: '#199e70', grid: '#2e2e2c', axis: '#8f8e88', good: '#0ca30c', critical: '#d03b3b' },
};

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('theme', theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);

  const toggle = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  return <ThemeContext.Provider value={{ theme, toggle, colors: CHART_COLORS[theme] }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
