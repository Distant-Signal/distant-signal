import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { inlineStyle } from '@/test/inlineStyle';
import { renderWithMantine } from '@/test/render';
import { FORM_CONTENT_WIDTH, PageColumn } from './PageColumn';

describe('PageColumn', () => {
  it.each([
    ['form', '40rem'],
    ['reading', '37.5rem'],
    ['reference', '47.5rem'],
  ] as const)('caps a %s page at its named width', (width, rem) => {
    renderWithMantine(<PageColumn width={width}>Page</PageColumn>);
    const column = screen.getByText('Page');
    expect(inlineStyle(column, 'max-width')).toBe(`calc(${rem} * var(--mantine-scale))`);
    expect(column).toHaveAttribute('data-page-width', width);
  });

  it('gives a form on a full-width page the width of the fields on a form page', () => {
    expect(FORM_CONTENT_WIDTH).toBe(600);
  });
});
