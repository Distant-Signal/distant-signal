import { describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { BrowserSecretsGuard } from './BrowserSecretsGuard';

describe('BrowserSecretsGuard', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('clears the secrets when the session is gone', () => {
    sessionStorage.setItem('ds-anthropic-api-key', 'sk-ant-x');
    sessionStorage.setItem('ds-mcp-oauth:tokens', '{}');
    localStorage.setItem('ds-mcp-oauth:client-information', '{}');
    localStorage.setItem('ds-pride', 'on');
    render(<BrowserSecretsGuard signedIn={false} />);
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.getItem('ds-mcp-oauth:client-information')).toBeNull();
    expect(localStorage.getItem('ds-pride')).toBe('on');
  });

  it('leaves the draft of a regular journey, which needs no account', () => {
    sessionStorage.setItem('ds:regular-journey-draft', '{}');
    render(<BrowserSecretsGuard signedIn={false} />);
    expect(sessionStorage.getItem('ds:regular-journey-draft')).toBe('{}');
  });

  it('keeps the secrets for a logged-in visitor and migrates legacy ones', () => {
    sessionStorage.setItem('ds-mcp-oauth:tokens', '{}');
    localStorage.setItem('ds-anthropic-api-key', 'sk-ant-old');
    render(<BrowserSecretsGuard signedIn />);
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).toBe('{}');
    expect(sessionStorage.getItem('ds-anthropic-api-key')).toBe('sk-ant-old');
    expect(localStorage.getItem('ds-anthropic-api-key')).toBeNull();
  });

  it('leaves the secrets alone when the session check failed', () => {
    sessionStorage.setItem('ds-anthropic-api-key', 'sk-ant-x');
    sessionStorage.setItem('ds-mcp-oauth:tokens', '{}');
    render(<BrowserSecretsGuard signedIn={null} />);
    expect(sessionStorage.getItem('ds-anthropic-api-key')).toBe('sk-ant-x');
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).toBe('{}');
  });

  it('counts a pressed log-in option once the visitor is logged in, and not when they came back without', () => {
    sessionStorage.setItem('ds-pressed-login-option', 'google');
    const { unmount } = render(<BrowserSecretsGuard signedIn={null} />);
    expect(localStorage.getItem('ds-last-login-option')).toBeNull();
    unmount();
    const { unmount: leave } = render(<BrowserSecretsGuard signedIn />);
    expect(localStorage.getItem('ds-last-login-option')).toBe('google');
    leave();
    sessionStorage.setItem('ds-pressed-login-option', 'discord');
    render(<BrowserSecretsGuard signedIn={false} />);
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.getItem('ds-last-login-option')).toBe('google');
  });
});
