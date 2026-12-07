import { describe, expect, it } from 'vitest';
import { resolveArtifactDir } from '../../e2e/artifactDir';

describe('portrait encounter artifact directory', () => {
  it('uses the Playwright-managed output directory when PS_ARTIFACT_DIR is unset', () => {
    const previous = process.env.PS_ARTIFACT_DIR;
    delete process.env.PS_ARTIFACT_DIR;
    try {
      expect(resolveArtifactDir('/ps-output/portrait-encounter-abc')).toBe(
        '/ps-output/portrait-encounter-abc'
      );
    } finally {
      if (previous === undefined) delete process.env.PS_ARTIFACT_DIR;
      else process.env.PS_ARTIFACT_DIR = previous;
    }
  });

  it('honours an explicit PS_ARTIFACT_DIR override', () => {
    const previous = process.env.PS_ARTIFACT_DIR;
    process.env.PS_ARTIFACT_DIR = '/custom/portrait-artifacts';
    try {
      expect(resolveArtifactDir('/ps-output/portrait-encounter-abc')).toBe(
        '/custom/portrait-artifacts'
      );
    } finally {
      if (previous === undefined) delete process.env.PS_ARTIFACT_DIR;
      else process.env.PS_ARTIFACT_DIR = previous;
    }
  });
});
