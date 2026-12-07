/**
 * Artifact destination for the portrait encounter spec only.
 *
 * By default captures land in Playwright's per-test `outputDir` (under
 * `test-results/`), so an ordinary run never writes into the operator's home
 * directory. Explicit `PS_ARTIFACT_DIR` still overrides it for deliberate
 * collection, preserving every existing capture path/assertion.
 */
export function resolveArtifactDir(playwrightOutputDir: string): string {
  return process.env.PS_ARTIFACT_DIR || playwrightOutputDir;
}
