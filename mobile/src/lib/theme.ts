import { useColorScheme } from 'react-native';

// Same palette as the web app (app/static/style.css).
export const palette = {
  light: {
    bg: '#ffffff',
    surface: '#f4f4f5',
    elevated: '#ffffff',
    ink: '#18181b',
    ink2: '#52525b',
    ink3: '#8b8b94',
    accent: '#0f766e',
    accentInk: '#ffffff',
    accentSoft: '#e7f3f1',
    line: '#e4e4e7',
    danger: '#dc2626',
  },
  dark: {
    bg: '#0d0d10',
    surface: '#17171b',
    elevated: '#1c1c21',
    ink: '#f4f4f5',
    ink2: '#a1a1aa',
    ink3: '#71717a',
    accent: '#2dd4bf',
    accentInk: '#042f2b',
    accentSoft: '#10292a',
    line: '#27272a',
    danger: '#f87171',
  },
};

export type Colors = typeof palette.light;

export function useColors(): Colors {
  return useColorScheme() === 'dark' ? palette.dark : palette.light;
}
