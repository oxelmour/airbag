import { describe, expect, test } from 'vitest';

describe('CI failure probe (temporary, will be reverted)', () => {
  test('deliberately fails so CI goes red once', () => {
    expect(1).toBe(2);
  });
});
