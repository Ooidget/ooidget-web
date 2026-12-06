# Security policy

Please report a vulnerability privately, through GitHub's security advisories: open the repository's **Security**
tab and choose **Report a vulnerability**. Do not open a public issue for it.

Say what you found, how to reproduce it and which version or commit you used. You can expect an acknowledgement
within a few days. This is an early (0.1) project: only the latest commit on `main` is supported.

Relevant here: the page-side runtime promises that nothing is evaluated by the page (a strict Content-Security-Policy
needs only `script-src 'self' 'wasm-unsafe-eval'`) and that a bundle's markup is made safe before it is shown; a way
around either is a vulnerability.
