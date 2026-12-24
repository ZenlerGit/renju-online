import { describe, expect, it } from 'vitest';
import { isHomeTabPath, parseHomePath, subPath, tabPath } from '../src/pages/home/routes.ts';

describe('home routes', () => {
  it('parses tab paths', () => {
    expect(parseHomePath('/')).toEqual({ kind: 'tab', tab: 'home' });
    expect(parseHomePath('/battle')).toEqual({ kind: 'tab', tab: 'battle' });
    expect(parseHomePath('/learn')).toEqual({ kind: 'tab', tab: 'learn' });
    expect(parseHomePath('/practice')).toEqual({ kind: 'tab', tab: 'practice' });
    expect(parseHomePath('/practice/')).toEqual({ kind: 'tab', tab: 'practice' });
    expect(parseHomePath('/me')).toEqual({ kind: 'tab', tab: 'me' });
    expect(parseHomePath('/me/')).toEqual({ kind: 'tab', tab: 'me' });
    expect(parseHomePath('/unknown')).toEqual({ kind: 'tab', tab: 'home' });
  });

  it('parses me subpages', () => {
    expect(parseHomePath('/me/records')).toEqual({ kind: 'sub', page: 'records', tab: 'me' });
    expect(parseHomePath('/me/records/')).toEqual({ kind: 'sub', page: 'records', tab: 'me' });
    expect(parseHomePath('/me/games')).toEqual({ kind: 'sub', page: 'games', tab: 'me' });
    expect(parseHomePath('/me/favorites')).toEqual({ kind: 'sub', page: 'favorites', tab: 'me' });
    expect(parseHomePath('/me/puzzles')).toEqual({ kind: 'sub', page: 'puzzles', tab: 'me' });
  });

  it('builds canonical paths', () => {
    expect(tabPath('home')).toBe('/');
    expect(tabPath('battle')).toBe('/battle');
    expect(tabPath('learn')).toBe('/learn');
    expect(tabPath('practice')).toBe('/practice');
    expect(tabPath('me')).toBe('/me');
    expect(subPath('records')).toBe('/me/records');
    expect(subPath('games')).toBe('/me/games');
    expect(subPath('favorites')).toBe('/me/favorites');
  });

  it('detects paths showing bottom tabbar', () => {
    expect(isHomeTabPath('/')).toBe(true);
    expect(isHomeTabPath('/battle')).toBe(true);
    expect(isHomeTabPath('/learn')).toBe(true);
    expect(isHomeTabPath('/practice')).toBe(true);
    expect(isHomeTabPath('/me')).toBe(true);
    expect(isHomeTabPath('/me/records')).toBe(false);
    expect(isHomeTabPath('/me/games')).toBe(false);
    expect(isHomeTabPath('/r/123456')).toBe(false);
  });
});
