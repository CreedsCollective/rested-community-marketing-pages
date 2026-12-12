# The AI Build Studio (Builders' Toolkit 101)

`studio.js` is the whole studio. The Kajabi lesson "The AI Build Studio" (Builders' Toolkit 101 → Start Here) loads it with:

```html
<div id="rbs-mount"></div>
<script src="https://cdn.jsdelivr.net/gh/CreedsCollective/rested-community-marketing-pages@COMMIT/builders-toolkit/ai-build-studio/studio.js"></script>
```

COMMIT is the commit that holds the version members should see. After changing `studio.js`, commit it and update the commit in the Kajabi lesson's loader.

This folder is not part of any website. It lives on the `builders-toolkit` branch, not `main`, so no Cloudflare site publishes it.
