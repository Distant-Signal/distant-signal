import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LAST_LOGIN_OPTION_KEY,
  PRESSED_LOGIN_OPTION_KEY,
  forgetLastLoginOption,
  lastLoginOption,
  noteLoginOptionPressed,
  settlePressedLoginOption,
} from './lastLoginOption';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the last login option', () => {
  it('is the one pressed, once that led to a login', () => {
    noteLoginOptionPressed('discord');
    expect(lastLoginOption()).toBeNull();
    settlePressedLoginOption(true);
    expect(lastLoginOption()).toBe('discord');
    expect(localStorage.getItem(LAST_LOGIN_OPTION_KEY)).toBe('discord');
    expect(sessionStorage.getItem(PRESSED_LOGIN_OPTION_KEY)).toBeNull();
  });

  it('is not one that was pressed and then cancelled, even if a login follows', () => {
    localStorage.setItem(LAST_LOGIN_OPTION_KEY, 'google');
    noteLoginOptionPressed('discord');
    settlePressedLoginOption(false);
    settlePressedLoginOption(true);
    expect(lastLoginOption()).toBe('google');
  });

  it('stays as it was on a page loaded while logged in', () => {
    localStorage.setItem(LAST_LOGIN_OPTION_KEY, 'microsoft');
    settlePressedLoginOption(true);
    expect(lastLoginOption()).toBe('microsoft');
  });

  it.each(['', 'staff', 'github', 'toString', '<b>'])('is none when what is stored is not an option (%j)', (stored) => {
    localStorage.setItem(LAST_LOGIN_OPTION_KEY, stored);
    expect(lastLoginOption()).toBeNull();
  });

  it('can be forgotten', () => {
    localStorage.setItem(LAST_LOGIN_OPTION_KEY, 'google');
    noteLoginOptionPressed('discord');
    forgetLastLoginOption();
    settlePressedLoginOption(true);
    expect(lastLoginOption()).toBeNull();
  });

  it('is none, quietly, when storage is blocked', () => {
    const blocked = {
      get: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    };
    vi.stubGlobal('localStorage', new Proxy({}, blocked));
    vi.stubGlobal('sessionStorage', new Proxy({}, blocked));
    noteLoginOptionPressed('discord');
    settlePressedLoginOption(true);
    expect(lastLoginOption()).toBeNull();
    forgetLastLoginOption();
  });
});
