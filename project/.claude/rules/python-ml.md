---
paths:
  - "**/*.py"
---
<!-- Hand-made project rule (not a kit.mjs build output). Loads only when Python files are in play. Edit it here. -->

# Python and ML

- **`RANDOM_STATE = 113`**, never `RANDOM_SEED`. It matches the sklearn parameter name; pass it to every splitter, model and sampler.
- **Config constants** are UPPERCASE at the top of the file (`TEST_SIZE`, `OUTPUT_DIR`, `RAW_PATH`). Lowercase names hold run-time values only.
- **Script shape:** imports at the top, grouped stdlib, then third-party, then project utils. Constants above `main()`. All logic inside `def main():` with an `if __name__ == '__main__': main()` guard.
- **Step markers, both at once:** a `# Step N: Description` comment and a `print("\n[N/M] Description...")` line.
- **Print format:** dividers are `"=" * 60`; a header block is divider, TITLE IN CAPS, divider; detail lines are indented 4 spaces. Format large numbers with `:,`, percentages with `:.2f`, small decimals with `:.4f`.
- **Docstrings** are Google style (Args / Returns). A library function gets the full form; an internal helper may keep a one-liner.
- **Comments** explain why, once, the first time a concept appears; later uses get a one-line reminder. Never comment every line.
- **Assume the data is dirty:** follow standard preprocessing whatever the source. Verify a package version with `pip show` before writing it into requirements.txt, and read the real utils before importing from them.
- **ASCII only** in code, comments and docstrings: write arrows as `->`, `<-`, `<->`.
