# Contributing

Thanks for helping keep the rates honest.

## Updating rates

All rates live in one file: [`pricing.js`](pricing.js). Edit that file,
update `verifiedDate`, then update the README rate tables and worked
example, the verified date and larger-runner dropdown in
`index.html`, and the test spot-checks to match. Cite the official
GitHub Docs page you checked in your pull request. Rates must come
from GitHub's own docs — not a blog, aggregator, or another calculator.

## Running the tests

No dependencies and no install step. You need Node.js 18 or newer:

```bash
node --test
```

All tests must pass. If you change a rate, update the spot-check test
in `tests/calculator.test.js` to match the new verified figure.

## Improving the YAML parser

The parser in `app.js` is a tolerant subset reader, not a full YAML
parser. If your workflow shape is miscounted, open a bug report with
the smallest YAML snippet that reproduces it (redact anything
sensitive — job names and runner labels are usually enough). Fixes
should come with a test case. Anything the parser cannot resolve must
be flagged in `warnings`, never silently counted.

## Reporting a wrong rate

Open a bug report with the runner, the rate shown, the correct rate,
and a link to the official GitHub Docs page showing it.
