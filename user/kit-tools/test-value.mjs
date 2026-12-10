#!/usr/bin/env node
// Retired (L5, build 6): the project's test value step is scripts/test-value.mjs run with no argument. This copy runs
// nothing and exits 2, so an old caller learns the new place instead of reading a silent pass.
process.stderr.write('test-value: this tool is retired and ran nothing; run node scripts/test-value.mjs from the project root.\n');
process.exitCode = 2;
