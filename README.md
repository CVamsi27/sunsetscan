# SunsetScan

MIT-licensed TypeScript/JavaScript AST CLI that scans application source code (not just `package.json`) for pinned third-party API versions, retired LLM model IDs, deprecated endpoints, and unsafe SDK parameters before sunset day.

## Run locally

```sh
npm install
npm run typecheck
npm test
node src/cli.ts --list-rules
node src/cli.ts /path/to/repo --format text
node src/cli.ts /path/to/repo --format sarif --fail-on critical
```
