# Release contents

## Status

Accepted for local review.

## Context

A working checkout can contain review screenshots, drafts, build output, local archives and a perfectly good application. A change to packaging can expose the first group or silently leave out part of the second. A guide is a good example. Its Markdown can exist on disk while its help link, Docker input or packaged source is missing.

Reviewers also need to know whether the image that passed the browser drill came from the same bytes as the source under review. A version string cannot answer that question.

## Decision

Build the release from `packageFiles`. The list combines explicit paths with bounded directory and filename rules. Deduplicate and sort paths, reject traversal and excluded prefixes, then copy into a dedicated review directory. Normalize shell script line endings to LF and write them with executable permissions. Calculate a SHA-256 for each copied file and record the manifest under `.local-review`.

Scan the resulting tree for unexpected configuration filenames and disallowed content. The packaging script permits the empty configuration example and skips font binaries during text inspection. Check that the packaged Dockerfile matches its source. Keep review reports outside the package.

The source digest covers sorted paths, byte lengths and packaged bytes. Docker review recomputes it on the staged copy, passes it into the build as `SOURCE_DIGEST` and records the built image ID. Use the source label, image identity and browser evidence together when reviewing a candidate.

## Alternatives Considered

Copying everything except known draft folders would make a newly named output directory eligible by default. Using only the Git revision would miss differences in the working tree and in shipped shell line endings. Checking only the source tree would miss omissions introduced during packaging.

## Consequences

A new file needs a packaging review. For a guide, check `docs/manifest.json`, the Docker allowlist and the rules for packaged paths. Verify any contextual help target still has its level-two heading. For a new file in a directory selected by pattern, check that it belongs in the product even if no allowlist edit was necessary.

### Trade-offs

A digest identifies content. It does not express approval or replace a vulnerability scan. Keep package generation separate from publication. If the source changes during review, rebuild and collect evidence for the new digest.

## Code References

- [scripts/source-digest.mjs](../../scripts/source-digest.mjs) selects files and hashes packaged bytes.
- [scripts/selfhost-release.mjs](../../scripts/selfhost-release.mjs) copies, scans and writes the manifest.
- [scripts/selfhost-review.mjs](../../scripts/selfhost-review.mjs) compares the staged digest and builds the image.
- [Dockerfile](../../Dockerfile) sets the source label.
- [selfhost/guides.test.mjs](../../selfhost/guides.test.mjs) checks bundled guide paths and help anchors.
