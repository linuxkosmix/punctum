# Security backports for Firefox 162.0.2

`bug-2095752-wasm-frame-size.patch` is the unmodified Mozilla patch from
commit `da0014b01a13846608733cc066a02d67ae7d74d3`, Bug 2095752:
https://github.com/mozilla-firefox/firefox/commit/da0014b01a13846608733cc066a02d67ae7d74d3

The Firefox 162.0.2 source release does not contain these additional Wasm
baseline stack-height checks. The patch applies to that release without
changes. No CVE assignment is asserted for this hardening change.

Files in `series` are applied by `tools/obs.py integrate` after the Punctum
integration patch. Mozilla source changes retain their existing MPL-2.0
licensing. Reassess this series whenever the pinned Gecko version changes.
