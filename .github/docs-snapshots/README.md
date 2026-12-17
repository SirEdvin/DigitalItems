# Published documentation snapshots

`v1.21.1-0.5.8.tar.gz` preserves the sole tag in the [live manifest](https://siredvin.github.io/DigitalItems/versions.json) on 2026-12-17, from [deployment 34988615041](https://github.com/SirEdvin/DigitalItems/actions/runs/34988615041). Its Gradle plugin `site.siredvin:modding-buildenv:0.9.0` is no longer available. This is a static input, not a cache: do not regenerate it with a different toolchain.

The 58 files came directly from [the tag directory](https://siredvin.github.io/DigitalItems/tag/v1.21.1-0.5.8/): all six sitemap pages, `404.html`, both sitemaps, `search/search_index.json`, two peripheral SVGs, the tag's favicon, CSS and selector, and all 43 MkDocs Material 9.6.14 assets (including search workers, languages and source maps). The selector still loads the site's shared `versions.json`; never copy the old root manifest over the new one.

`docs-site.mjs` pins the tag's commit and archive SHA-256. Discovery needs full tag history. Assembly needs `tar`, checks the archive before replacing output, and never downloads from the site. Missing or moved tags and missing or altered archives are errors. New releases must build normally unless a previously published snapshot is deliberately reviewed and pinned.

To audit, extract into an empty directory, compare each file against the same relative URL under the published tag, and verify sitemap coverage, the search index and selector. To reproduce the archive from those unmodified files with GNU tar and gzip:

```sh
set -eo pipefail
tar -C "$TAG_DIR" --sort=name --format=ustar --mtime=@0 --owner=0 --group=0 \
  --numeric-owner --mode='u=rwX,go=rX' -cf - . | gzip -n -9 > v1.21.1-0.5.8.tar.gz
sha256sum v1.21.1-0.5.8.tar.gz
```

Run the documentation tests and `docs-site.mjs validate` on the assembled site before publication.
