# Reporting a security issue

Use [GitHub's private reporting form for SunsetScan](https://github.com/CVamsi27/sunsetscan/security/advisories/new) for suspected vulnerabilities in the CLI, library, GitHub Action or release process. Keep the details out of public issues and pull requests while we investigate.

Include the affected `@veillelabs/sunsetscan` version or action commit, your runtime, the observed impact and the smallest steps that reproduce it. Use a synthetic project and a redacted command or workflow. Scan output, baselines, SARIF files and runner logs can reveal private paths or source code. Remove sensitive data before sharing.

If a credential was exposed, revoke or rotate it immediately. Share only the type of credential and where it appeared.

For ordinary rule corrections or missed deprecations, [open an issue](https://github.com/CVamsi27/sunsetscan/issues/new) with a public reference and a minimal example. Use the private form if the behavior could expose data or affect execution on a runner.
