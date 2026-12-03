# Vendored landing dependencies

These npm tarballs were supplied with T44 because the build VM cannot reach the registry.
The app and workspace lockfile reference these relative files, so CI does not need to
fetch either new dependency from npm. Existing dependencies still use the normal lockfile.

| Package               | Version | SHA-256                                                            |
| --------------------- | ------- | ------------------------------------------------------------------ |
| @lucasmarkes/hairline | 0.5.1   | `70d525d31d2f98895aa8e6e2e14484790e53471b0f232eaab8098acc6987ce93` |
| @vercel/analytics     | 2.0.1   | `b63b502022728eaf82810be90bd9abb6baf950ec0e7476ac38b4e25c3519c638` |

Hairline exports DOM actions for the built-in figures. Its public API does not expose
the custom-figure kernel. The Cushion embed is generated from the original checked-in
design sources by `node app/scripts/build-cushion.mjs` from the repository root.
Its fixed iframe reserves space before mounting and shares the illustration palette
with the parent page. No remote scripts or Figma assets are required.
