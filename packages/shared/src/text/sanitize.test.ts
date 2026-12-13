import { describe, expect, it } from 'vitest';
import { sanitizeLabel, sanitizeMultiline } from './sanitize';

describe('sanitizeLabel', () => {
  it('strips control and bidi characters and bounds the length', () => {
    expect(sanitizeLabel('Evil\u202Egnp.exe\u0000 name')).toBe('Evil gnp.exe name');
    expect(sanitizeLabel('x'.repeat(500), 80)).toHaveLength(80);
  });
});

describe('sanitizeMultiline', () => {
  it('keeps line breaks but removes other control characters', () => {
    expect(sanitizeMultiline('Hello\r\n\u202Eworld\t!\n\n\n\nBye', 100)).toBe(
      'Hello\nworld !\n\nBye',
    );
    expect(sanitizeMultiline('  \n  ', 100)).toBe('');
    expect(sanitizeMultiline('a'.repeat(50), 10)).toBe('a'.repeat(10));
  });
});
